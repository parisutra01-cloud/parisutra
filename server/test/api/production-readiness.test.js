import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext, expectStatus } from '../helpers/harness.js';
const ctx = await createTestContext(import.meta.url);
after(() => ctx.close());
let fixtures;
const seed = async () => fixtures ||= await ctx.seed();

test('Public ratings ignore historical sample counts and count only published reviews without modifying products', { skip: ctx.skipReason }, async () => {
  const fx = await seed();
  const { Review } = await import('../../src/models/Review.js');
  await ctx.models.Product.updateOne({ _id: fx.lace._id }, { rating: 4.9, reviewCount: 83 });
  const slug = fx.lace.slug;
  let result = await ctx.request('GET', '/products/slug/' + slug);
  expectStatus(assert, result, 200);
  assert.equal(result.body.product.reviewCount, 0);
  assert.equal(result.body.product.rating, 0);
  let reviews = await ctx.request('GET', '/reviews/product/' + slug);
  assert.equal(reviews.body.stats.averageRating, 0);
  assert.equal(reviews.body.stats.recommendedPercent, 0);
  await Review.create([
    { product: fx.lace._id, customerName: 'Test reviewer', rating: 4, comment: 'Published feedback', status: 'published' },
    { product: fx.lace._id, customerName: 'Test reviewer', rating: 1, comment: 'Not published', status: 'pending' },
  ]);
  result = await ctx.request('GET', '/products/slug/' + slug);
  assert.equal(result.body.product.reviewCount, 1);
  assert.equal(result.body.product.rating, 4);
  const listing = await ctx.request('GET', '/products');
  assert.equal(listing.body.products.find((p) => p._id === String(fx.lace._id)).reviewCount, 1);
  const stored = await ctx.models.Product.findById(fx.lace._id);
  assert.equal(stored.reviewCount, 83);
  assert.equal(stored.rating, 4.9);
});

test('Sitemap includes active public content and excludes private and inactive product routes', { skip: ctx.skipReason }, async () => {
  const fx = await seed();
  const sitemap = await fetch(ctx.base + '/sitemap.xml');
  assert.equal(sitemap.status, 200);
  assert.match(sitemap.headers.get('content-type'), /xml/);
  const xml = await sitemap.text();
  assert.match(xml, /<urlset/);
  assert.ok(xml.includes('/product/' + fx.lace.slug));
  assert.ok(!xml.includes('/admin'));
  await ctx.models.Product.updateOne({ _id: fx.lace._id }, { isActive: false });
  const next = await (await fetch(ctx.base + '/sitemap.xml')).text();
  assert.ok(!next.includes('/product/' + fx.lace.slug));
});
