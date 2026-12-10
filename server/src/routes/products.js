import mongoose from 'mongoose';
import { withPublishedReviewStats } from '../services/reviewService.js';
import { asyncRouter } from '../utils/asyncRouter.js';
import { Product } from '../models/Product.js';
import { Category } from '../models/Category.js';
import { authRequired, adminRequired } from '../middleware/auth.js';
import { slugify } from '../utils/slugify.js';
import { escapeRegex } from '../utils/escapeRegex.js';
import { parseProductInput, crossFieldErrors, validationBody, isAllowedImageUrl } from '../utils/productInput.js';
import { StockInputError, parseStockAdjustment, parseStockSet, parseExpectedStock, parseOptionalStockReason } from '../utils/stockInput.js';
import {
  StockAdjustmentError, adjustStock, setStock, expectedStockFilter, stockValue, logStockChange,
} from '../services/stockAdjustment.js';
import { isTransactionUnsupported } from '../services/orderStatus.js';
import {
  SYSTEM_REASONS, StockLedgerError, buildMovement, finishNonTransactionLedger, insertMovement, ledgerHooks,
  movementKey, movementListFilter, productEditRollback, recoverOpenLedgers, runWithOptionalTransaction, toMovementItem,
} from '../services/stockLedger.js';
import { StockMovement } from '../models/StockMovement.js';
import {
  LOW_STOCK_EXPR, OUT_OF_STOCK_EXPR, INVENTORY_STOCK_FILTERS, INVENTORY_PROJECTION, toInventoryItem, inventoryStats,
} from '../services/inventory.js';

const router = asyncRouter();

/** Fields never exposed on public (storefront) endpoints. */
const PUBLIC_PROJECTION = '-costPrice';

/** Only plain strings are accepted from the query string (blocks operator objects like ?x[$ne]=y). */
const queryString = (value) => (typeof value === 'string' ? value.trim() : '');

