// REGRESSION — inventory consistency (ADM-005, ADM-012).
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext, expectStatus } from '../helpers/harness.js';

const ctx = await createTestContext(import.meta.url);
after(() => ctx.close());

describe('Inventory consistency', { skip: ctx.skipReason }, () => {
  let fx;
  const stockOf = async (id) => (await ctx.models.Product.findById(id)).stock;
  before(async () => { fx = await ctx.seed(); });

  test('ORD-10 (ADM-005) admin cancelling an order restores the reserved stock', async () => {
    await ctx.models.Product.updateOne({ _id: fx.trim._id }, { stock: 3 });
    const placed = await ctx.createOrderFixture({ user: fx.customer, items: [{ productId: String(fx.trim._id), quantity: 2 }], reserveStock: true });
    assert.equal(await stockOf(fx.trim._id), 1, 'precondition: stock deducted');
    expectStatus(assert, await ctx.request('PATCH', `/orders/${placed._id}/status`, { token: fx.tokens.admin, body: { status: 'cancelled' } }), 200);
    assert.equal(await stockOf(fx.trim._id), 3);
  });

  test('INV-01 (ADM-005) customer cancelling their own order restores stock', async () => {
    await ctx.models.Product.updateOne({ _id: fx.lace._id }, { stock: 10 });
    const placed = await ctx.createOrderFixture({ user: fx.customer, items: [{ productId: String(fx.lace._id), quantity: 4 }], reserveStock: true });
    expectStatus(assert, await ctx.request('PATCH', `/orders/my/${placed._id}/cancel`, { token: fx.tokens.customer }), 200);
    assert.equal(await stockOf(fx.lace._id), 10);
  });

  test('INV-02 (ADM-005/006) repeating "cancelled" does not restore stock twice', async () => {
    await ctx.models.Product.updateOne({ _id: fx.lace._id }, { stock: 10 });
    const placed = await ctx.createOrderFixture({ user: fx.customer, items: [{ productId: String(fx.lace._id), quantity: 2 }], reserveStock: true });
    const id = placed._id;
    await ctx.request('PATCH', `/orders/${id}/status`, { token: fx.tokens.admin, body: { status: 'cancelled' } });
    await ctx.request('PATCH', `/orders/${id}/status`, { token: fx.tokens.admin, body: { status: 'cancelled' } });
    assert.equal(await stockOf(fx.lace._id), 10, 'stock must equal the pre-order level exactly once');
  });

  test.skip('INV-03 concurrent checkout oversell prevention', 'Checkout requires the owner-excluded online payment flow.');

  test.skip('INV-04 failed multi-line checkout rollback', 'Checkout requires the owner-excluded online payment flow.');
});
