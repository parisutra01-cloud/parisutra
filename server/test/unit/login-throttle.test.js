// Unit tests for login throttling (QA-14). No database: the LoginThrottle and User models are stubbed.
import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {
  LOGIN_THROTTLE, normalizeEmail, canonicalIp, clientIp, bucketKeys, reserveLoginAttempt, recordLoginSuccess,
} from '../../src/services/loginThrottle.js';
import { LoginThrottle } from '../../src/models/LoginThrottle.js';
import { User } from '../../src/models/User.js';
import authRoutes from '../../src/routes/auth.js';

const originals = {
  findOneAndUpdate: LoginThrottle.findOneAndUpdate,
  deleteMany: LoginThrottle.deleteMany,
  updateOne: LoginThrottle.updateOne,
  userFindOne: User.findOne,
};
afterEach(() => {
  LoginThrottle.findOneAndUpdate = originals.findOneAndUpdate;
  LoginThrottle.deleteMany = originals.deleteMany;
  LoginThrottle.updateOne = originals.updateOne;
  User.findOne = originals.userFindOne;
});

describe('THR helpers', () => {
  test('THR-01 email normalisation matches the User model (trim + lowercase)', () => {
    for (const v of ['admin@parisutra.test', ' admin@parisutra.test', 'ADMIN@Parisutra.Test ', '\tAdmin@PARISUTRA.test\n']) {
      assert.equal(normalizeEmail(v), 'admin@parisutra.test', JSON.stringify(v));
    }
  });

  test('THR-02 bucket keys: variants of one email share keys; the email is stored only as a hash', () => {
    const a = bucketKeys(' Admin@Parisutra.TEST ', '10.0.0.1');
    const b = bucketKeys('admin@parisutra.test', '10.0.0.1');
    assert.deepEqual(a, b);
    assert.deepEqual(a.map((k) => k.kind), ['acctip', 'ip', 'acct'], 'narrowest first');
    for (const { key } of a) assert.ok(!key.includes('admin') && !key.includes('parisutra'), key);
    assert.notDeepEqual(bucketKeys('other@parisutra.test', '10.0.0.1')[2], b[2]);
  });

  test('THR-03 IP canonicalisation: IPv4, IPv4-mapped IPv6, IPv6 grouped by /64, junk', () => {
    assert.equal(canonicalIp('203.0.113.7'), '203.0.113.7');
    assert.equal(canonicalIp('::ffff:203.0.113.7'), '203.0.113.7');
    assert.equal(canonicalIp('2001:db8:1:2:aaaa::1'), '2001:db8:1:2::/64');
    assert.equal(canonicalIp('2001:0db8:0001:0002:ffff:ffff:ffff:ffff'), '2001:db8:1:2::/64', 'same /64 → same bucket');
    assert.equal(canonicalIp('[2001:db8:1:2::5]'), '2001:db8:1:2::/64');
    assert.equal(canonicalIp('::1'), '0:0:0:0::/64');
    for (const junk of ['', 'not-an-ip', '1.2.3', undefined, null, 'evil.com']) assert.equal(canonicalIp(junk), 'unknown', String(junk));
  });

  test('THR-04 off Vercel, X-Forwarded-For is ignored (any client can set it)', () => {
    const req = { headers: { 'x-forwarded-for': '198.51.100.9, 10.0.0.1' }, socket: { remoteAddress: '::ffff:127.0.0.1' } };
    assert.equal(clientIp(req, {}), '127.0.0.1');
  });

  test('THR-05 on Vercel, the platform-overwritten X-Forwarded-For first entry is used; junk falls back to the socket', () => {
    const env = { VERCEL: '1' };
    assert.equal(clientIp({ headers: { 'x-forwarded-for': '198.51.100.9' }, socket: { remoteAddress: '10.0.0.1' } }, env), '198.51.100.9');
    assert.equal(clientIp({ headers: { 'x-forwarded-for': 'garbage' }, socket: { remoteAddress: '10.0.0.1' } }, env), '10.0.0.1');
    assert.equal(clientIp({ headers: {}, socket: { remoteAddress: '10.0.0.1' } }, env), '10.0.0.1');
  });
});

/** Stubs the atomic reservation with in-memory counts and records which keys were reserved. */
function stubStore({ counts = {}, windowStart = new Date() } = {}) {
  const reserved = [];
  LoginThrottle.findOneAndUpdate = async (filter) => {
    reserved.push(filter._id);
    counts[filter._id] = (counts[filter._id] || 0) + 1;
    return { count: counts[filter._id], windowStart };
  };
  return { reserved, counts };
}