function clampInt(value, fallback, min, max) {
  const n = Number.parseInt(queryString(value), 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

function badRequest(res, message) {
  return res.status(400).json({ message });
}

function buildProductFilter(query) {
  const filter = { isActive: true };
  const category = queryString(query.category);
  const q = queryString(query.q);
  const { minPrice, maxPrice, featured, newArrivals, inStock } = query;

  const emptyString = typeof query.category === 'string' && category === '';
  if (query.category !== undefined && !emptyString) {
    if (!mongoose.isValidObjectId(category)) return { error: 'Invalid category' };
    filter.category = category;
  }
  if (featured === 'true') filter.isFeatured = true;
  if (newArrivals === 'true') filter.isNewArrival = true;
  if (inStock === 'true') filter.stock = { $gt: 0 };
  const min = Number(queryString(minPrice));
  const max = Number(queryString(maxPrice));
  if (queryString(minPrice) || queryString(maxPrice)) {
    filter.price = {};
    if (queryString(minPrice) && Number.isFinite(min)) filter.price.$gte = min;
    if (queryString(maxPrice) && Number.isFinite(max)) filter.price.$lte = max;
  }
  const listFilter = (raw) => queryString(raw).split(',').map((s) => s.trim()).filter(Boolean);
  if (queryString(query.material)) filter.material = { $in: listFilter(query.material) };
  if (queryString(query.color)) filter.colors = { $in: listFilter(query.color) };
  if (queryString(query.style)) filter.styles = { $in: listFilter(query.style) };
  if (q) filter.$text = { $search: q };
  return { filter };
}

// ——— Public (storefront) ———

router.get('/', async (req, res) => {
  const page = clampInt(req.query.page, 1, 1, 100000);
  const limit = clampInt(req.query.limit, 12, 1, 48);
  const skip = (page - 1) * limit;
  const sortKey = queryString(req.query.sort);
  const sort = sortKey === 'price-asc'
    ? { price: 1 }
    : sortKey === 'price-desc'
      ? { price: -1 }
      : sortKey === 'featured'
        ? { isFeatured: -1, createdAt: -1 }
        : { createdAt: -1 };

  const built = buildProductFilter(req.query);
  if (built.error) return badRequest(res, built.error);
  let { filter } = built;
  const q = queryString(req.query.q);
  const categorySlug = queryString(req.query.categorySlug);
  if (req.query.categorySlug !== undefined) {
    // Inactive categories are hidden from the storefront; renamed ones still resolve by their old slug.
    const slug = categorySlug.toLowerCase();
    const cat = categorySlug
      ? (await Category.findOne({ slug, isActive: true })) || (await Category.findOne({ previousSlugs: slug, isActive: true }))
      : null;
    if (!cat) return res.json({ products: [], pagination: { page, limit, total: 0, pages: 0 } });
    filter = { ...filter, category: cat._id };
    delete filter.$text;
    if (q) {
      const pattern = new RegExp(escapeRegex(q.slice(0, 100)), 'i');
      filter.$or = [{ title: pattern }, { shortDescription: pattern }];
    }
  }

  const [products, total] = await Promise.all([
    Product.find(filter).select(PUBLIC_PROJECTION).populate('category', 'name slug').sort(sort).skip(skip).limit(limit),
    Product.countDocuments(filter),
  ]);

  res.json({
    products: await withPublishedReviewStats(products),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  });
});

router.get('/slug/:slug', async (req, res) => {
  const product = await Product.findOne({ slug: req.params.slug, isActive: true })
    .select(PUBLIC_PROJECTION)
    .populate('category', 'name slug');
  if (!product) return res.status(404).json({ message: 'Product not found' });
  res.json({ product: (await withPublishedReviewStats([product]))[0] });
});

// ——— Admin ———

const ADMIN_SORTS = {
  newest: { createdAt: -1 },
  oldest: { createdAt: 1 },
  updated: { updatedAt: -1 },
  'price-asc': { price: 1 },
  'price-desc': { price: -1 },
  'stock-asc': { stock: 1 },
  'stock-desc': { stock: -1 },
  'title-asc': { title: 1 },
};

// Low stock: tracked, in stock, and at or below its own alert level (default 10 for older documents).
// LOW_STOCK_EXPR / OUT_OF_STOCK_EXPR live in services/inventory.js (shared with the inventory screen).
// On the product list "in stock" also covers untracked products (they can always be ordered).
const IN_STOCK_EXPR = {
  $or: [
    { $eq: ['$trackStock', false] },
    { $gt: [{ $ifNull: ['$stock', 0] }, { $ifNull: ['$lowStockAlert', 10] }] },
  ],
};

async function productStats() {
  const [s] = await Product.aggregate([
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        active: { $sum: { $cond: [{ $ne: ['$isActive', false] }, 1, 0] } },
        lowStock: { $sum: { $cond: [LOW_STOCK_EXPR, 1, 0] } },
        outOfStock: { $sum: { $cond: [OUT_OF_STOCK_EXPR, 1, 0] } },
      },
    },
  ]);
  const stats = s || { total: 0, active: 0, lowStock: 0, outOfStock: 0 };
  return { total: stats.total, active: stats.active, inactive: stats.total - stats.active, lowStock: stats.lowStock, outOfStock: stats.outOfStock };
}

const MANAGE_STOCK_FILTERS = { low: LOW_STOCK_EXPR, out: OUT_OF_STOCK_EXPR, in: IN_STOCK_EXPR };

/** Shared admin list filter: q (title/SKU/slug), category, status, stock level. Only plain strings are read. */
function adminProductFilter(query, stockFilters) {
  const filter = {};
  const q = queryString(query.q).slice(0, 100);
  if (q) {
    const pattern = new RegExp(escapeRegex(q), 'i');
    filter.$or = [{ title: pattern }, { sku: pattern }, { slug: pattern }];
  }
  const category = queryString(query.category);
  if (category) {
    if (!mongoose.isValidObjectId(category)) return { error: 'Invalid category filter' };
    filter.category = category;
  }
  const status = queryString(query.status) || 'all';
  if (status === 'active') filter.isActive = { $ne: false };
  else if (status === 'inactive') filter.isActive = false;
  else if (status !== 'all') return { error: 'Invalid status filter' };

  const stock = queryString(query.stock) || 'all';
  if (Object.prototype.hasOwnProperty.call(stockFilters, stock)) filter.$expr = stockFilters[stock];
  else if (stock !== 'all') return { error: 'Invalid stock filter' };
  return { filter };
}

