// QA-14: login throttling when the API runs on Vercel (VERCEL=1). There the platform overwrites
// X-Forwarded-For with the real client IP, so this suite uses that header to stand in for distinct client
// addresses. Off Vercel the header is ignored (see login-throttle.test.js, THR-API-09).
// Real API process + isolated throwaway MongoDB. Its own file because the harness owns one connection per file.
import { describe, test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext, expectStatus, PASSWORDS } from '../helpers/harness.js';

const vercel = await createTestContext(import.meta.url, { extraEnv: { VERCEL: '1' } });
after(() => vercel.close());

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

describe('Login throttling behind Vercel (trusted platform header)', { skip: vercel.skipReason }, () => {
  let fx;
  before(async () => { fx = await vercel.seed(); });
  beforeEach(async () => { await throttleDocs(vercel).deleteMany({}); });
  const from = (ip) => ({ 'X-Forwarded-For': ip });

  test('THR-VER-01 an attacker\'s IP is blocked for an account, but the owner on another IP can still sign in', async () => {
    for (let i = 0; i < LIMITS.acctip; i += 1) expectStatus(assert, await login(vercel, fx.customer.email, WRONG, from('198.51.100.66')), 401);
    assert429(await login(vercel, fx.customer.email, PASSWORDS.customer, from('198.51.100.66')), 'attacker IP, even with the right password');
    expectStatus(assert, await login(vercel, fx.customer.email, PASSWORDS.customer, from('203.0.113.10')), 200, 'owner from another IP');
  });

  test('THR-VER-02 distributed guessing hits the account-wide limit (20) and then refuses every IP, temporarily', async () => {
    let n = 0;
    for (let ip = 1; n < LIMITS.acct; ip += 1) {
      for (let i = 0; i < 4 && n < LIMITS.acct; i += 1, n += 1) {
        expectStatus(assert, await login(vercel, fx.customer.email, WRONG, from(`198.51.100.${ip}`)), 401, `attempt ${n + 1}`);
      }
    }
    assert429(await login(vercel, fx.customer.email, PASSWORDS.customer, from('203.0.113.99')), 'fresh IP after the account-wide limit');
  });

  test('THR-VER-03 IPv6 addresses in one /64 share a bucket', async () => {
    for (let i = 0; i < LIMITS.acctip; i += 1) await login(vercel, fx.customer.email, WRONG, from(`2001:db8:aa:bb::${i + 1}`));
    assert429(await login(vercel, fx.customer.email, WRONG, from('2001:db8:aa:bb:ffff::9')), 'another address in the same /64');
    expectStatus(assert, await login(vercel, fx.customer.email, PASSWORDS.customer, from('2001:db8:aa:cc::1')), 200, 'a different /64');
  });
});
