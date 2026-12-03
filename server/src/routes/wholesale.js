import mongoose from 'mongoose';
import { asyncRouter } from '../utils/asyncRouter.js';
import { WholesaleEnquiry } from '../models/WholesaleEnquiry.js';
import { WholesaleWorkspaceRecord } from '../models/WholesaleWorkspaceRecord.js';
import { WholesaleCatalogEntry } from '../models/WholesaleCatalogEntry.js';
import { Product } from '../models/Product.js';
import { authRequired, adminRequired } from '../middleware/auth.js';
import { parseEnquiryStatus, pickCustomerEnquiry } from '../utils/wholesaleEnquiryInput.js';

const router = asyncRouter();
const admin = [authRequired, adminRequired];
const RECORD_KINDS = new Set(['price-list', 'quote', 'bulk-order', 'credit-account', 'payment']);
const RECORD_STATUSES = {
  'price-list': ['active', 'inactive'],
  quote: ['draft', 'sent', 'accepted', 'rejected', 'converted'],
  'bulk-order': ['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled'],
  'credit-account': ['active', 'on-hold', 'closed'],
  payment: ['received', 'refunded'],
};

const text = (value, max = 200) => typeof value === 'string' ? value.trim().slice(0, max) : '';
function validationError(message, fields = {}) {
  const error = new Error(message);
  error.status = 400;
  error.errors = fields;
  return error;
}

function parseWorkspaceRecord(body = {}) {
  const kind = text(body.kind, 30);
  if (!RECORD_KINDS.has(kind)) throw validationError('Choose a valid wholesale record type.');
  const item = {
    kind,
    name: text(body.name, 120),
    companyName: text(body.companyName, 160),
    contactName: text(body.contactName, 120),
    email: text(body.email, 254).toLowerCase(),
    phone: text(body.phone, 32),
    notes: text(body.notes, 2000),
    method: text(body.method, 40),
    reference: text(body.reference, 100),
    status: 'active',
  };
  if (item.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item.email)) throw validationError('Enter a valid email address.', { email: 'invalid' });

  if (kind === 'price-list') {
    const discountPercent = Number(body.discountPercent);
    const minOrderQuantity = Number(body.minOrderQuantity);
    if (!item.name) throw validationError('A price list name is required.', { name: 'required' });
    if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 100) throw validationError('Discount must be from 0 to 100%.', { discountPercent: 'invalid' });
    if (!Number.isInteger(minOrderQuantity) || minOrderQuantity < 1) throw validationError('Minimum order quantity must be at least 1.', { minOrderQuantity: 'invalid' });
    item.discountPercent = discountPercent;
    item.minOrderQuantity = minOrderQuantity;
  } else if (kind === 'quote' || kind === 'bulk-order') {
    if (!item.companyName || !item.contactName || !item.email) throw validationError('Company, contact name, and email are required.');
    if (!mongoose.isValidObjectId(body.productId)) throw validationError('Choose a valid catalog product.', { productId: 'invalid' });
    const quantity = Number(body.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000000) throw validationError('Quantity must be a whole number from 1 to 1,000,000.', { quantity: 'invalid' });
    item.productId = body.productId;
    item.quantity = quantity;
    if (body.priceListId) {
      if (!mongoose.isValidObjectId(body.priceListId)) throw validationError('Choose a valid price list.', { priceListId: 'invalid' });
      item.priceListId = body.priceListId;
    }
    item.status = kind === 'quote' ? 'draft' : 'pending';
  } else if (kind === 'credit-account') {
    if (!item.companyName || !item.email) throw validationError('Company and email are required.');
    const creditLimit = Number(body.amount);
    if (!Number.isFinite(creditLimit) || creditLimit < 0 || creditLimit > 100000000) throw validationError('Credit limit must be a valid non-negative amount.', { amount: 'invalid' });
    item.amount = creditLimit;
    item.status = 'active';
  } else if (kind === 'payment') {
    if (!item.companyName || !item.email) throw validationError('Company and email are required.');
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100000000) throw validationError('Payment must be greater than 0 and within the allowed limit.', { amount: 'invalid' });
    if (!item.method) throw validationError('Payment method is required.', { method: 'required' });
    item.amount = Math.round(amount * 100) / 100;
    item.status = 'received';
  }
  return item;
}

