// QA-05 admin customers. No database, app server, or payment imports.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import userRoutes from '../../src/routes/users.js';
import {
  ADMIN_CUSTOMER_LIMIT_DEFAULT,
  ADMIN_CUSTOMER_LIMIT_MAX,
  accumulateOrderStats,
  adminCustomerListBody,
  assertSafeCustomerProjection,
  customersToCsvRows,
  escapeCsvCell,
  orderStatsGroupStage,
  parseAdminCustomerListQuery,
  parseAdminCustomerUpdate,
  toAdminCustomer,
} from '../../src/utils/adminCustomerInput.js';

const USER_ID = '507f1f77bcf86cd799439011';

function invoke(method, path, { headers = {}, body = {}, params = {}, query = {} } = {}) {
  const layer = userRoutes.stack.find((entry) => entry.route?.path === path && entry.route.methods[method]);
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

test('admin customer list, detail, and patch reject anonymous callers', async () => {
  const listed = await invoke('get', '/');
  assert.equal(listed.statusCode, 401);
  const one = await invoke('get', '/:id', { params: { id: USER_ID } });
  assert.equal(one.statusCode, 401);
  const patched = await invoke('patch', '/:id', { params: { id: USER_ID }, body: { name: 'A' } });
  assert.equal(patched.statusCode, 401);
});

test('safe projection never includes password or firebaseUid', () => {
  const customer = toAdminCustomer({
    _id: USER_ID,
    name: 'Ana',
    email: 'ana@example.com',
    phone: '98765',
    role: 'customer',
    marketingOptIn: true,
    password: 'secret',
    firebaseUid: 'fb-1',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  }, { orderCount: 2, totalSpent: 99.5, lastOrderAt: new Date('2026-02-01T00:00:00.000Z') });

  assert.equal(customer.id, USER_ID);
  assert.equal(customer.name, 'Ana');
  assert.equal(customer.orderCount, 2);
  assert.equal(customer.totalSpent, 99.5);
  assert.equal(customer.password, undefined);
  assert.equal(customer.firebaseUid, undefined);
  assert.doesNotThrow(() => assertSafeCustomerProjection(customer));
  assert.throws(() => assertSafeCustomerProjection({ ...customer, password: 'x' }));
});

test('list search and pagination validation', () => {
  const defaults = parseAdminCustomerListQuery({});
  assert.equal(defaults.page, 1);
  assert.equal(defaults.limit, ADMIN_CUSTOMER_LIMIT_DEFAULT);
  assert.equal(defaults.skip, 0);
  assert.deepEqual(defaults.filter, { role: 'customer' });

  const searched = parseAdminCustomerListQuery({ page: '2', limit: '10', q: '  pooja  ' });
  assert.equal(searched.skip, 10);
  assert.equal(searched.filter.role, 'customer');
  assert.ok(searched.filter.$or);
  assert.equal(searched.filter.$or.length, 3);

  const capped = parseAdminCustomerListQuery({ page: '999999999', limit: '500' });
  assert.equal(capped.page, 100000);
  assert.equal(capped.limit, ADMIN_CUSTOMER_LIMIT_MAX);

  assert.equal(parseAdminCustomerListQuery({ page: '0' }).error, 'Invalid page');
  assert.equal(parseAdminCustomerListQuery({ limit: 'nope' }).error, 'Invalid limit');
  assert.equal(parseAdminCustomerListQuery({ q: { $gt: '' } }).error, 'Invalid search');
  assert.match(parseAdminCustomerListQuery({ q: 'x'.repeat(101) }).error, /at most 100/);

  assert.deepEqual(adminCustomerListBody({ customers: [], total: 0, page: 1, limit: 20 }).pagination, {
    page: 1, limit: 20, total: 0, pages: 1,
  });
});

test('PATCH allow-list accepts name and phone only', () => {
  assert.equal(parseAdminCustomerUpdate({}).error, 'No changes');
  assert.equal(parseAdminCustomerUpdate({ email: 'a@b.co' }).error, 'Unexpected field(s): email');
  assert.equal(parseAdminCustomerUpdate({ role: 'admin' }).error, 'Unexpected field(s): role');
  assert.equal(parseAdminCustomerUpdate({ password: 'x' }).error, 'Unexpected field(s): password');
  assert.equal(parseAdminCustomerUpdate({ name: '   ' }).error, 'name cannot be empty');
  assert.match(parseAdminCustomerUpdate({ name: 'x'.repeat(121) }).error, /at most 120/);
  assert.deepEqual(parseAdminCustomerUpdate({ name: '  Ana  Shah ', phone: ' 98 765 ' }).update, {
    name: 'Ana Shah',
    phone: '98 765',
  });
  assert.deepEqual(parseAdminCustomerUpdate({ phone: '' }).update, { phone: '' });
});

test('customer statistics count every order and spend only paid totals', () => {
  const uid = USER_ID;
  const other = '507f191e810c19729de860ea';
  const map = accumulateOrderStats([
    { user: uid, paymentStatus: 'paid', total: 100, createdAt: '2026-01-01T00:00:00.000Z' },
    { user: uid, paymentStatus: 'pending', total: 50, createdAt: '2026-03-01T00:00:00.000Z' },
    { user: uid, paymentStatus: 'failed', total: 20, createdAt: '2026-02-01T00:00:00.000Z' },
    { user: uid, paymentStatus: 'paid', total: 25.555, createdAt: '2026-01-15T00:00:00.000Z' },
    { user: other, paymentStatus: 'paid', total: 999, createdAt: '2026-04-01T00:00:00.000Z' },
  ]);
  const stats = map.get(uid);
  assert.equal(stats.orderCount, 4);
  assert.equal(stats.totalSpent, 125.56);
  assert.equal(stats.lastOrderAt.toISOString(), '2026-03-01T00:00:00.000Z');

  const group = orderStatsGroupStage();
  assert.deepEqual(group.$group.totalSpent.$sum.$cond[0], { $eq: ['$paymentStatus', 'paid'] });
});

test('CSV escaping wraps commas and quotes', () => {
  assert.equal(escapeCsvCell('plain'), 'plain');
  assert.equal(escapeCsvCell('a,b'), '"a,b"');
  assert.equal(escapeCsvCell('say "hi"'), '"say ""hi"""');
  const csv = customersToCsvRows([
    {
      id: USER_ID,
      name: 'Shah, Pooja',
      email: 'pooja@example.com',
      phone: null,
      orderCount: 2,
      totalSpent: 10,
      lastOrderAt: '2026-01-01T00:00:00.000Z',
      createdAt: '2025-12-01T00:00:00.000Z',
    },
  ]);
  assert.match(csv, /^ID,Name,Email/);
  assert.match(csv, /"Shah, Pooja"/);
  assert.match(csv, /pooja@example.com/);
});