/** Admin product list: every status, search by title/SKU/slug, filters, sorting, pagination, KPI stats. */
router.get('/manage', authRequired, adminRequired, async (req, res) => {
  const page = clampInt(req.query.page, 1, 1, 100000);
  const limit = clampInt(req.query.limit, 20, 1, 100);
  const { filter, error } = adminProductFilter(req.query, MANAGE_STOCK_FILTERS);
  if (error) return badRequest(res, error);

  const sort = { ...(ADMIN_SORTS[queryString(req.query.sort)] || ADMIN_SORTS.newest), _id: -1 };

  const [products, total, stats] = await Promise.all([
    Product.find(filter).populate('category', 'name slug').sort(sort).skip((page - 1) * limit).limit(limit),
    Product.countDocuments(filter),
    productStats(),
  ]);
  res.json({ products, pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) }, stats });
});

/** Replace a product's variants explicitly; ordinary product edits cannot mass-assign this field. */
router.put('/:id/variations', authRequired, adminRequired, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return badRequest(res, 'Invalid id');
  if (!Array.isArray(req.body?.variations) || req.body.variations.length > 50) return badRequest(res, 'Variations must be a list of at most 50 entries.');
  const variations = [];
  for (const [index, raw] of req.body.variations.entries()) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return badRequest(res, `Variation ${index + 1} must be an object.`);
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    const sku = typeof raw.sku === 'string' ? raw.sku.trim() : '';
    const price = Number(raw.price);
    const comparePrice = raw.comparePrice === '' || raw.comparePrice == null ? undefined : Number(raw.comparePrice);
    const stock = Number(raw.stock);
    if (!name || name.length > 100 || sku.length > 64 || !Number.isFinite(price) || price <= 0 || !Number.isInteger(stock) || stock < 0 || (comparePrice !== undefined && (!Number.isFinite(comparePrice) || comparePrice < price))) return badRequest(res, `Variation ${index + 1} has invalid name, SKU, price, compare price, or stock.`);
    const attrs = raw.attributes && typeof raw.attributes === 'object' ? raw.attributes : {};
    if (Object.values(attrs).some((value) => typeof value !== 'string' || value.length > 60)) return badRequest(res, `Variation ${index + 1} attributes must be short text.`);
    if (typeof raw.isActive !== 'boolean') return badRequest(res, `Variation ${index + 1} isActive must be boolean.`);
    const image = typeof raw.image === 'string' ? raw.image.trim() : '';
    if (image && !isAllowedImageUrl(image)) return badRequest(res, `Variation ${index + 1} image URL is not allowed.`);
    variations.push({ name, sku, price, comparePrice, stock, isActive: raw.isActive, image, attributes: { color: typeof attrs.color === 'string' ? attrs.color.trim() : '', width: typeof attrs.width === 'string' ? attrs.width.trim() : '' } });
  }
  const product = await Product.findById(req.params.id);
  if (!product) return res.status(404).json({ message: 'Product not found.' });
  product.variations = variations;
  await product.save();
  res.json({ product: { _id: product._id, title: product.title, sku: product.sku, variations: product.variations } });
});

/**
 * Inventory list (Phase 5G.4): the same search/category/status filters as /manage plus
 * stock = all | in | low | out | untracked and tracking = all | tracked | untracked.
 * Returns only inventory fields (no prices) and inventory KPI counts. Read-only.
 */