async function applyCatalogPrice(item) {
  if (!item.productId) return item;
  const [product, entry] = await Promise.all([
    Product.findById(item.productId).select('title price unit isActive').lean(),
    WholesaleCatalogEntry.findOne({ product: item.productId, enabled: true }).lean(),
  ]);
  if (!product || !product.isActive) throw validationError('This product is not available in the store catalog.');
  if (!entry) throw validationError('Set an active wholesale price for this product before creating a quote or bulk order.');
  if (item.quantity < entry.minimumQuantity) throw validationError(`This product requires a minimum wholesale quantity of ${entry.minimumQuantity}.`, { quantity: 'below minimum' });
  item.productTitle = product.title;
  let unitPrice = entry.wholesalePrice;
  if (item.priceListId) {
    const priceList = await WholesaleWorkspaceRecord.findOne({ _id: item.priceListId, kind: 'price-list', status: 'active' }).lean();
    if (!priceList) throw validationError('Choose an active wholesale price list.');
    if (item.quantity < priceList.minOrderQuantity) throw validationError(`This price list requires a minimum order quantity of ${priceList.minOrderQuantity}.`, { quantity: 'below minimum' });
    item.discountPercent = priceList.discountPercent;
    unitPrice = Math.round(unitPrice * (1 - priceList.discountPercent / 100) * 100) / 100;
  }
  item.unitPrice = unitPrice;
  item.amount = Math.round(unitPrice * item.quantity * 100) / 100;
}

router.post('/enquiries', async (req, res) => {
  const data = req.body || {};
  if (!data.companyName || !data.contactName || !data.email || !data.phone) {
    return res.status(400).json({ message: 'Company, contact name, email, and phone are required' });
  }
  // Validation and cast errors propagate to the central handler (400). Status and user are never copied.
  const enquiry = await WholesaleEnquiry.create(pickCustomerEnquiry(data));
  res.status(201).json({ message: 'Enquiry submitted. Our team will contact you shortly.', enquiry });
});

router.get('/enquiries', authRequired, adminRequired, async (_req, res) => {
  const enquiries = await WholesaleEnquiry.find().sort({ createdAt: -1 }).limit(200);
  res.json({ enquiries });
});

router.patch('/enquiries/:id/status', authRequired, adminRequired, async (req, res) => {
  const status = parseEnquiryStatus(req.body);
  if (!status) {
    return res.status(400).json({ message: 'Status must be new, contacted, quoted, or closed' });
  }
  const enquiry = await WholesaleEnquiry.findByIdAndUpdate(
    req.params.id,
    { status },
    { new: true, runValidators: true },
  );
  if (!enquiry) return res.status(404).json({ message: 'Not found' });
  res.json({ enquiry });
});

router.get('/stats', ...admin, async (_req, res) => {
  const [enquiries, counts, totals, activeCatalog] = await Promise.all([
    WholesaleEnquiry.find().select('status').lean(),
    WholesaleWorkspaceRecord.aggregate([{ $group: { _id: '$kind', count: { $sum: 1 } } }]),
    WholesaleWorkspaceRecord.aggregate([
      { $match: { kind: { $in: ['quote', 'bulk-order', 'payment'] } } },
      { $group: { _id: '$kind', amount: { $sum: '$amount' } } },
    ]),
    WholesaleCatalogEntry.countDocuments({ enabled: true }),
  ]);
  const countMap = Object.fromEntries(counts.map((item) => [item._id, item.count]));
  const amountMap = Object.fromEntries(totals.map((item) => [item._id, item.amount]));
  res.json({
    enquiries: enquiries.length,
    newEnquiries: enquiries.filter((item) => item.status === 'new').length,
    customers: new Set((await WholesaleEnquiry.distinct('email')).map((email) => String(email).toLowerCase())).size,
    records: countMap,
    amounts: amountMap,
    activeCatalog,
  });
});

router.get('/customers', ...admin, async (_req, res) => {
  const enquiries = await WholesaleEnquiry.find().sort({ createdAt: -1 }).limit(1000).lean();
  const byEmail = new Map();
  for (const enquiry of enquiries) {
    const key = String(enquiry.email || '').trim().toLowerCase();
    if (!key) continue;
    const current = byEmail.get(key);
    if (!current) {
      byEmail.set(key, {
        email: key,
        companyName: enquiry.companyName,
        contactName: enquiry.contactName,
        phone: enquiry.phone,
        city: enquiry.city || '',
        enquiries: 1,
        lastEnquiryAt: enquiry.createdAt,
        status: enquiry.status,
      });
    } else {
      current.enquiries += 1;
    }
  }
  res.json({ customers: [...byEmail.values()] });
});

router.get('/records', ...admin, async (req, res) => {
  const kind = text(req.query.kind, 30);
  if (!RECORD_KINDS.has(kind)) return res.status(400).json({ message: 'Choose a valid wholesale record type.' });
  const records = await WholesaleWorkspaceRecord.find({ kind }).sort({ createdAt: -1 }).limit(500).lean();
  res.json({ records });
});