describe('THR reservation logic', () => {
  test('THR-06 under the limits → allowed, all three buckets reserved narrowest first', async () => {
    const { reserved } = stubStore();
    const r = await reserveLoginAttempt({ email: 'a@x.test', ip: '10.0.0.1' });
    assert.equal(r.allowed, true);
    assert.deepEqual(reserved.map((k) => k.split(':')[0]), ['acctip', 'ip', 'acct']);
  });

  test('THR-07 a blocked narrow bucket short-circuits: wider buckets are not counted', async () => {
    const [acctip] = bucketKeys('a@x.test', '10.0.0.1');
    const { reserved } = stubStore({ counts: { [acctip.key]: LOGIN_THROTTLE.limits.acctip } });
    const r = await reserveLoginAttempt({ email: 'a@x.test', ip: '10.0.0.1' });
    assert.equal(r.allowed, false);
    assert.deepEqual(reserved, [acctip.key], 'only the acctip bucket was touched');
  });

  test('THR-08 Retry-After is the time left in the window, at least 1 second', async () => {
    const now = new Date('2026-11-21T10:00:00Z');
    const [acctip] = bucketKeys('a@x.test', '10.0.0.1');
    stubStore({ counts: { [acctip.key]: 99 }, windowStart: new Date(now.getTime() - 10 * 60 * 1000) });
    const r = await reserveLoginAttempt({ email: 'a@x.test', ip: '10.0.0.1', now });
    assert.equal(r.retryAfterSeconds, 5 * 60);
    stubStore({ counts: { [acctip.key]: 99 }, windowStart: new Date(now.getTime() - LOGIN_THROTTLE.windowMs) });
    assert.equal((await reserveLoginAttempt({ email: 'a@x.test', ip: '10.0.0.1', now })).retryAfterSeconds, 1);
  });

  test('THR-09 storage errors are thrown, never treated as "allowed"', async () => {
    LoginThrottle.findOneAndUpdate = async () => { throw Object.assign(new Error('connection refused'), { name: 'MongoNetworkError' }); };
    await assert.rejects(reserveLoginAttempt({ email: 'a@x.test', ip: '10.0.0.1' }), /connection refused/);
  });

  test('THR-10 a duplicate-key race on first insert is retried, then succeeds', async () => {
    let calls = 0;
    LoginThrottle.findOneAndUpdate = async () => {
      calls += 1;
      if (calls === 1) throw Object.assign(new Error('E11000'), { code: 11000 });
      return { count: 1, windowStart: new Date() };
    };
    assert.equal((await reserveLoginAttempt({ email: 'a@x.test', ip: '10.0.0.1' })).allowed, true);
    assert.equal(calls, 4, 'one retry for the first bucket, then the other two');
  });

  test('THR-11 recordLoginSuccess clears the account buckets, gives back the IP reservation, and never throws', async () => {
    const calls = [];
    LoginThrottle.deleteMany = async (f) => { calls.push(['deleteMany', f._id.$in.map((k) => k.split(':')[0])]); };
    LoginThrottle.updateOne = async (f, u) => { calls.push(['updateOne', f._id.split(':')[0], u]); };
    await recordLoginSuccess({ email: 'a@x.test', ip: '10.0.0.1' });
    assert.deepEqual(calls, [['deleteMany', ['acctip', 'acct']], ['updateOne', 'ip', { $inc: { count: -1 } }]]);
    LoginThrottle.deleteMany = async () => { throw new Error('down'); };
    await recordLoginSuccess({ email: 'a@x.test', ip: '10.0.0.1' }); // must not throw
  });
});

describe('THR route fails closed when throttle storage is down', () => {
  test('THR-12 POST /auth/login → 503, the account is never looked up, no internals leaked', async () => {
    LoginThrottle.findOneAndUpdate = async () => { throw Object.assign(new Error('getaddrinfo ENOTFOUND cluster0.example.mongodb.net'), { name: 'MongoServerSelectionError' }); };
    let lookups = 0;
    User.findOne = () => { lookups += 1; throw new Error('must not be called'); };
    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRoutes);
    const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    const errors = console.error;
    console.error = () => {};
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/api/auth/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'a@x.test', password: 'whatever1' }),
      });
      const body = await res.json();
      assert.equal(res.status, 503);
      assert.deepEqual(body, { message: 'Sign-in is temporarily unavailable. Please try again shortly.' });
      assert.equal(lookups, 0, 'no account lookup or password check without a throttle decision');
    } finally {
      console.error = errors;
      await new Promise((r) => server.close(r));
    }
  });
});