router.get('/inventory', authRequired, adminRequired, async (req, res) => {
  const page = clampInt(req.query.page, 1, 1, 100000);
  const limit = clampInt(req.query.limit, 20, 1, 100);
  const { filter, error } = adminProductFilter(req.query, INVENTORY_STOCK_FILTERS);
  if (error) return badRequest(res, error);
  const tracking = queryString(req.query.tracking) || 'all';
  if (tracking === 'tracked') filter.trackStock = { $ne: false };
  else if (tracking === 'untracked') filter.trackStock = false;
  else if (tracking !== 'all') return badRequest(res, 'Invalid tracking filter');

  const sort = { ...(ADMIN_SORTS[queryString(req.query.sort)] || ADMIN_SORTS['title-asc']), _id: -1 };
  const [products, total, stats] = await Promise.all([
    Product.find(filter).select(INVENTORY_PROJECTION).populate('category', 'name').sort(sort)
      .skip((page - 1) * limit).limit(limit).lean(),
    Product.countDocuments(filter),
    inventoryStats(),
  ]);
  res.json({ products: products.map(toInventoryItem), pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) }, stats });
});

/**
 * Stock movement history (QA-17). Admin only. Filters: product (id), source.
 * Same pagination shape as the inventory list.
 */
router.get('/inventory/movements', authRequired, adminRequired, async (req, res) => {
  const page = clampInt(req.query.page, 1, 1, 100000);
  const limit = clampInt(req.query.limit, 20, 1, 100);
  const built = movementListFilter(req.query);
  if (built.error) return badRequest(res, built.error);
  const [rows, total] = await Promise.all([
    StockMovement.find(built.filter)
      .sort({ timestamp: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate('product', 'title sku')
      .populate('actorId', 'name')
      .lean(),
    StockMovement.countDocuments(built.filter),
  ]);
  res.json({
    movements: rows.map(toMovementItem),
    pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
  });
});

/** Admin product detail (any status, includes costPrice). */
router.get('/manage/:id', authRequired, adminRequired, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return badRequest(res, 'Invalid id');
  const product = await Product.findById(req.params.id).populate('category', 'name slug');
  if (!product) return res.status(404).json({ message: 'Product not found' });
  res.json({ product });
});

/** Public product detail by id: active products only, no internal fields. */
router.get('/:id', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return badRequest(res, 'Invalid id');
  const product = await Product.findOne({ _id: req.params.id, isActive: true })
    .select(PUBLIC_PROJECTION)
    .populate('category', 'name slug');
  if (!product) return res.status(404).json({ message: 'Product not found' });
  res.json({ product });
});

async function skuTaken(sku, excludeId) {
  const filter = { sku: new RegExp(`^${escapeRegex(sku)}$`, 'i') };
  if (excludeId) filter._id = { $ne: excludeId };
  return Boolean(await Product.exists(filter));
}

async function slugTaken(slug, excludeId) {
  const filter = { slug };
  if (excludeId) filter._id = { $ne: excludeId };
  return Boolean(await Product.exists(filter));
}

function conflict(res, field, message) {
  return res.status(409).json({ message, errors: { [field]: message } });
}

/** Splits parsed data into $set / $unset (blank optional fields are removed). */
function toUpdate(data) {
  const $set = {};
  const $unset = {};
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) $unset[key] = '';
    else $set[key] = value;
  }
  const update = {};
  if (Object.keys($set).length) update.$set = $set;
  if (Object.keys($unset).length) update.$unset = $unset;
  return update;
}

/** New category assignments must point at an existing, active category. */
async function assignableCategoryError(categoryId) {
  const category = await Category.findById(categoryId).select('isActive');
  if (!category) return 'category does not exist';
  if (category.isActive === false) return 'category is inactive; activate it or choose another category';
  return null;
}

