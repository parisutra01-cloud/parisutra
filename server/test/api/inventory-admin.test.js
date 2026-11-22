// Admin inventory list (Phase 5G.4): GET /api/products/inventory. Isolated MongoDB.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext, expectStatus } from '../helpers/harness.js';

const ctx = await createTestContext(import.meta.url);
after(() => ctx.close());

describe('Admin inventory list', { skip: ctx.skipReason }, () => {
  let fx;
  const inv = async (query = '', token) => {
    const res = await ctx.request('GET', `/products/inventory${query}`, { token: token === undefined ? fx.tokens.admin : token });
    return res;
  };
  const titles = (res) => res.body.products.map((p) => p.title).sort();

  before(async () => {
    fx = await ctx.seed(); // Test Gold Lace: SKU-1, stock 10 (alert 10 → low); Test Silver Trim: SKU-2, stock 3 (low)
    const { Product } = ctx.models;
    const base = { category: fx.trims._id, price: 50 };
    await Product.create({ ...base, title: 'Plenty Tassel', slug: 'plenty-tassel', sku: 'TAS-9', stock: 500 });
    await Product.create({ ...base, title: 'Empty Pom', slug: 'empty-pom', sku: 'POM-0', stock: 0 });
    await Product.create({ ...base, title: 'Untracked Zero Bead', slug: 'untracked-zero-bead', sku: 'BEAD-U', stock: 0, trackStock: false });
    await Product.create({ ...base, title: 'Hidden Draft Fringe', slug: 'hidden-draft-fringe', sku: 'FR-H', stock: 40, isActive: false, lowStockAlert: 5 });
    const legacy = await Product.create({ ...base, title: 'Legacy No Stock', slug: 'legacy-no-stock', sku: 'LEG-1' });
    await Product.collection.updateOne({ _id: legacy._id }, { $unset: { stock: '', lowStockAlert: '', trackStock: '' } });
  });

  test('INVA-01 real products with only inventory fields (no prices, cost price or descriptions)', async () => {
    const res = await inv('?limit=100');
    expectStatus(assert, res, 200);
    assert.equal(res.body.pagination.total, 7);
    const lace = res.body.products.find((p) => p.sku === 'SKU-1');
    assert.deepEqual(Object.keys(lace).sort(), ['_id', 'category', 'image', 'isActive', 'lowStockAlert', 'sku', 'slug', 'stock', 'stockRecorded', 'stockStatus', 'title', 'trackStock', 'unit', 'updatedAt']);
    assert.deepEqual(lace.category, { _id: String(fx.laces._id), name: 'Laces' });
    assert.equal(lace.image, '/images/product-1.jpg');
    const raw = JSON.stringify(res.body);
    for (const field of ['costPrice', '"price"', 'description', 'metaTitle']) assert.ok(!raw.includes(field), field);
  });

  test('INVA-02 stock status follows checkout: untracked is "not_tracked", never out of stock; legacy missing stock is 0', async () => {
    const res = await inv('?limit=100');
    const by = Object.fromEntries(res.body.products.map((p) => [p.sku, p]));
    assert.equal(by['TAS-9'].stockStatus, 'in_stock');
    assert.equal(by['SKU-1'].stockStatus, 'low_stock', 'at the alert level is low');
    assert.equal(by['SKU-2'].stockStatus, 'low_stock');
    assert.equal(by['POM-0'].stockStatus, 'out_of_stock');
    assert.deepEqual([by['BEAD-U'].stockStatus, by['BEAD-U'].trackStock, by['BEAD-U'].stock], ['not_tracked', false, 0]);
    assert.deepEqual([by['LEG-1'].stock, by['LEG-1'].stockRecorded, by['LEG-1'].stockStatus, by['LEG-1'].trackStock, by['LEG-1'].lowStockAlert], [0, false, 'out_of_stock', true, 10]);
    assert.deepEqual([by['FR-H'].isActive, by['FR-H'].stockStatus], [false, 'in_stock']);
    assert.deepEqual(res.body.stats, { total: 7, inStock: 2, lowStock: 2, outOfStock: 2, notTracked: 1, inactive: 1 });
  });

  test('INVA-03 status filters match the counts and the per-product status', async () => {
    const expected = {
      in: ['Hidden Draft Fringe', 'Plenty Tassel'],
      low: ['Test Gold Lace', 'Test Silver Trim'],
      out: ['Empty Pom', 'Legacy No Stock'],
      untracked: ['Untracked Zero Bead'],
    };
    for (const [stock, names] of Object.entries(expected)) {
      const res = await inv(`?stock=${stock}`);
      expectStatus(assert, res, 200, stock);
      assert.deepEqual(titles(res), names, stock);
    }
    assert.deepEqual(titles(await inv('?tracking=untracked')), ['Untracked Zero Bead']);
    assert.equal((await inv('?tracking=tracked')).body.pagination.total, 6);
    assert.deepEqual(titles(await inv('?stock=out&tracking=untracked')), [], 'untracked never appears as out of stock');
    assert.deepEqual(titles(await inv('?status=inactive')), ['Hidden Draft Fringe']);
    assert.deepEqual(titles(await inv('?status=active&stock=in')), ['Plenty Tassel']);
  });

  test('INVA-04 search by product name or SKU (case-insensitive, special characters are literal)', async () => {
    assert.deepEqual(titles(await inv('?q=silver')), ['Test Silver Trim']);
    assert.deepEqual(titles(await inv('?q=tas-9')), ['Plenty Tassel']);
    assert.deepEqual(titles(await inv('?q=SKU-')), ['Test Gold Lace', 'Test Silver Trim']);
    assert.deepEqual(titles(await inv(`?q=${encodeURIComponent('.*')}`)), []);
    assert.deepEqual(titles(await inv('?q=pom&stock=out')), ['Empty Pom']);
  });

  test('INVA-05 server-side pagination reaches every product with no duplicates', async () => {
    const { Product } = ctx.models;
    await Product.insertMany(Array.from({ length: 45 }, (_, i) => ({
      title: `Bulk Ribbon ${String(i + 1).padStart(2, '0')}`, slug: `bulk-ribbon-${i + 1}`, sku: `BR-${i + 1}`, category: fx.trims._id, price: 10, stock: 100 + i,
    })));
    const seen = [];
    let pages;
    for (let page = 1; page <= 10; page += 1) {
      const res = await inv(`?q=bulk&limit=20&page=${page}`);
      expectStatus(assert, res, 200);
      pages = res.body.pagination.pages;
      seen.push(...res.body.products.map((p) => p.title));
      if (page >= pages) break;
    }
    assert.equal(pages, 3);
    assert.equal(seen.length, 45);
    assert.equal(new Set(seen).size, 45);
    assert.deepEqual(seen, [...seen].sort(), 'default order is by name');
    const last = await inv('?q=bulk&limit=20&page=3');
    assert.equal(last.body.products.length, 5);
    assert.equal((await inv('?limit=500')).body.pagination.limit, 100, 'limit is capped');
    const stockAsc = (await inv('?q=bulk&sort=stock-asc&limit=3')).body.products.map((p) => p.stock);
    assert.deepEqual(stockAsc, [100, 101, 102]);
    await Product.deleteMany({ slug: /^bulk-ribbon-/ });
  });

  test('INVA-06 invalid filters are rejected; operator objects are ignored, never applied', async () => {
    for (const q of ['?stock=lots', '?tracking=maybe', '?status=gone', '?category=abc', '?stock=constructor', '?stock=__proto__']) {
      expectStatus(assert, await inv(q), 400, q);
    }
    for (const q of ['?stock[$ne]=x', '?q[$regex]=.*', '?tracking[$gt]=', '?sort[$where]=1']) {
      const res = await inv(q);
      expectStatus(assert, res, 200, q);
      assert.equal(res.body.pagination.total, 7, `${q} is treated as no filter`);
    }
  });

  test('INVA-07 admin only: no token 401, customer 403 (list and stock operations)', async () => {
    const id = String(fx.lace._id);
    expectStatus(assert, await inv('', null), 401);
    expectStatus(assert, await inv('', fx.tokens.customer), 403);
    const ops = [
      ['adjust', { operation: 'add', quantity: 1, reason: 'x' }],
      ['set', { quantity: 1, expectedStock: 10, reason: 'x' }],
    ];
    for (const [op, body] of ops) {
      expectStatus(assert, await ctx.request('POST', `/products/${id}/stock/${op}`, { body }), 401, op);
      expectStatus(assert, await ctx.request('POST', `/products/${id}/stock/${op}`, { token: fx.tokens.customer, body }), 403, op);
    }
    assert.equal((await ctx.models.Product.findById(id).lean()).stock, 10);
  });

  test('INVA-08 the inventory list is read-only and the product list contract is unchanged', async () => {
    const before = await ctx.models.Product.find().sort({ _id: 1 }).lean();
    await inv('?limit=100');
    await inv('?stock=low');
    assert.deepEqual(await ctx.models.Product.find().sort({ _id: 1 }).lean(), before);
    const manage = await ctx.request('GET', '/products/manage?stock=in&limit=100', { token: fx.tokens.admin });
    expectStatus(assert, manage, 200);
    assert.ok(manage.body.products.some((p) => p.title === 'Untracked Zero Bead'), '/manage keeps counting untracked products as in stock');
    const full = await ctx.request('GET', '/products/manage?q=SKU-1', { token: fx.tokens.admin });
    assert.ok('costPrice' in full.body.products.find((p) => p.sku === 'SKU-1'), '/manage still returns full documents');
    assert.deepEqual(Object.keys(manage.body.stats).sort(), ['active', 'inactive', 'lowStock', 'outOfStock', 'total']);
  });
});
