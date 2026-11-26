// QA-04: recording cash received for delivered cash-on-delivery orders (POST /api/orders/:id/payment/cod).
// Real API + isolated throwaway MongoDB. Orders are created through the real COD checkout. Non-COD cases
// (razorpay, legacy "paid", missing method) are stored fixtures inserted directly: NO Razorpay code runs.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext, expectStatus } from '../helpers/harness.js';

const ctx = await createTestContext(import.meta.url);
after(() => ctx.close());

describe('COD payment recording (owner-excluded feature)', { skip: ctx.skipReason || 'Online-only payment policy excludes COD recording tests.' }, () => {
  let fx; let admin2;
  before(async () => {
    fx = await ctx.seed();
    await ctx.models.Product.updateOne({ _id: fx.lace._id }, { stock: 1000 });
    admin2 = await ctx.createUser({ role: 'admin', email: 'qa04-admin2@parisutra.test' });
  });

  const A = () => fx.tokens.admin;
  const record = (id, token = A(), body) => ctx.request('POST', `/orders/${id}/payment/cod`, { token, body });
  const raw = (id) => ctx.models.Order.findById(id).select('+paymentRecordedBy').lean();
  const stats = async () => (await ctx.request('GET', '/orders/stats', { token: A() })).body.revenue;
  const auditLines = (id) => ctx.apiStdout().split('\n').filter((l) => l.includes('order.cod_payment_recorded') && l.includes(String(id))).length;

  /** A real COD order, moved through the real status endpoint to `to`. */
  async function codOrder(to = 'delivered') {
    const placed = await ctx.placeOrder(fx.tokens.customer, [{ productId: String(fx.lace._id), quantity: 1 }]);
    expectStatus(assert, placed, 201, 'fixture order');
    const id = placed.body.order._id;
    const path = { pending: [], processing: ['processing'], shipped: ['processing', 'shipped'], delivered: ['processing', 'shipped', 'delivered'], cancelled: ['cancelled'] }[to];
    for (const s of path) expectStatus(assert, await ctx.request('PATCH', `/orders/${id}/status`, { token: A(), body: { status: s } }), 200, `to ${s}`);
    return id;
  }
  /** A stored order document inserted directly (no checkout or payment code involved). */
  async function storedOrder(fields) {
    const doc = { orderNumber: `QA04-${Math.random().toString(36).slice(2, 10)}`, status: 'delivered', total: 700, subtotal: 700, shipping: 0, items: [], createdAt: new Date(), updatedAt: new Date(), ...fields };
    const { insertedId } = await ctx.mongoose.connection.db.collection('orders').insertOne(doc);
    return insertedId;
  }

  test('P-01 a delivered COD order is recorded as paid, with the admin and the time', async () => {
    const id = await codOrder();
    const t0 = Date.now();
    const res = await record(id);
    const t1 = Date.now();
    expectStatus(assert, res, 200);
    assert.equal(res.body.changed, true);
    assert.equal(res.body.order.payment.status, 'paid');
    assert.equal(res.body.order.payment.method, 'cod');
    assert.equal(res.body.order.status, 'delivered', 'order status unchanged');
    const rec = res.body.order.paymentRecord;
    assert.equal(String(rec.recordedBy._id), String(fx.admin._id));
    assert.equal(rec.recordedBy.name, 'Test Admin');
    const paidAt = new Date(rec.paidAt).getTime();
    assert.ok(paidAt >= t0 - 1000 && paidAt <= t1 + 1000, 'paidAt is the time of recording');
    const doc = await raw(id);
    assert.equal(doc.paymentStatus, 'paid');
    assert.equal(String(doc.paymentRecordedBy), String(fx.admin._id));
    assert.equal(new Date(doc.paidAt).getTime(), paidAt);
    assert.equal(auditLines(id), 1, 'one audit line');
    const detail = await ctx.request('GET', `/orders/${id}`, { token: A() });
    assert.deepEqual(detail.body.order.paymentRecord, rec, 'the admin detail shows the same record after reload');
  });

  test('P-02 dashboard revenue moves from unpaid to paid automatically', async () => {
    const id = await codOrder();
    const total = (await raw(id)).total;
    const before = await stats();
    expectStatus(assert, await record(id), 200);
    const after = await stats();
    assert.equal(after.paid, Math.round((before.paid + total) * 100) / 100);
    assert.equal(after.unpaid, Math.round((before.unpaid - total) * 100) / 100);
    assert.equal(after.paidOrders, before.paidOrders + 1);
    assert.equal(after.unpaidOrders, before.unpaidOrders - 1);
  });

  for (const [status, code] of [['pending', 'NOT_DELIVERED'], ['processing', 'NOT_DELIVERED'], ['shipped', 'NOT_DELIVERED'], ['cancelled', 'ORDER_CANCELLED']]) {
    test(`P-03 a ${status} COD order is refused (409 ${code}) and unchanged`, async () => {
      const id = await codOrder(status);
      const before = await raw(id);
      const res = await record(id);
      expectStatus(assert, res, 409);
      assert.equal(res.body.code, code);
      assert.ok(res.body.message.length > 10, 'clear reason');
      assert.deepEqual(await raw(id), before);
    });
  }

  for (const [label, fields] of [
    ['razorpay, pending (stored fixture)', { paymentMethod: 'razorpay', paymentStatus: 'pending' }],
    ['razorpay, paid (stored fixture)', { paymentMethod: 'razorpay', paymentStatus: 'paid' }],
    ['legacy "paid" / Prepaid method (stored fixture)', { paymentMethod: 'paid', paymentStatus: 'pending' }],
    ['no paymentMethod at all (stored fixture)', { paymentStatus: 'pending' }],
  ]) {
    test(`P-04 non-COD order refused: ${label}`, async () => {
      const id = await storedOrder(fields);
      const before = await raw(id);
      const res = await record(id);
      expectStatus(assert, res, 409);
      assert.equal(res.body.code, 'NOT_COD');
      assert.deepEqual(await raw(id), before, 'nothing written');
    });
  }

  test('P-05 a COD order whose payment is "failed" is refused (409 PAYMENT_NOT_PENDING)', async () => {
    const id = await storedOrder({ paymentMethod: 'cod', paymentStatus: 'failed' });
    const res = await record(id);
    expectStatus(assert, res, 409);
    assert.equal(res.body.code, 'PAYMENT_NOT_PENDING');
    assert.equal((await raw(id)).paymentStatus, 'failed');
  });

  test('P-06 repeating the request (even by another admin) changes nothing and keeps the original record', async () => {
    const id = await codOrder();
    expectStatus(assert, await record(id), 200);
    const first = await raw(id);
    await new Promise((r) => setTimeout(r, 20));
    for (const token of [A(), admin2.token]) {
      const again = await record(id, token);
      expectStatus(assert, again, 200);
      assert.equal(again.body.changed, false);
      assert.equal(String(again.body.order.paymentRecord.recordedBy._id), String(fx.admin._id));
    }
    const after = await raw(id);
    assert.equal(new Date(after.paidAt).getTime(), new Date(first.paidAt).getTime(), 'paidAt unchanged');
    assert.equal(String(after.paymentRecordedBy), String(fx.admin._id), 'recorder unchanged');
    assert.equal(auditLines(id), 1, 'still one audit line');
  });

  test('P-07 ten simultaneous requests (two admins) produce exactly one transition', async () => {
    const id = await codOrder();
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => record(id, i % 2 ? admin2.token : A())));
    for (const r of results) expectStatus(assert, r, 200);
    const changed = results.filter((r) => r.body.changed === true);
    assert.equal(changed.length, 1, 'exactly one changed=true');
    assert.equal(results.filter((r) => r.body.changed === false).length, 9);
    const doc = await raw(id);
    assert.equal(String(doc.paymentRecordedBy), String(changed[0].body.order.paymentRecord.recordedBy._id), 'the stored recorder is the single winner');
    assert.equal(auditLines(id), 1, 'one audit line');
  });

  test('P-08 authorisation: anonymous 401, customer 403, demoted admin 403, deleted admin 401; nothing changes', async () => {
    const id = await codOrder();
    const before = await raw(id);
    const demoted = await ctx.createUser({ role: 'admin', email: 'qa04-demoted@parisutra.test' });
    await ctx.models.User.updateOne({ _id: demoted.user._id }, { role: 'customer' });
    const deleted = await ctx.createUser({ role: 'admin', email: 'qa04-deleted@parisutra.test' });
    await ctx.models.User.deleteOne({ _id: deleted.user._id });
    expectStatus(assert, await ctx.request('POST', `/orders/${id}/payment/cod`), 401, 'anonymous');
    expectStatus(assert, await record(id, fx.tokens.customer), 403, 'customer (their own order)');
    expectStatus(assert, await record(id, demoted.token), 403, 'demoted admin');
    expectStatus(assert, await record(id, deleted.token), 401, 'deleted admin');
    assert.deepEqual(await raw(id), before);
  });

  test('P-09 payment fields in the request body are ignored', async () => {
    const id = await codOrder();
    const total = (await raw(id)).total;
    const res = await record(id, A(), {
      paymentStatus: 'failed', paymentMethod: 'razorpay', amount: 1, total: 1, status: 'cancelled',
      paidAt: '2000-01-01T00:00:00.000Z', paymentRecordedBy: String(fx.customer._id),
    });
    expectStatus(assert, res, 200);
    const doc = await raw(id);
    assert.deepEqual(
      { paymentStatus: doc.paymentStatus, paymentMethod: doc.paymentMethod, status: doc.status, total: doc.total, recorder: String(doc.paymentRecordedBy) },
      { paymentStatus: 'paid', paymentMethod: 'cod', status: 'delivered', total, recorder: String(fx.admin._id) },
    );
    assert.ok(new Date(doc.paidAt).getFullYear() > 2020, 'paidAt is the server time');
  });

  test('P-10 malformed id → 400, unknown id → 404', async () => {
    const bad = await record('not-an-id');
    expectStatus(assert, bad, 400);
    const unknown = await record(String(new ctx.mongoose.Types.ObjectId()));
    expectStatus(assert, unknown, 404);
    assert.equal(unknown.body.code, 'NOT_FOUND');
  });

  test('P-11 the status endpoint still ignores payment fields', async () => {
    const id = await codOrder('shipped');
    const res = await ctx.request('PATCH', `/orders/${id}/status`, { token: A(), body: { status: 'delivered', paymentStatus: 'paid', paidAt: '2000-01-01', paymentRecordedBy: String(fx.admin._id) } });
    expectStatus(assert, res, 200);
    const doc = await raw(id);
    assert.deepEqual({ status: doc.status, paymentStatus: doc.paymentStatus, paidAt: doc.paidAt, by: doc.paymentRecordedBy }, { status: 'delivered', paymentStatus: 'pending', paidAt: undefined, by: undefined });
  });

  test('P-12 customer responses never expose the recording admin', async () => {
    const id = await codOrder();
    expectStatus(assert, await record(id), 200);
    const adminId = String(fx.admin._id);
    const { orderNumber } = await raw(id);
    const responses = {
      '/orders/my': await ctx.request('GET', '/orders/my', { token: fx.tokens.customer }),
      '/orders/my/:id': await ctx.request('GET', `/orders/my/${id}`, { token: fx.tokens.customer }),
      '/orders/track': await ctx.request('GET', `/orders/track?orderNumber=${orderNumber}&email=customer@parisutra.test`),
    };
    for (const [where, res] of Object.entries(responses)) {
      expectStatus(assert, res, 200, where);
      const json = JSON.stringify(res.body);
      assert.ok(!json.includes('paymentRecordedBy'), `${where}: no paymentRecordedBy`);
      assert.ok(!json.includes('paymentRecord'), `${where}: no payment record`);
      assert.ok(!json.includes(adminId), `${where}: no admin id`);
      assert.ok(!json.includes('Test Admin') && !json.includes(fx.admin.email), `${where}: no admin name or email`);
    }
    const mine = responses['/orders/my'].body.orders.find((o) => String(o._id) === String(id));
    assert.equal(mine.paymentStatus, 'paid', 'the customer still sees that the order is paid');
    assert.ok(!JSON.stringify(responses['/orders/track'].body).includes('paidAt'), 'tracking has no payment data');
  });

  test('P-13 admin list rows are unchanged (no payment record in summaries)', async () => {
    const list = await ctx.request('GET', '/orders?limit=5', { token: A() });
    expectStatus(assert, list, 200);
    assert.ok(!JSON.stringify(list.body).includes('paymentRecord'));
  });
});
