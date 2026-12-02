// Order API coverage without invoking checkout or a payment provider.
// New orders are synthetic DB fixtures; POST /orders remains fail-closed until online payment is verified.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext, expectStatus } from '../helpers/harness.js';

const ctx = await createTestContext(import.meta.url);
after(() => ctx.close());

describe('Order APIs (payment-independent paths)', { skip: ctx.skipReason }, () => {
  let fx;
  before(async () => { fx = await ctx.seed(); });
  const fixture = (user = fx.customer, quantity = 1, reserveStock = false) =>
    ctx.createOrderFixture({ user, items: [{ productId: fx.lace._id, quantity }], reserveStock });

  test('checkout creation stays unavailable until the supported online payment is verified', async () => {
    const beforeCount = await ctx.models.Order.countDocuments();
    const beforeStock = (await ctx.models.Product.findById(fx.lace._id)).stock;
    expectStatus(assert, await ctx.placeOrder(fx.tokens.customer, [{ productId: String(fx.lace._id), quantity: 1 }]), 403);
    assert.match((await ctx.placeOrder(fx.tokens.customer, [{ productId: String(fx.lace._id), quantity: 1 }])).body.message, /pay online/);
    expectStatus(assert, await ctx.placeOrder(undefined, [{ productId: String(fx.lace._id), quantity: 1 }]), 401);
    assert.equal(await ctx.models.Order.countDocuments(), beforeCount);
    assert.equal((await ctx.models.Product.findById(fx.lace._id)).stock, beforeStock);
  });

  test('admin order list and detail expose persisted synthetic order data', async () => {
    const order = await fixture();
    expectStatus(assert, await ctx.request('GET', '/orders', { token: fx.tokens.admin }), 200);
    const detail = await ctx.request('GET', `/orders/${order._id}`, { token: fx.tokens.admin });
    expectStatus(assert, detail, 200);
    assert.equal(detail.body.order._id, String(order._id));
    assert.equal(detail.body.order.items[0].price, 500);
    assert.equal(detail.body.order.payment.method, 'paid');
  });

  test('customer order history and ownership checks use the authenticated account', async () => {
    const mine = await fixture();
    const other = await ctx.createUser({ email: 'other@parisutra.test' });
    const theirs = await fixture(other.user);
    const listed = await ctx.request('GET', '/orders/my', { token: fx.tokens.customer });
    expectStatus(assert, listed, 200);
    assert.ok(listed.body.orders.some((order) => order._id === String(mine._id)));
    assert.ok(!listed.body.orders.some((order) => order._id === String(theirs._id)));
    expectStatus(assert, await ctx.request('GET', `/orders/my/${theirs._id}`, { token: fx.tokens.customer }), 404);
  });

  test('tracking exposes only the allowlisted public view and requires matching email', async () => {
    const order = await fixture();
    const query = `/orders/track?orderNumber=${order.orderNumber}&email=${encodeURIComponent(fx.customer.email)}`;
    const track = await ctx.request('GET', query, { token: fx.tokens.customer });
    expectStatus(assert, track, 200);
    assert.deepEqual(Object.keys(track.body.order).sort(), ['createdAt', 'itemCount', 'items', 'orderNumber', 'status', 'total', 'updatedAt']);
    assert.ok(!JSON.stringify(track.body).includes(fx.customer.email));
    expectStatus(assert, await ctx.request('GET', `/orders/track?orderNumber=${order.orderNumber}&email=wrong@example.test`, { token: fx.tokens.customer }), 404);
  });

  test('customer cancellation restores only the recorded reservation once', async () => {
    await ctx.models.Product.updateOne({ _id: fx.lace._id }, { stock: 10 });
    const order = await fixture(fx.customer, 2, true);
    assert.equal((await ctx.models.Product.findById(fx.lace._id)).stock, 8);
    const cancelled = await ctx.request('PATCH', `/orders/my/${order._id}/cancel`, { token: fx.tokens.customer });
    expectStatus(assert, cancelled, 200);
    assert.equal(cancelled.body.order.status, 'cancelled');
    assert.equal((await ctx.models.Product.findById(fx.lace._id)).stock, 10);
    expectStatus(assert, await ctx.request('PATCH', `/orders/my/${order._id}/cancel`, { token: fx.tokens.customer }), 200);
    assert.equal((await ctx.models.Product.findById(fx.lace._id)).stock, 10);
  });

  test('admin status changes reject invalid transitions and preserve authorization', async () => {
    const order = await fixture();
    expectStatus(assert, await ctx.request('PATCH', `/orders/${order._id}/status`, { token: fx.tokens.customer, body: { status: 'processing' } }), 403);
    expectStatus(assert, await ctx.request('PATCH', `/orders/${order._id}/status`, { token: fx.tokens.admin, body: { status: 'teleported' } }), 400);
    expectStatus(assert, await ctx.request('PATCH', `/orders/${order._id}/status`, { token: fx.tokens.admin, body: { status: 'processing' } }), 200);
    assert.equal((await ctx.models.Order.findById(order._id)).status, 'processing');
  });

  test('legacy COD payment recording is disabled and leaves existing records unchanged', async () => {
    const legacy = await ctx.models.Order.create({
      orderNumber: 'AL999901', user: fx.customer._id, customerName: fx.customer.name, customerEmail: fx.customer.email,
      items: [], subtotal: 100, shipping: 0, total: 100, paymentMethod: 'cod', paymentStatus: 'pending', status: 'delivered',
    });
    const res = await ctx.request('POST', `/orders/${legacy._id}/payment/cod`, { token: fx.tokens.admin, body: { paid: true } });
    expectStatus(assert, res, 403);
    assert.match(res.body.message, /not supported/);
    const stored = await ctx.models.Order.findById(legacy._id).lean();
    assert.equal(stored.paymentStatus, 'pending');
    assert.equal(stored.paidAt, undefined);
    assert.equal(stored.paymentRecordedBy, undefined);
  });
});
