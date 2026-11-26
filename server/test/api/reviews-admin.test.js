import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext, expectStatus } from '../helpers/harness.js';

const ctx = await createTestContext(import.meta.url);
after(() => ctx.close());

describe('Admin review management API', { skip: ctx.skipReason }, () => {
  let fx;
  let Review;
  before(async () => {
    fx = await ctx.seed();
    ({ Review } = await import('../../src/models/Review.js'));
  });

  test('moderation, reply and deletion operate on persisted records and update product rating stats', async () => {
    const review = await Review.create({
      product: fx.lace._id,
      user: fx.customer._id,
      customerName: 'Synthetic Reviewer',
      customerEmail: 'customer@parisutra.test',
      rating: 4,
      title: 'Good trim',
      comment: 'Synthetic test review.',
      status: 'pending',
      isVerifiedPurchase: true,
    });

    expectStatus(assert, await ctx.request('GET', '/reviews/admin'), 401);
    expectStatus(assert, await ctx.request('GET', '/reviews/admin', { token: fx.tokens.customer }), 403);
    const listed = await ctx.request('GET', '/reviews/admin?status=pending&rating=4&search=Synthetic%20Reviewer', { token: fx.tokens.admin });
    expectStatus(assert, listed, 200);
    assert.equal(listed.body.totalCount, 1);
    assert.equal(String(listed.body.reviews[0]._id), String(review._id));
    assert.equal(listed.body.reviews[0].product.title, 'Test Gold Lace');

    const invalid = await ctx.request('PATCH', `/reviews/admin/${review._id}/status`, { token: fx.tokens.admin, body: { status: 'fake' } });
    expectStatus(assert, invalid, 400);
    const published = await ctx.request('PATCH', `/reviews/admin/${review._id}/status`, { token: fx.tokens.admin, body: { status: 'published' } });
    expectStatus(assert, published, 200);
    assert.equal((await Review.findById(review._id)).status, 'published');
    let product = await ctx.models.Product.findById(fx.lace._id).lean();
    assert.equal(product.reviewCount, 1);
    assert.equal(product.rating, 4);

    const reply = await ctx.request('POST', `/reviews/admin/${review._id}/reply`, { token: fx.tokens.admin, body: { text: 'Thank you for sharing your feedback.' } });
    expectStatus(assert, reply, 200);
    assert.equal((await Review.findById(review._id)).adminReply.text, 'Thank you for sharing your feedback.');

    const removed = await ctx.request('DELETE', `/reviews/admin/${review._id}`, { token: fx.tokens.admin });
    expectStatus(assert, removed, 200);
    assert.equal(await Review.findById(review._id), null);
    product = await ctx.models.Product.findById(fx.lace._id).lean();
    assert.equal(product.reviewCount, 0);
  });
});
