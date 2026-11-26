// QA-06 return requests. No database, app server, or payment imports.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import returnRoutes from '../../src/routes/returns.js';
import {
  RETURN_STATUSES, assessReturnEligibility, canTransitionReturn, parseReturnAdminUpdate, parseReturnCreate, parseReturnListQuery,
} from '../../src/utils/returnRequestInput.js';

const ORDER_ID = '507f1f77bcf86cd799439011';
const OWNER = '507f191e810c19729de860ea';

function order(overrides = {}) {
  return { user: OWNER, status: 'delivered', total: 500, ...overrides };
}

function invoke(method, path, { headers = {}, body = {}, params = {}, query = {} } = {}) {
  const layer = returnRoutes.stack.find((entry) => entry.route?.path === path && entry.route.methods[method]);
  assert.ok(layer, `${method} ${path}`);
  return new Promise((resolve) => {
    const req = { method, headers, body, params, query };
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(payload) { resolve({ statusCode: this.statusCode, body: payload }); return this; },
    };
    let index = 0;
    const next = (err) => {
      if (err) return resolve({ statusCode: 500, body: { message: err.message } });
      const handle = layer.route.stack[index++]?.handle;
      if (!handle) return resolve(res);
      handle(req, res, next);
    };
    next();
  });
}

test('only the owning customer of a delivered order can request a return', () => {
  assert.equal(assessReturnEligibility({ order: order(), userId: OWNER, existing: null }).ok, true);
  assert.equal(assessReturnEligibility({ order: order(), userId: 'someone-else', existing: null }).status, 404);
  assert.equal(assessReturnEligibility({ order: null, userId: OWNER, existing: null }).status, 404);
  assert.equal(assessReturnEligibility({ order: order({ status: 'shipped' }), userId: OWNER }).status, 400);
  assert.equal(assessReturnEligibility({ order: order({ status: 'cancelled' }), userId: OWNER }).status, 400);
  assert.match(assessReturnEligibility({ order: order({ status: 'pending' }), userId: OWNER }).message, /delivered/);
});

test('an active return blocks a second request; a rejection does not', () => {
  const open = assessReturnEligibility({
    order: order(),
    userId: OWNER,
    existing: { status: 'requested' },
  });
  assert.equal(open.status, 409);
  for (const status of ['approved', 'received', 'refunded']) {
    assert.equal(assessReturnEligibility({ order: order(), userId: OWNER, existing: { status } }).status, 409, status);
  }
  assert.equal(assessReturnEligibility({ order: order(), userId: OWNER, existing: { status: 'rejected' } }).ok, true);
});

test('create payload requires a reason and an order id, and nothing else', () => {
  assert.match(parseReturnCreate({ orderId: ORDER_ID }).error, /reason/i);
  assert.match(parseReturnCreate({ orderId: 'nope', reason: 'Damaged' }).error, /order id/i);
  assert.match(parseReturnCreate({ orderId: ORDER_ID, reason: '   ' }).error, /reason/i);
  assert.match(parseReturnCreate({ orderId: ORDER_ID, reason: 'x'.repeat(501) }).error, /500/);
  assert.match(parseReturnCreate({ orderId: ORDER_ID, reason: 'Damaged', refundAmount: 10 }).error, /Unexpected/);
  assert.deepEqual(parseReturnCreate({ orderId: ORDER_ID, reason: '  Torn  edge ' }).data, {
    orderId: ORDER_ID,
    reason: 'Torn edge',
  });
});

test('status changes follow the return transitions', () => {
  assert.deepEqual([...RETURN_STATUSES], ['requested', 'approved', 'rejected', 'received', 'refunded']);
  assert.equal(canTransitionReturn('requested', 'approved'), true);
  assert.equal(canTransitionReturn('requested', 'received'), false);
  assert.equal(canTransitionReturn('approved', 'received'), true);
  assert.equal(canTransitionReturn('received', 'refunded'), true);
  assert.equal(canTransitionReturn('refunded', 'approved'), false);
  assert.equal(canTransitionReturn('rejected', 'approved'), false);
  const moved = parseReturnAdminUpdate({ status: 'approved' }, { from: 'requested', now: new Date('2026-11-22T00:00:00.000Z') });
  assert.equal(moved.update.status, 'approved');
  assert.ok(moved.update.approvedAt);
  assert.match(parseReturnAdminUpdate({ status: 'refunded' }, { from: 'requested' }).error, /cannot be changed/);
});

test('a recorded refund needs a positive amount no higher than the order total', () => {
  const now = new Date('2026-11-22T00:00:00.000Z');
  const ok = parseReturnAdminUpdate(
    { status: 'refunded', refundAmount: 125.5 },
    { from: 'received', orderTotal: 500, now },
  );
  assert.equal(ok.update.refundAmount, 125.5);
  assert.equal(ok.update.refundRecordingStatus, 'recorded');
  assert.equal(ok.update.refundRecordedAt, now);
  assert.equal(ok.update.status, 'refunded');
  assert.match(parseReturnAdminUpdate({ status: 'refunded' }, { from: 'received', orderTotal: 500 }).error, /amount is required/);
  assert.match(parseReturnAdminUpdate({ status: 'refunded', refundAmount: 0 }, { from: 'received' }).error, /greater than 0/);
  assert.match(parseReturnAdminUpdate({ status: 'refunded', refundAmount: 900 }, { from: 'received', orderTotal: 500 }).error, /order total/);
  assert.match(parseReturnAdminUpdate({ status: 'approved', refundAmount: 10 }, { from: 'requested' }).error, /only recorded/);
});

test('list filters and admin routes reject anonymous callers', async () => {
  assert.equal(parseReturnListQuery({}).page, 1);
  assert.equal(parseReturnListQuery({ status: 'approved' }).filter.status, 'approved');
  assert.equal(parseReturnListQuery({ status: 'teleported' }).error, 'Invalid status filter');
  assert.equal(parseReturnListQuery({ limit: '500' }).limit, 100);

  const listed = await invoke('get', '/');
  assert.equal(listed.statusCode, 401);
  const updated = await invoke('patch', '/:id', { params: { id: ORDER_ID }, body: { status: 'approved' } });
  assert.equal(updated.statusCode, 401);
  const created = await invoke('post', '/', { body: { orderId: ORDER_ID, reason: 'Damaged' } });
  assert.equal(created.statusCode, 401);
});