router.post('/', authRequired, adminRequired, async (req, res, next) => {
  const { data, errors } = parseProductInput(req.body);
  Object.assign(errors, crossFieldErrors(data));
  if (!errors.slug && !errors.title && !data.slug) {
    data.slug = slugify(data.title).replace(/_/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    if (!data.slug) errors.slug = 'enter a URL slug (the title has no letters or numbers to build one from)';
  }
  if (Object.keys(errors).length) return res.status(400).json(validationBody(errors));

  const categoryError = await assignableCategoryError(data.category);
  if (categoryError) return res.status(400).json(validationBody({ category: categoryError }));
  if (data.sku && (await skuTaken(data.sku))) return conflict(res, 'sku', 'SKU already exists');
  if (await slugTaken(data.slug)) return conflict(res, 'slug', 'Slug already exists');

  const { $set } = toUpdate(data);
  try {
    const product = await Product.create($set);
    await product.populate('category', 'name slug');
    res.status(201).json({ product });
  } catch (err) {
    if (err?.code === 11000) return conflict(res, 'slug', 'Slug already exists');
    next(err);
  }
});

/**
 * Stock on a product edit (Phase 5G.3). Omitted stock is never written. A stock change must carry
 * expectedStock (the value shown when the form was opened); it is applied only if the database still
 * holds that value, in the same atomic update as the other edits. Returns { expectedStock } or errors.
 */
function editStockGuard(body, errors) {
  const own = (key) => body !== null && typeof body === 'object' && Object.prototype.hasOwnProperty.call(body, key);
  if (!own('stock')) {
    if (own('expectedStock')) errors.expectedStock = 'expectedStock is only accepted together with a stock change';
    return null;
  }
  if (!own('expectedStock')) {
    errors.expectedStock = 'expectedStock (the stock shown when you opened the product) is required to change stock';
    return null;
  }
  try {
    return { expectedStock: parseExpectedStock(body.expectedStock) };
  } catch (err) {
    errors.expectedStock = err.message;
    return null;
  }
}

router.put('/:id', authRequired, adminRequired, async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.id)) return badRequest(res, 'Invalid id');
  const existing = await Product.findById(req.params.id);
  if (!existing) return res.status(404).json({ message: 'Product not found' });

  const { data, errors } = parseProductInput(req.body, { partial: true });
  const stockGuard = editStockGuard(req.body, errors);
  Object.assign(errors, crossFieldErrors({ ...existing.toObject(), ...data }));
  if (Object.keys(errors).length) return res.status(400).json(validationBody(errors));

  // Keeping a product's current (possibly inactive) category is always allowed; moving it needs an active one.
  if (data.category && String(existing.category) !== data.category) {
    const categoryError = await assignableCategoryError(data.category);
    if (categoryError) return res.status(400).json(validationBody({ category: categoryError }));
  }
  if (data.sku && (await skuTaken(data.sku, existing._id))) return conflict(res, 'sku', 'SKU already exists');
  if (data.slug && data.slug !== existing.slug && (await slugTaken(data.slug, existing._id))) {
    return conflict(res, 'slug', 'Slug already exists');
  }

  // One atomic update: when stock is changed, the filter also requires the stock the admin saw, so a
  // sale, cancellation or another admin's change in the meantime makes the whole edit fail (409)
  // instead of being overwritten. Without a stock change, stock is not in the update at all.
  const update = toUpdate(data);
  const filter = { _id: existing._id, ...(stockGuard ? expectedStockFilter(stockGuard.expectedStock) : {}) };
  try {
    let product;
    let reason = null;
    if (!stockGuard) {
      product = await Product.findOneAndUpdate(filter, update, { new: true, runValidators: true })
        .populate('category', 'name slug');
    } else {
      reason = parseOptionalStockReason(req.body?.stockReason) || SYSTEM_REASONS.product_edit;
      const rollback = productEditRollback(existing.toObject(), update);
      const key = movementKey('product_edit', [existing._id, new mongoose.Types.ObjectId()]);
      await recoverOpenLedgers();
      product = await runWithOptionalTransaction(async (session) => {
        const options = { new: true, runValidators: true };
        if (session) options.session = session;
        if (!session) {
          if (data.stock === stockGuard.expectedStock) {
            return Product.findOneAndUpdate(filter, update, options).populate('category', 'name slug');
          }
          const movement = buildMovement({
            product: existing._id,
            delta: data.stock - stockGuard.expectedStock,
            previousStock: stockGuard.expectedStock,
            newStock: data.stock,
            reason,
            actorId: req.userId,
            source: 'product_edit',
            idempotencyKey: key,
          });
          const marked = {
            $set: {
              ...(update.$set || {}),
              pendingStockLedger: {
                idempotencyKey: key,
                phase: 'open',
                movement: { ...movement, product: undefined },
                rollback,
              },
            },
          };
          if (update.$unset && Object.keys(update.$unset).length) marked.$unset = update.$unset;
          const updated = await Product.findOneAndUpdate(
            { ...filter, pendingStockLedger: { $exists: false } },
            marked,
            options,
          ).populate('category', 'name slug');
          if (!updated) return null;
          await finishNonTransactionLedger({
            movement,
            rollback,
            failureMessage: 'Nothing was saved because the movement record could not be written.',
            ...ledgerHooks(updated._id, key, rollback),
          });
          return updated;
        }
        const updated = await Product.findOneAndUpdate(filter, update, options).populate('category', 'name slug');
        if (!updated || updated.stock === stockGuard.expectedStock) return updated;
        const doc = buildMovement({
          product: updated._id,
          delta: updated.stock - stockGuard.expectedStock,
          previousStock: stockGuard.expectedStock,
          newStock: updated.stock,
          reason,
          actorId: req.userId,
          source: 'product_edit',
          idempotencyKey: key,
        });
        try {
          await insertMovement(doc, session);
        } catch {
          throw new StockLedgerError('Nothing was saved because the movement record could not be written.');
        }
        return updated;
      }, {
        isTransactionUnsupported,
        startSession: () => mongoose.startSession(),
      });
    }
    if (!product) {
      const current = await Product.findById(existing._id).select('stock').lean();
      if (!current) return res.status(404).json({ message: 'Product not found' });
      const currentStock = stockValue(current);
      const message = `Stock changed while this form was open (now ${currentStock}). Nothing was saved. Review the current quantity, then save again.`;
      return res.status(409).json({ message, code: 'STOCK_CONFLICT', currentStock, errors: { stock: message } });
    }
    if (stockGuard && product.stock !== stockGuard.expectedStock) {
      logStockChange({
        actorId: String(req.userId), productId: String(product._id), operation: 'product_edit', quantity: product.stock,
        previousStock: stockGuard.expectedStock, newStock: product.stock, reason,
      });
    }
    res.json({ product });
  } catch (err) {
    if (err instanceof StockInputError) {
      return res.status(400).json({ message: err.message, ...(err.errors ? { errors: err.errors } : {}) });
    }
    if (err instanceof StockLedgerError) return res.status(503).json({ message: err.message });
    if (err?.code === 11000) return conflict(res, 'slug', 'Slug already exists');
    next(err);
  }
});

