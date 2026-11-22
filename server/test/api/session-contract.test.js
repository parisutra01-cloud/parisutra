// QA-12: the server-side contract the client's session check relies on (GET /api/auth/me), and that the
// session rules don't weaken QA-03: a kept token still has to pass the database role check.
// Real API + isolated throwaway MongoDB.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext, expectStatus } from '../helpers/harness.js';

const ctx = await createTestContext(import.meta.url);
after(() => ctx.close());

describe('/auth/me status contract (QA-12)', { skip: ctx.skipReason }, () => {
  let fx;
  before(async () => { fx = await ctx.seed(); });
  const me = (token) => ctx.request('GET', '/auth/me', { token });

  test('SCON-01 a valid session → 200 with the current role', async () => {
    const res = await me(fx.tokens.admin);
    expectStatus(assert, res, 200);
    assert.equal(res.body.user.role, 'admin');
  });

  test('SCON-02 expired, forged, malformed and missing tokens → 401 (the client ends the session)', async () => {
    const expired = ctx.signToken({ sub: String(fx.admin._id), role: 'admin', exp: Math.floor(Date.now() / 1000) - 60 });
    const forged = ctx.signToken({ sub: String(fx.admin._id), role: 'admin' }, {}, 'not-the-secret');
    for (const token of [expired, forged, 'garbage']) expectStatus(assert, await me(token), 401);
    expectStatus(assert, await ctx.request('GET', '/auth/me'), 401, 'no token');
  });

  test('SCON-03 a deleted account → 404 (the client ends the session)', async () => {
    const extra = await ctx.createUser({ role: 'admin', email: 'scon-deleted@parisutra.test' });
    await ctx.models.User.deleteOne({ _id: extra.user._id });
    expectStatus(assert, await me(extra.token), 404);
  });

  test('SCON-04 a validly signed token with a malformed subject → 400 (the client ends the session)', async () => {
    expectStatus(assert, await me(ctx.signToken({ sub: 'not-an-object-id', role: 'admin' }, { expiresIn: '1h' })), 400);
  });

  test('SCON-05 QA-03 still holds: a demoted admin\'s kept token reports role customer and is refused by admin APIs', async () => {
    const extra = await ctx.createUser({ role: 'admin', email: 'scon-demoted@parisutra.test' });
    await ctx.models.User.updateOne({ _id: extra.user._id }, { role: 'customer' });
    const res = await me(extra.token);
    expectStatus(assert, res, 200);
    assert.equal(res.body.user.role, 'customer');
    expectStatus(assert, await ctx.request('GET', '/orders', { token: extra.token }), 403);
  });

  test('SCON-06 QA-03 still holds: a deleted admin\'s token is refused by admin APIs (401)', async () => {
    const extra = await ctx.createUser({ role: 'admin', email: 'scon-deleted-2@parisutra.test' });
    await ctx.models.User.deleteOne({ _id: extra.user._id });
    expectStatus(assert, await ctx.request('GET', '/orders', { token: extra.token }), 401);
  });
});