router.post('/records', ...admin, async (req, res) => {
  const record = parseWorkspaceRecord(req.body);
  await applyCatalogPrice(record);
  if (record.kind === 'credit-account' && await WholesaleWorkspaceRecord.exists({ kind: 'credit-account', email: record.email })) {
    return res.status(409).json({ message: 'A credit account already exists for this email.' });
  }
  const created = await WholesaleWorkspaceRecord.create(record);
  res.status(201).json({ record: created });
});

router.patch('/records/:id/status', ...admin, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid id.' });
  const record = await WholesaleWorkspaceRecord.findById(req.params.id);
  if (!record) return res.status(404).json({ message: 'Wholesale record not found.' });
  const status = text(req.body?.status, 32);
  if (!RECORD_STATUSES[record.kind]?.includes(status)) return res.status(400).json({ message: 'Invalid status for this record.' });
  if (record.kind === 'quote' && status === 'converted' && record.status !== 'accepted') {
    return res.status(409).json({ message: 'Accept the quotation before converting it to a bulk order.' });
  }
  record.status = status;
  await record.save();
  if (record.kind === 'quote' && status === 'converted') {
    await WholesaleWorkspaceRecord.updateOne(
      { convertedFrom: record._id },
      { $setOnInsert: {
        kind: 'bulk-order',
        companyName: record.companyName,
        contactName: record.contactName,
        email: record.email,
        phone: record.phone,
        notes: record.notes,
        productId: record.productId,
        priceListId: record.priceListId,
        productTitle: record.productTitle,
        quantity: record.quantity,
        unitPrice: record.unitPrice,
        amount: record.amount,
        status: 'pending',
        convertedFrom: record._id,
      } },
      { upsert: true }
    );
  }
  res.json({ record });
});

router.delete('/records/:id', ...admin, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid id.' });
  const record = await WholesaleWorkspaceRecord.findByIdAndDelete(req.params.id);
  if (!record) return res.status(404).json({ message: 'Wholesale record not found.' });
  res.json({ ok: true });
});

router.get('/catalog', ...admin, async (_req, res) => {
  const [products, entries] = await Promise.all([
    Product.find({ isActive: true }).select('title slug sku price unit stock images category').populate('category', 'name').sort({ title: 1 }).limit(500).lean(),
    WholesaleCatalogEntry.find().lean(),
  ]);
  const entryMap = new Map(entries.map((entry) => [String(entry.product), entry]));
  res.json({ products: products.map((product) => ({
    ...product,
    wholesale: entryMap.get(String(product._id)) || null,
  })) });
});

router.get('/catalog/public', async (_req, res) => {
  const entries = await WholesaleCatalogEntry.find({ enabled: true })
    .populate({ path: 'product', match: { isActive: true }, select: 'title slug price unit stock images category' })
    .sort({ updatedAt: -1 }).limit(100).lean();
  res.json({ products: entries.filter((entry) => entry.product).map((entry) => ({
    ...entry.product,
    wholesalePrice: entry.wholesalePrice,
    minimumQuantity: entry.minimumQuantity,
  })) });
});

router.put('/catalog/:productId', ...admin, async (req, res) => {
  const { productId } = req.params;
  if (!mongoose.isValidObjectId(productId)) return res.status(400).json({ message: 'Invalid product id.' });
  const wholesalePrice = Number(req.body?.wholesalePrice);
  const minimumQuantity = Number(req.body?.minimumQuantity);
  const enabled = req.body?.enabled;
  if (!Number.isFinite(wholesalePrice) || wholesalePrice < 0 || wholesalePrice > 10000000) return res.status(400).json({ message: 'Wholesale price must be a valid non-negative amount.' });
  if (!Number.isInteger(minimumQuantity) || minimumQuantity < 1 || minimumQuantity > 1000000) return res.status(400).json({ message: 'Minimum quantity must be a whole number greater than zero.' });
  if (typeof enabled !== 'boolean') return res.status(400).json({ message: 'Catalog status must be enabled or disabled.' });
  const product = await Product.findOne({ _id: productId, isActive: true }).select('_id');
  if (!product) return res.status(404).json({ message: 'Active product not found.' });
  const entry = await WholesaleCatalogEntry.findOneAndUpdate(
    { product: productId },
    { $set: { wholesalePrice: Math.round(wholesalePrice * 100) / 100, minimumQuantity, enabled } },
    { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
  );
  res.json({ entry });
});

export default router;
