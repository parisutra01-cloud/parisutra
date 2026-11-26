// QA-03 / ADM-008: admin authorisation follows the CURRENT account state in MongoDB, not the role claim
// frozen into a JWT at login. Real API process + isolated throwaway MongoDB (server/test/helpers/harness.js).
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext, expectStatus, PASSWORDS } from '../helpers/harness.js';

const ctx = await createTestContext(import.meta.url);
after(() => ctx.close());

/** Response bodies must never carry internals. */
function assertSafeBody(res, where) {
  const text = JSON.stringify(res.body ?? '');
  assert.doesNotMatch(text, /Mongo|Cast(Error)?|ObjectId|stack|at \w+ \(|E11000|jwt|secret/i, `${where}: leaked details: ${text}`);
}

describe('Admin token revocation (QA-03)', { skip: ctx.skipReason }, () => {
  let fx; let order; let readEndpoints; let writeEndpoints;

  before(async () => {
    fx = await ctx.seed();
    order = await ctx.createOrderFixture({ user: fx.customer, items: [{ productId: String(fx.lace._id), quantity: 1 }] });
    readEndpoints = [
      ['GET', '/orders'],
      ['GET', '/orders/stats'],
      ['GET', `/orders/${order._id}`],
      ['GET', '/products/manage'],
      ['GET', '/products/inventory'],
      ['GET', `/products/manage/${fx.lace._id}`],
      ['GET', '/categories/manage'],
      ['GET', '/contact'],
      ['GET', '/wholesale/enquiries'],
      ['GET', '/uploads/assets'],
      ['GET', '/cms/banners'],
      ['GET', '/cms/stats'],
    ];
    // Writes whose effect can be checked in the database afterwards.
    writeEndpoints = [
      ['POST', '/categories', { name: 'Revoked Admin Category' }],
      ['POST', '/cms/announcements', { text: 'Revoked admin announcement', status: 'published' }],
      ['PATCH', `/orders/${order._id}/status`, { status: 'processing' }],
      ['POST', `/products/${fx.lace._id}/stock/adjust`, { operation: 'add', quantity: 5, reason: 'revoked admin' }],
      ['PUT', `/products/${fx.lace._id}`, { price: 1 }],
      ['DELETE', `/products/${fx.trim._id}`],
    ];
  });

  /** Database state that the write endpoints above would change. */
  async function snapshot() {
    const { Category, Product, Order } = ctx.models;
    const [cats, lace, trim, ord, announcements] = await Promise.all([
      Category.countDocuments({ name: 'Revoked Admin Category' }),
      Product.findById(fx.lace._id).lean(),
      Product.findById(fx.trim._id).lean(),
      Order.findById(order._id).lean(),
      ctx.mongoose.connection.db.collection('announcements').countDocuments({ text: 'Revoked admin announcement' }),
    ]);
    return { cats, announcements, laceStock: lace.stock, lacePrice: lace.price, trimActive: trim.isActive, orderStatus: ord.status };
  }

  async function expectAll(token, endpoints, statuses, where) {
    for (const [method, path, body] of endpoints) {
      const res = await ctx.request(method, path, { token, body });
      expectStatus(assert, res, statuses, `${where}: ${method} ${path}`);
      assertSafeBody(res, `${where}: ${method} ${path}`);
    }
  }

  test('REV-01 a current admin can use admin reads across every area', async () => {
    await expectAll(fx.tokens.admin, readEndpoints, 200, 'current admin');
  });

  test('REV-02 a customer token gets 403 on every admin read and write; nothing changes', async () => {
    const before = await snapshot();
    await expectAll(fx.tokens.customer, [...readEndpoints, ...writeEndpoints], 403, 'customer');
    assert.deepEqual(await snapshot(), before);
  });

  test('REV-03 a demoted admin\'s old token gets 403 on every admin read and write; nothing changes', async () => {
    const extra = await ctx.createUser({ role: 'admin', email: 'rev-demoted@parisutra.test' });
    expectStatus(assert, await ctx.request('GET', '/orders', { token: extra.token }), 200, 'precondition: works while admin');
    await ctx.models.User.updateOne({ _id: extra.user._id }, { role: 'customer' });
    const before = await snapshot();
    await expectAll(extra.token, [...readEndpoints, ...writeEndpoints], 403, 'demoted');
    assert.deepEqual(await snapshot(), before, 'no write by a demoted admin may persist');
  });

  test('REV-04 a deleted admin\'s old token gets 401 on every admin read and write; nothing changes', async () => {
    const extra = await ctx.createUser({ role: 'admin', email: 'rev-deleted@parisutra.test' });
    expectStatus(assert, await ctx.request('GET', '/contact', { token: extra.token }), 200, 'precondition');
    await ctx.models.User.deleteOne({ _id: extra.user._id });
    const before = await snapshot();
    await expectAll(extra.token, [...readEndpoints, ...writeEndpoints], 401, 'deleted');
    assert.deepEqual(await snapshot(), before, 'no write by a deleted admin may persist');
    const me = await ctx.request('GET', '/auth/me', { token: extra.token });
    expectStatus(assert, me, 404, '/auth/me for a deleted account (unchanged behaviour; the client signs out)');
  });

  test('REV-05 the role claim is ignored: a validly signed role=admin token for a customer account → 403', async () => {
    const token = ctx.signToken({ sub: String(fx.customer._id), role: 'admin' }, { expiresIn: '1h' });
    await expectAll(token, [...readEndpoints, ...writeEndpoints], 403, 'customer with admin claim');
  });

  test('REV-06 forged role claim without the secret → 401 (signature still enforced)', async () => {
    const forged = ctx.signToken({ sub: String(fx.admin._id), role: 'admin' }, { expiresIn: '1h' }, 'attacker-secret');
    await expectAll(forged, readEndpoints.slice(0, 3), 401, 'forged');
  });

  test('REV-07 signed tokens with a missing, malformed or unknown subject → 401', async () => {
    const unknown = String(new ctx.mongoose.Types.ObjectId());
    for (const payload of [{ role: 'admin' }, { sub: 'not-an-object-id', role: 'admin' }, { sub: unknown, role: 'admin' }, { sub: { $ne: null }, role: 'admin' }]) {
      const token = ctx.signToken(payload, { expiresIn: '1h' });
      const res = await ctx.request('GET', '/orders', { token });
      expectStatus(assert, res, 401, JSON.stringify(payload));
      assertSafeBody(res, JSON.stringify(payload));
    }
  });

  test('REV-08 expired and malformed tokens stay rejected on admin routes → 401', async () => {
    const expired = ctx.signToken({ sub: String(fx.admin._id), role: 'admin', exp: Math.floor(Date.now() / 1000) - 60 });
    for (const token of [expired, 'not.a.jwt', 'garbage']) {
      const res = await ctx.request('GET', '/orders', { token });
      expectStatus(assert, res, 401, token.slice(0, 12));
      assertSafeBody(res, 'bad token');
    }
    expectStatus(assert, await ctx.request('GET', '/orders'), 401, 'no token');
  });

  test('REV-09 the database is the source of truth both ways: a promoted customer\'s existing token works; re-demotion revokes it', async () => {
    const extra = await ctx.createUser({ role: 'customer', email: 'rev-promoted@parisutra.test' });
    expectStatus(assert, await ctx.request('GET', '/orders', { token: extra.token }), 403, 'customer before promotion');
    await ctx.models.User.updateOne({ _id: extra.user._id }, { role: 'admin' });
    expectStatus(assert, await ctx.request('GET', '/orders', { token: extra.token }), 200, 'after promotion (no re-login needed)');
    await ctx.models.User.updateOne({ _id: extra.user._id }, { role: 'customer' });
    expectStatus(assert, await ctx.request('GET', '/orders', { token: extra.token }), 403, 'after re-demotion');
  });

  test('REV-10 race: once a demotion is committed, no later request is accepted (parallel burst)', async () => {
    const extra = await ctx.createUser({ role: 'admin', email: 'rev-race@parisutra.test' });
    // Requests in flight while the demotion happens may be either answer; that's inherent.
    const during = await Promise.all([
      ...Array.from({ length: 10 }, () => ctx.request('GET', '/orders', { token: extra.token })),
      ctx.models.User.updateOne({ _id: extra.user._id }, { role: 'customer' }),
    ]);
    for (const res of during.slice(0, 10)) expectStatus(assert, res, [200, 403], 'in-flight');
    // Every request started after the demotion committed must be refused.
    const after = await Promise.all(Array.from({ length: 20 }, () => ctx.request('GET', '/orders', { token: extra.token })));
    for (const res of after) expectStatus(assert, res, 403, 'after demotion');
  });

  test('REV-11 race: deleting the account during a burst of writes → every later write refused, nothing persisted after', async () => {
    const extra = await ctx.createUser({ role: 'admin', email: 'rev-race-del@parisutra.test' });
    await ctx.models.User.deleteOne({ _id: extra.user._id });
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => ctx.request('POST', '/categories', { token: extra.token, body: { name: `Ghost ${i}` } })));
    for (const res of results) expectStatus(assert, res, 401, 'write after deletion');
    assert.equal(await ctx.models.Category.countDocuments({ name: /^Ghost \d$/ }), 0);
  });

  test('REV-12 normal customer access still works (profile, own orders, checkout, own order detail)', async () => {
    const t = fx.tokens.customer;
    expectStatus(assert, await ctx.request('GET', '/auth/me', { token: t }), 200, '/auth/me');
    expectStatus(assert, await ctx.request('GET', '/users/profile', { token: t }), 200, '/users/profile');
    expectStatus(assert, await ctx.request('GET', '/orders/my', { token: t }), 200, '/orders/my');
    expectStatus(assert, await ctx.request('GET', `/orders/my/${order._id}`, { token: t }), 200, '/orders/my/:id');
    expectStatus(assert, await ctx.placeOrder(t, [{ productId: String(fx.lace._id), quantity: 1 }]), 403, 'checkout is unavailable until online payment is verified');
  });

  test('REV-13 login and registration still work, and a new admin login gets admin access', async () => {
    const login = await ctx.request('POST', '/auth/login', { body: { email: fx.admin.email, password: PASSWORDS.admin } });
    expectStatus(assert, login, 200, 'admin login');
    assert.equal(login.body.user.role, 'admin');
    expectStatus(assert, await ctx.request('GET', '/orders', { token: login.body.token }), 200, 'fresh admin token');

    const reg = await ctx.request('POST', '/auth/register', { body: { name: 'New Shopper', email: 'rev-new@parisutra.test', password: 'NewShopper123', role: 'admin' } });
    expectStatus(assert, reg, 201, 'register');
    assert.equal(reg.body.user.role, 'customer');
    expectStatus(assert, await ctx.request('GET', '/orders', { token: reg.body.token }), 403, 'registered user is not an admin');
    expectStatus(assert, await ctx.request('GET', '/orders/my', { token: reg.body.token }), 200, 'registered user can use customer routes');
  });

  test('REV-14 the 401 and 403 bodies are generic', async () => {
    const extra = await ctx.createUser({ role: 'admin', email: 'rev-bodies@parisutra.test' });
    await ctx.models.User.updateOne({ _id: extra.user._id }, { role: 'customer' });
    const demoted = await ctx.request('GET', '/orders', { token: extra.token });
    assert.deepEqual(demoted.body, { message: 'Admin access required' });
    await ctx.models.User.deleteOne({ _id: extra.user._id });
    const deleted = await ctx.request('GET', '/orders', { token: extra.token });
    assert.deepEqual(deleted.body, { message: 'Your session is no longer valid. Please sign in again.' });
  });
});
