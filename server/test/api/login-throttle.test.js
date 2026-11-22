// QA-14 / ADM-009: login throttling against a real API process and an isolated throwaway MongoDB.
// Limits (services/loginThrottle.js): per account+IP 5, per IP 30, per account 20, in 15-minute windows.
import { describe, test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext, expectStatus, PASSWORDS } from '../helpers/harness.js';

const ctx = await createTestContext(import.meta.url);
after(() => ctx.close());

const LIMITS = { acctip: 5, ip: 30, acct: 20 };
const WRONG = 'Wrong-Password-1';

const login = (c, email, password, headers) => c.request('POST', '/auth/login', { body: { email, password }, headers });
const throttleDocs = (c) => c.mongoose.connection.db.collection('loginthrottles');

function assert429(res, where) {
  expectStatus(assert, res, 429, where);
  assert.deepEqual(res.body, { message: 'Too many sign-in attempts. Please wait a few minutes and try again.' }, `${where}: generic body`);
  const retry = Number(res.headers.get('retry-after'));
  assert.ok(Number.isInteger(retry) && retry >= 1 && retry <= 900, `${where}: Retry-After ${res.headers.get('retry-after')}`);
  assert.equal(res.body.token, undefined);
}

describe('Login throttling (QA-14)', { skip: ctx.skipReason }, () => {
  let fx;
  before(async () => { fx = await ctx.seed(); });
  beforeEach(async () => { await throttleDocs(ctx).deleteMany({}); });

  test('THR-API-01 normal login succeeds, and repeated successful logins are never throttled', async () => {
    for (let i = 0; i < LIMITS.ip + 5; i += 1) {
      const res = await login(ctx, fx.admin.email, PASSWORDS.admin);
      expectStatus(assert, res, 200, `success #${i + 1}`);
      assert.ok(res.body.token);
    }
  });

  test('THR-API-02 wrong passwords get 401 up to the limit, then 429 with Retry-After', async () => {
    for (let i = 0; i < LIMITS.acctip; i += 1) {
      const res = await login(ctx, fx.customer.email, `${WRONG}${i}`);
      expectStatus(assert, res, 401, `failure #${i + 1}`);
      assert.deepEqual(res.body, { message: 'Invalid email or password' });
    }
    assert429(await login(ctx, fx.customer.email, WRONG), 'first attempt over the limit');
  });

  test('THR-API-03 the correct password cannot bypass an active block', async () => {
    for (let i = 0; i < LIMITS.acctip; i += 1) await login(ctx, fx.customer.email, WRONG);
    assert429(await login(ctx, fx.customer.email, PASSWORDS.customer), 'correct password while blocked');
  });

  test('THR-API-04 email case and whitespace variants share one account bucket', async () => {
    const e = fx.customer.email; // customer@parisutra.test
    const variants = [e, e.toUpperCase(), ` ${e}`, `${e}  `, `\t${e.replace('customer', 'CUSTOMER')}\n`];
    for (const v of variants) expectStatus(assert, await login(ctx, v, WRONG), 401, JSON.stringify(v));
    for (const v of ['Customer@Parisutra.Test', `  ${e.toUpperCase()}  `]) assert429(await login(ctx, v, WRONG), JSON.stringify(v));
  });

  test('THR-API-05 surrounding whitespace / case in a correct login now signs in (same normalisation as the model)', async () => {
    const res = await login(ctx, `  ${fx.admin.email.toUpperCase()} `, PASSWORDS.admin);
    expectStatus(assert, res, 200, 'normalised email');
    assert.equal(res.body.user.email, fx.admin.email);
  });

  test('THR-API-06 different accounts are independent: blocking one does not block another', async () => {
    for (let i = 0; i <= LIMITS.acctip; i += 1) await login(ctx, fx.customer.email, WRONG);
    assert429(await login(ctx, fx.customer.email, WRONG), 'customer blocked');
    expectStatus(assert, await login(ctx, fx.admin.email, PASSWORDS.admin), 200, 'admin from the same IP unaffected');
    expectStatus(assert, await login(ctx, fx.admin.email, WRONG), 401, 'admin failures counted separately');
  });

  test('THR-API-07 unknown emails behave exactly like wrong passwords (no account disclosure)', async () => {
    const known = []; const unknown = [];
    for (let i = 0; i <= LIMITS.acctip; i += 1) {
      known.push(await login(ctx, fx.customer.email, WRONG));
      unknown.push(await login(ctx, 'nobody-here@parisutra.test', WRONG));
    }
    for (let i = 0; i <= LIMITS.acctip; i += 1) {
      assert.equal(known[i].status, unknown[i].status, `attempt ${i + 1} status`);
      assert.deepEqual(known[i].body, unknown[i].body, `attempt ${i + 1} body`);
      assert.equal(known[i].headers.has('retry-after'), unknown[i].headers.has('retry-after'));
    }
    assert.equal(unknown.at(-1).status, 429);
  });

  test('THR-API-08 reset policy: a successful login clears the account counter (but not other accounts\')', async () => {
    for (let i = 0; i < LIMITS.acctip - 1; i += 1) expectStatus(assert, await login(ctx, fx.admin.email, WRONG), 401);
    expectStatus(assert, await login(ctx, fx.admin.email, PASSWORDS.admin), 200, 'success just under the limit');
    for (let i = 0; i < LIMITS.acctip; i += 1) expectStatus(assert, await login(ctx, fx.admin.email, WRONG), 401, `fresh window #${i + 1}`);
    assert429(await login(ctx, fx.admin.email, WRONG), 'limit applies again after the reset');
  });

  test('THR-API-09 per-IP limit stops password spraying across many accounts; X-Forwarded-For is ignored off Vercel', async () => {
    for (let i = 0; i < LIMITS.ip; i += 1) {
      expectStatus(assert, await login(ctx, `spray-${i}@parisutra.test`, WRONG, { 'X-Forwarded-For': `198.51.100.${i}` }), 401, `spray #${i + 1}`);
    }
    assert429(await login(ctx, 'spray-new@parisutra.test', WRONG, { 'X-Forwarded-For': '203.0.113.200' }), 'new account, spoofed header');
    assert429(await login(ctx, fx.admin.email, PASSWORDS.admin, { 'X-Forwarded-For': '203.0.113.201' }), 'correct password from the blocked IP');
    const keys = (await throttleDocs(ctx).find().toArray()).map((d) => d._id);
    assert.ok(!keys.some((k) => k.includes('198.51.100') || k.includes('203.0.113')), 'spoofed header never used as a bucket');
    assert.ok(!keys.some((k) => /@|parisutra/.test(k)), 'emails are stored only as hashes');
  });

  test('THR-API-10 blocks are temporary: once the window has passed, attempts are counted afresh', async () => {
    for (let i = 0; i <= LIMITS.acctip; i += 1) await login(ctx, fx.customer.email, WRONG);
    assert429(await login(ctx, fx.customer.email, WRONG), 'blocked');
    // Move every window 16 minutes into the past (instead of waiting 15 minutes).
    const past = new Date(Date.now() - 16 * 60 * 1000);
    await throttleDocs(ctx).updateMany({}, { $set: { windowStart: past } });
    expectStatus(assert, await login(ctx, fx.customer.email, PASSWORDS.customer), 200, 'correct password after the window');
  });

  test('THR-API-11 one source hammering an account cannot raise the account-wide counter past its own limit', async () => {
    for (let i = 0; i < 50; i += 1) await login(ctx, fx.customer.email, WRONG);
    const docs = await throttleDocs(ctx).find().toArray();
    const acct = docs.find((d) => d._id.startsWith('acct:'));
    const ip = docs.find((d) => d._id.startsWith('ip:'));
    assert.equal(acct.count, LIMITS.acctip, 'only the first 5 attempts reached the account-wide bucket');
    assert.equal(ip.count, LIMITS.acctip, 'and the IP bucket');
  });

  test('THR-API-12 race: 40 parallel wrong-password requests → exactly 5 reach the password check', async () => {
    const results = await Promise.all(Array.from({ length: 40 }, (_, i) => login(ctx, fx.customer.email, `${WRONG}${i}`)));
    const counts = results.reduce((m, r) => ({ ...m, [r.status]: (m[r.status] || 0) + 1 }), {});
    assert.deepEqual(counts, { 401: LIMITS.acctip, 429: 40 - LIMITS.acctip }, JSON.stringify(counts));
  });

  test('THR-API-13 race: parallel attempts on a fresh bucket (concurrent first insert) are all counted', async () => {
    const results = await Promise.all(Array.from({ length: 12 }, () => login(ctx, 'fresh-race@parisutra.test', WRONG)));
    assert.equal(results.filter((r) => r.status === 401).length, LIMITS.acctip);
    const acct = (await throttleDocs(ctx).find().toArray()).find((d) => d._id.startsWith('acctip:'));
    assert.equal(acct.count, 12, 'every attempt counted exactly once');
  });

  test('THR-API-14 registration, Google sign-in and other routes are not throttled, even from a blocked IP', async () => {
    for (let i = 0; i <= LIMITS.ip; i += 1) await login(ctx, `block-ip-${i}@parisutra.test`, WRONG);
    assert429(await login(ctx, 'another@parisutra.test', WRONG), 'IP is blocked for login');
    expectStatus(assert, await ctx.request('POST', '/auth/register', { body: { name: 'New', email: 'thr-new@parisutra.test', password: 'NewPass1234' } }), 201, 'register');
    expectStatus(assert, await ctx.request('POST', '/auth/google', { body: { idToken: 'x' } }), 503, 'google (unchanged: not configured in tests)');
    expectStatus(assert, await ctx.request('GET', '/products'), 200, 'public API');
    expectStatus(assert, await ctx.request('GET', '/auth/me', { token: fx.tokens.admin }), 200, 'existing session');
    expectStatus(assert, await ctx.request('GET', '/orders', { token: fx.tokens.admin }), 200, 'admin API');
  });

  test('THR-API-15 validation errors (400) are not counted as attempts', async () => {
    for (let i = 0; i < 20; i += 1) expectStatus(assert, await ctx.request('POST', '/auth/login', { body: { email: fx.customer.email } }), 400);
    expectStatus(assert, await login(ctx, fx.customer.email, PASSWORDS.customer), 200);
  });
});