/* ── Manual stock operations (Phase 5G.2): atomic, admin only, reason required ─────────── */

function stockError(res, err) {
  if (err instanceof StockInputError) return res.status(400).json({ message: err.message, ...(err.errors ? { errors: err.errors } : {}) });
  if (err instanceof StockAdjustmentError) return res.status(err.status).json({ message: err.message, ...err.extra });
  throw err;
}

/** Add or remove units: { operation: 'add' | 'remove', quantity, reason }. */
router.post('/:id/stock/adjust', authRequired, adminRequired, async (req, res) => {
  try {
    const input = parseStockAdjustment(req.body);
    res.json(await adjustStock({ productId: req.params.id, ...input, actorId: req.userId }));
  } catch (err) {
    stockError(res, err);
  }
});

/** Physical recount: { quantity, expectedStock, reason }; 409 + currentStock if stock changed. */
router.post('/:id/stock/set', authRequired, adminRequired, async (req, res) => {
  try {
    const input = parseStockSet(req.body);
    res.json(await setStock({ productId: req.params.id, ...input, actorId: req.userId }));
  } catch (err) {
    stockError(res, err);
  }
});

/**
 * Soft delete: the product is hidden from the storefront (isActive=false) but kept, because orders,
 * wishlists and reports reference it. It can be restored from the edit page (status → Active).
 */
router.delete('/:id', authRequired, adminRequired, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return badRequest(res, 'Invalid id');
  const product = await Product.findByIdAndUpdate(req.params.id, { isActive: false }, { new: true });
  if (!product) return res.status(404).json({ message: 'Product not found' });
  res.json({ product });
});

export default router;
