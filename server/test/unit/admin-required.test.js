// Unit tests for the admin authorisation middleware (QA-03 / ADM-008). The User lookup is stubbed, so
// the decision logic, including database failures, is tested without a database.
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { adminRequired, authRequired } from '../../src/middleware/auth.js';
import { User } from '../../src/models/User.js';
import { toHttpError } from '../../src/middleware/errorHandler.js';

const ID = '64b7f0c2a1b2c3d4e5f60718';
const originalFindById = User.findById;
let lookups;

/** Stubs User.findById(id).select(fields).lean() and records each call. */
function stubLookup(result) {
  User.findById = (id) => ({
    select: (fields) => ({
      lean: async () => {
        lookups.push({ id, fields });
        if (result instanceof Error) throw result;
        return typeof result === 'function' ? result(id) : result;
      },
    }),
  });
}

/** Runs the middleware; resolves { status, body, nextArgs, req }. */
async function run(req) {
  const out = { status: null, body: null, nextArgs: null, req };
  const res = {
    status(code) { out.status = code; return this; },
    json(body) { out.body = body; return this; },
  };
  await adminRequired(req, res, (...args) => { out.nextArgs = args; });
  return out;
}

beforeEach(() => { lookups = []; });
afterEach(() => { User.findById = originalFindById; });

describe('ADMREQ adminRequired uses the current account, not the token', () => {
  test('ADMREQ-01 current admin → next() with no error; role comes from the database', async () => {
    stubLookup({ _id: ID, role: 'admin' });
    const out = await run({ userId: ID });
    assert.deepEqual(out.nextArgs, []);
    assert.equal(out.status, null);
    assert.equal(out.req.userRole, 'admin');
    assert.deepEqual(out.req.authUser, { _id: ID, role: 'admin' });
    assert.deepEqual(lookups, [{ id: ID, fields: 'role' }], 'exactly one lookup, projecting only role');
  });

  test('ADMREQ-02 demoted (role customer in the database) → 403, next() not called', async () => {
    stubLookup({ _id: ID, role: 'customer' });
    const out = await run({ userId: ID, userRole: 'admin' }); // even if something set a stale claim
    assert.equal(out.status, 403);
    assert.deepEqual(out.body, { message: 'Admin access required' });
    assert.equal(out.nextArgs, null);
    assert.notEqual(out.req.authUser?.role, 'admin');
  });

  test('ADMREQ-03 deleted account → 401 with a generic message, next() not called', async () => {
    stubLookup(null);
    const out = await run({ userId: ID });
    assert.equal(out.status, 401);
    assert.match(out.body.message, /no longer valid/);
    assert.equal(out.nextArgs, null);
  });

  test('ADMREQ-04 unknown or missing role value → 403 (only exactly "admin" passes)', async () => {
    for (const role of [undefined, null, '', 'Admin', 'ADMIN', 'superadmin', ['admin'], { $eq: 'admin' }]) {
      stubLookup({ _id: ID, role });
      const out = await run({ userId: ID });
      assert.equal(out.status, 403, `role ${JSON.stringify(role)}`);
      assert.equal(out.nextArgs, null);
    }
  });

  test('ADMREQ-05 missing or malformed user id → 401 without any database lookup', async () => {
    for (const userId of [undefined, null, '', 'not-an-id', 123, { $ne: null }, ['64b7f0c2a1b2c3d4e5f60718']]) {
      stubLookup({ _id: ID, role: 'admin' });
      const out = await run({ userId });
      assert.equal(out.status, 401, `userId ${JSON.stringify(userId)}`);
      assert.equal(out.nextArgs, null);
    }
    assert.equal(lookups.length, 0);
  });
});

describe('ADMREQ fails closed when the account cannot be verified', () => {
  for (const [label, err] of [
    ['network error', Object.assign(new Error('connect ECONNREFUSED 10.1.2.3:27017'), { name: 'MongoNetworkError' })],
    ['server selection timeout', Object.assign(new Error('Server selection timed out after 10000 ms'), { name: 'MongooseServerSelectionError' })],
    ['unexpected error', new TypeError('boom')],
  ]) {
    test(`ADMREQ-06 ${label}: the error goes to next(err), never next(); the client sees no details`, async () => {
      stubLookup(err);
      const out = await run({ userId: ID });
      assert.equal(out.nextArgs?.length, 1, 'next must be called with the error');
      assert.equal(out.nextArgs[0], err);
      assert.equal(out.req.userRole, undefined, 'no admin role may be set');
      const { status, body } = toHttpError(err);
      assert.ok(status >= 500, `expected 5xx, got ${status}`);
      assert.ok(!JSON.stringify(body).includes('10.1.2.3') && !JSON.stringify(body).includes('boom'), JSON.stringify(body));
    });
  }

  test('ADMREQ-07 a synchronous throw from the lookup also fails closed', async () => {
    User.findById = () => { throw new Error('sync failure'); };
    const out = await run({ userId: ID });
    assert.equal(out.nextArgs?.length, 1);
    assert.match(out.nextArgs[0].message, /sync failure/);
    assert.equal(out.status, null);
    assert.equal(out.req.userRole, undefined);
  });
});

describe('ADMREQ authRequired no longer exposes the token role', () => {
  test('ADMREQ-08 a valid token sets userId only; its role claim is not copied onto the request', () => {
    const prev = process.env.JWT_SECRET;
    process.env.JWT_SECRET = 'unit-test-secret';
    try {
      const token = jwt.sign({ sub: ID, role: 'admin' }, 'unit-test-secret', { expiresIn: '1h' });
      const req = { headers: { authorization: `Bearer ${token}` } };
      let called = false;
      authRequired(req, {}, () => { called = true; });
      assert.equal(called, true);
      assert.equal(req.userId, ID);
      assert.equal(req.userRole, undefined);
    } finally {
      if (prev === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = prev;
    }
  });
});
