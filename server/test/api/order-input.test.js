// Order input and privacy coverage that does not run checkout/payment flows.
// Cart parser edge cases remain covered by server/test/unit/order-input.test.js.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext, expectStatus } from '../helpers/harness.js';

const ctx = await createTestContext(import.meta.url);
after(() => ctx.close());

describe('Order input safety (payment-independent paths)', { skip: ctx.skipReason }, () => {
  let fx;
  before(async () => { fx = await ctx.seed(); });

  test('checkout endpoint never creates an order or reserves stock before online payment verification', async () => {
    const beforeOrders = await ctx.models.Order.countDocuments();
    const beforeStock = (await ctx.models.Product.findById(fx.lace._id)).stock;
    for (const body of [
      { items: [{ productId: String(fx.lace._id), quantity: 1 }], shippingAddress: { line1: 'x', pincode: '400001' } },
      { items: [{ productId: String(fx.lace._id), quantity: 1 }], shippingAddress: { line1: 'x', pincode: '400001' }, paymentMethod: 'cod' },
      { items: [{ productId: String(fx.lace._id), quantity: 1 }], shippingAddress: { line1: 'x', pincode: '400001' }, paymentMethod: 'paid' },
      { items: [], shippingAddress: {} },
      { items: [{ productId: 'not-an-id', quantity: -4 }], shippingAddress: {} },
    ]) {
      const res = await ctx.request('POST', '/orders', { token: fx.tokens.customer, body });
      expectStatus(assert, res, 403);
      assert.match(res.body.message, /pay online/);
    }
    expectStatus(assert, await ctx.request('POST', '/orders', { body: {} }), 401);
    assert.equal(await ctx.models.Order.countDocuments(), beforeOrders);
    assert.equal((await ctx.models.Product.findById(fx.lace._id)).stock, beforeStock);
  });

  test('status filters reject operators and accept known values for admin and customer lists', async () => {
    const pending = await ctx.createOrderFixture({ user: fx.customer, items: [{ productId: fx.lace._id, quantity: 1 }] });
    const admin = (query) => ctx.request('GET', `/orders${query}`, { token: fx.tokens.admin });
    const mine = (query) => ctx.request('GET', `/orders/my${query}`, { token: fx.tokens.customer });
    for (const get of [admin, mine]) {
      for (const query of ['?status=teleported', '?status=PENDING', '?status[$ne]=cancelled', '?status[$in][]=pending', '?status=pending&status=shipped']) {
        const res = await get(query);
        expectStatus(assert, res, 400, query);
      }
      const valid = await get('?status=pending');
      expectStatus(assert, valid, 200);
      assert.ok(valid.body.orders.some((order) => order._id === String(pending._id)));
      expectStatus(assert, await get('?status='), 200);
    }
    expectStatus(assert, await ctx.request('GET', '/orders?status=pending', { token: fx.tokens.customer }), 403);
    expectStatus(assert, await ctx.request('GET', '/orders/my?status=pending'), 401);
  });

  test('tracking requires an authenticated owner and keeps an allowlisted response', async () => {
    const order = await ctx.createOrderFixture({ user: fx.customer, items: [{ productId: fx.lace._id, quantity: 2 }] });
    const base = `/orders/track?orderNumber=${order.orderNumber}`;
    const valid = await ctx.request('GET', `${base}&email=%20Customer@PARISUTRA.test%20`, { token: fx.tokens.customer });
    expectStatus(assert, valid, 200);
    assert.deepEqual(Object.keys(valid.body.order).sort(), ['createdAt', 'itemCount', 'items', 'orderNumber', 'status', 'total', 'updatedAt']);
    for (const query of [
      `${base}&email=wrong@example.test`,
      `${base}&email=not-an-email`,
      '/orders/track?orderNumber[$ne]=x&email[$ne]=y',
      `${base}&orderNumber=AL1&email=customer@parisutra.test`,
    ]) expectStatus(assert, await ctx.request('GET', query, { token: fx.tokens.customer }), query.includes('wrong@') ? 404 : 400, query);
    expectStatus(assert, await ctx.request('GET', `${base}&email=customer@parisutra.test`), 401);
    const response = JSON.stringify(valid.body);
    for (const secret of [fx.customer.email, '9999999999', 'Test line', 'paymentStatus', 'razorpay']) assert.ok(!response.includes(secret), `tracking leaked ${secret}`);
  });

  test('account reads and cancellation cannot access another customer order', async () => {
    const other = await ctx.createUser({ email: 'other@parisutra.test' });
    const order = await ctx.createOrderFixture({ user: other.user, items: [{ productId: fx.lace._id, quantity: 1 }], reserveStock: true });
    expectStatus(assert, await ctx.request('GET', `/orders/my/${order._id}`, { token: fx.tokens.customer }), 404);
    expectStatus(assert, await ctx.request('PATCH', `/orders/my/${order._id}/cancel`, { token: fx.tokens.customer }), 404);
    assert.equal((await ctx.models.Order.findById(order._id)).status, 'pending');
  });
});
