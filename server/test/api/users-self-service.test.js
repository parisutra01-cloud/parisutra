import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext, expectStatus } from '../helpers/harness.js';

const ctx = await createTestContext(import.meta.url);
after(() => ctx.close());

describe('Customer profile, addresses and wishlist isolation', { skip: ctx.skipReason }, () => {
  let fx;
  let second;
  before(async () => {
    fx = await ctx.seed();
    second = await ctx.createUser({ role: 'customer', email: 'second-customer@parisutra.test' });
  });

  test('profile updates use an allowlist and never expose protected account fields', async () => {
    expectStatus(assert, await ctx.request('GET', '/users/profile'), 401);
    const changed = await ctx.request('PATCH', '/users/profile', {
      token: fx.tokens.customer,
      body: { name: 'Updated Customer', phone: '9876543210', role: 'admin', password: 'attacker', firebaseUid: 'forged' },
    });
    expectStatus(assert, changed, 200);
    assert.equal(changed.body.user.name, 'Updated Customer');
    assert.equal(changed.body.user.role, 'customer');
    assert.equal('password' in changed.body.user, false);
    assert.equal('firebaseUid' in changed.body.user, false);
    const stored = await ctx.models.User.findById(fx.customer._id).select('+password').lean();
    assert.equal(stored.role, 'customer');
    assert.notEqual(stored.password, 'attacker');
    assert.notEqual(stored.firebaseUid, 'forged');
  });

  test('address CRUD is account-scoped and changing defaults keeps one default per account', async () => {
    const address = (label) => ({ label, fullName: 'Test Customer', phone: '9876543210', line1: '1 Test Road', city: 'Ahmedabad', state: 'Gujarat', pincode: '380001' });
    const first = await ctx.request('POST', '/users/addresses', { token: fx.tokens.customer, body: address('Home') });
    expectStatus(assert, first, 201);
    assert.equal(first.body.addresses.length, 1);
    assert.equal(first.body.addresses[0].isDefault, true);
    const firstId = String(first.body.addresses[0]._id);

    const secondAddress = await ctx.request('POST', '/users/addresses', { token: fx.tokens.customer, body: { ...address('Work'), isDefault: true } });
    expectStatus(assert, secondAddress, 201);
    assert.deepEqual(secondAddress.body.addresses.map((item) => item.isDefault), [false, true]);
    const secondId = String(secondAddress.body.addresses[1]._id);

    expectStatus(assert, await ctx.request('GET', '/users/profile', { token: second.token }), 200);
    const otherProfile = await ctx.request('GET', '/users/profile', { token: second.token });
    assert.deepEqual(otherProfile.body.user.addresses, []);
    expectStatus(assert, await ctx.request('PUT', `/users/addresses/${firstId}`, { token: second.token, body: address('Taken over') }), 404);
    expectStatus(assert, await ctx.request('DELETE', `/users/addresses/${firstId}`, { token: second.token }), 404);

    const changed = await ctx.request('PUT', `/users/addresses/${firstId}`, { token: fx.tokens.customer, body: { ...address('Home'), city: 'Surat', isDefault: true } });
    expectStatus(assert, changed, 200);
    assert.deepEqual(changed.body.addresses.map((item) => item.isDefault), [true, false]);
    const removed = await ctx.request('DELETE', `/users/addresses/${firstId}`, { token: fx.tokens.customer });
    expectStatus(assert, removed, 200);
    assert.equal(removed.body.addresses.length, 1);
    assert.equal(removed.body.addresses[0]._id, secondId);
    assert.equal(removed.body.addresses[0].isDefault, true);
  });

  test('wishlist is private, deduplicated, and sync accepts only active products', async () => {
    expectStatus(assert, await ctx.request('GET', '/users/wishlist'), 401);
    const laceId = String(fx.lace._id);
    const trimId = String(fx.trim._id);
    for (let i = 0; i < 2; i++) expectStatus(assert, await ctx.request('POST', `/users/wishlist/${laceId}`, { token: fx.tokens.customer }), 200);
    const own = await ctx.request('GET', '/users/wishlist', { token: fx.tokens.customer });
    expectStatus(assert, own, 200);
    assert.deepEqual(own.body.products.map((product) => String(product._id)), [laceId]);
    const other = await ctx.request('GET', '/users/wishlist', { token: second.token });
    expectStatus(assert, other, 200);
    assert.deepEqual(other.body.products, []);

    const sync = await ctx.request('PUT', '/users/wishlist/sync', { token: fx.tokens.customer, body: { productIds: [trimId, trimId] } });
    expectStatus(assert, sync, 200);
    assert.deepEqual(new Set(sync.body.wishlistIds), new Set([laceId, trimId]));
    const malformed = await ctx.request('PUT', '/users/wishlist/sync', { token: fx.tokens.customer, body: { productIds: ['not-an-id'] } });
    expectStatus(assert, malformed, 400);
    const afterMalformed = await ctx.request('GET', '/users/wishlist', { token: fx.tokens.customer });
    assert.deepEqual(new Set(afterMalformed.body.products.map((product) => String(product._id))), new Set([laceId, trimId]));
    const removed = await ctx.request('DELETE', `/users/wishlist/${laceId}`, { token: fx.tokens.customer });
    expectStatus(assert, removed, 200);
    assert.deepEqual(removed.body.wishlistIds, [trimId]);
  });
});
