// QA-01 (Phase B1): optimistic concurrency for PUT /api/cms/banners/:id.
// Real API process + isolated throwaway MongoDB (server/test/helpers/harness.js).
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext, expectStatus } from '../helpers/harness.js';

const ctx = await createTestContext(import.meta.url);
after(() => ctx.close());

const CONFLICT_MESSAGE = 'This banner was changed after you opened it, so your changes were not saved. Reload it to see the latest version, then make your changes again.';

describe('Banner optimistic concurrency (QA-01)', { skip: ctx.skipReason }, () => {
  let fx;
  before(async () => { fx = await ctx.seed(); });

  const as = (token) => (method, path, body) => ctx.request(method, path, { token, body });
  const admin = (...args) => as(fx.tokens.admin)(...args);
  const create = async (fields = {}) => {
    const res = await admin('POST', '/cms/banners', { title: 'Banner', imageUrl: '/images/a.jpg', status: 'published', ...fields });
    expectStatus(assert, res, 201, 'fixture banner');
    return res.body.item;
  };
  const stored = async (id) => {
    const doc = await ctx.models.Banner.findById(id).lean();
    return doc && JSON.parse(JSON.stringify(doc));
  };

  test('BANC-01 an update with the loaded version succeeds, returns { item }, and increments the version', async () => {
    const b = await create({ title: 'Original' });
    assert.equal(b.__v, 0, 'new banners start at version 0');
    const r1 = await admin('PUT', `/cms/banners/${b._id}`, { ...b, title: 'First edit' });
    expectStatus(assert, r1, 200);
    assert.deepEqual(Object.keys(r1.body), ['item'], 'response shape unchanged');
    assert.equal(r1.body.item.title, 'First edit');
    assert.equal(r1.body.item.__v, 1);
    const r2 = await admin('PUT', `/cms/banners/${b._id}`, { title: 'Second edit', __v: r1.body.item.__v });
    expectStatus(assert, r2, 200);
    assert.equal(r2.body.item.__v, 2);
    assert.equal((await stored(b._id)).__v, 2, 'the stored version matches the response');
  });

  test('BANC-02 a stale version gets 409 and changes nothing at all', async () => {
    const b = await create({ title: 'Live', subtitle: 'Keep me', ctaLink: '/category/laces' });
    expectStatus(assert, await admin('PUT', `/cms/banners/${b._id}`, { title: 'Other admin', __v: 0 }), 200, 'another admin saves first');
    const before = await stored(b._id);
    const stale = await admin('PUT', `/cms/banners/${b._id}`, { ...b, title: 'Stale', subtitle: '', ctaLink: '/', status: 'draft' });
    expectStatus(assert, stale, 409);
    assert.deepEqual(stale.body, { message: CONFLICT_MESSAGE, code: 'BANNER_CONFLICT', currentVersion: 1 });
    assert.deepEqual(await stored(b._id), before, 'no field (including updatedAt and __v) changed');
  });

  test('BANC-03 two simultaneous updates from the same loaded version: exactly one succeeds', async () => {
    const b = await create({ title: 'Race' });
    const [x, y] = await Promise.all([
      admin('PUT', `/cms/banners/${b._id}`, { ...b, title: 'Admin X' }),
      admin('PUT', `/cms/banners/${b._id}`, { ...b, title: 'Admin Y' }),
    ]);
    assert.deepEqual([x.status, y.status].sort(), [200, 409]);
    const winner = x.status === 200 ? x : y;
    const final = await stored(b._id);
    assert.equal(final.title, winner.body.item.title, 'the stored banner is the winner\'s');
    assert.equal(final.__v, 1);
  });

  test('BANC-04 ten simultaneous updates from the same version: exactly one succeeds', async () => {
    const b = await create({ title: 'Burst' });
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => admin('PUT', `/cms/banners/${b._id}`, { ...b, title: `T${i}` })));
    assert.equal(results.filter((r) => r.status === 200).length, 1);
    assert.equal(results.filter((r) => r.status === 409).length, 9);
    assert.equal((await stored(b._id)).__v, 1);
  });

  test('BANC-05 updating a deleted banner → 404 (whatever the version)', async () => {
    const b = await create();
    expectStatus(assert, await admin('DELETE', `/cms/banners/${b._id}`), 200);
    for (const v of [0, 5]) {
      const res = await admin('PUT', `/cms/banners/${b._id}`, { title: 'Ghost', __v: v });
      expectStatus(assert, res, 404);
      assert.deepEqual(res.body, { message: 'Not found' });
    }
    assert.equal(await ctx.models.Banner.exists({ _id: b._id }), null, 'not re-created');
  });

  test('BANC-06 a missing version → 428 and nothing changes; invalid versions → 400', async () => {
    const b = await create({ title: 'Needs version' });
    const before = await stored(b._id);
    const missing = await admin('PUT', `/cms/banners/${b._id}`, { title: 'No version' });
    expectStatus(assert, missing, 428);
    assert.equal(missing.body.code, 'VERSION_REQUIRED');
    for (const v of ['0', -1, 1.5, null]) {
      const res = await admin('PUT', `/cms/banners/${b._id}`, { title: 'Bad version', __v: v });
      expectStatus(assert, res, 400, JSON.stringify(v));
      assert.equal(res.body.code, 'VERSION_INVALID');
    }
    assert.deepEqual(await stored(b._id), before);
  });

  test('BANC-07 a form holding another banner (stale editor) → 409 BANNER_MISMATCH; neither banner changes', async () => {
    const a = await create({ title: 'Banner A', status: 'draft' });
    const b = await create({ title: 'Banner B', status: 'published' });
    const [beforeA, beforeB] = [await stored(a._id), await stored(b._id)];
    // Both are at version 0, so only the _id check stops A's data being written into B.
    const res = await admin('PUT', `/cms/banners/${b._id}`, { ...a });
    expectStatus(assert, res, 409);
    assert.equal(res.body.code, 'BANNER_MISMATCH');
    assert.deepEqual(await stored(a._id), beforeA);
    assert.deepEqual(await stored(b._id), beforeB);
  });

  test('BANC-08 clients can\'t set the version or timestamps, or use update operators', async () => {
    const b = await create();
    const ok = await admin('PUT', `/cms/banners/${b._id}`, { __v: 0, title: 'T', createdAt: '2000-01-01T00:00:00.000Z' });
    expectStatus(assert, ok, 200);
    assert.equal(ok.body.item.__v, 1, '__v is only ever incremented by the server');
    assert.equal(ok.body.item.createdAt, b.createdAt, 'createdAt unchanged');
    const before = await stored(b._id);
    for (const op of ['$inc', '$set']) {
      const res = await admin('PUT', `/cms/banners/${b._id}`, { __v: 1, [op]: { __v: 100 } });
      expectStatus(assert, res, 400, op);
    }
    assert.deepEqual(await stored(b._id), before);
  });

  test('BANC-09 banners saved before versioning (no __v) are version 0: the first save works, then normal rules apply', async () => {
    const { insertedId } = await ctx.mongoose.connection.db.collection('banners').insertOne({
      title: 'Legacy', imageUrl: '/images/legacy.jpg', placement: 'homepage-hero', status: 'published', sortOrder: 9, ctaLabel: 'Shop', ctaLink: '/',
    });
    const list = await admin('GET', '/cms/banners');
    const legacy = list.body.items.find((x) => x._id === String(insertedId));
    assert.equal(legacy.__v, undefined, 'the list shows no version for a legacy banner');
    const first = await admin('PUT', `/cms/banners/${insertedId}`, { ...legacy, __v: 0, title: 'Legacy edited' });
    expectStatus(assert, first, 200);
    assert.equal(first.body.item.__v, 1);
    expectStatus(assert, await admin('PUT', `/cms/banners/${insertedId}`, { title: 'Stale legacy', __v: 0 }), 409);
  });

  test('BANC-10 existing validation still applies (create: required fields; update: bad id / bad type)', async () => {
    expectStatus(assert, await admin('POST', '/cms/banners', { subtitle: 'no title or image' }), 400, 'create without required fields');
    expectStatus(assert, await admin('PUT', '/cms/banners/not-an-id', { title: 'x', __v: 0 }), 400, 'malformed id');
    const b = await create();
    const before = await stored(b._id);
    expectStatus(assert, await admin('PUT', `/cms/banners/${b._id}`, { __v: 0, sortOrder: 'not-a-number' }), 400, 'cast error');
    assert.deepEqual(await stored(b._id), before);
  });

  test('BANC-11 authorisation unchanged: no token 401, customer 403, demoted admin 403; nothing changes', async () => {
    const b = await create({ title: 'Guarded' });
    const before = await stored(b._id);
    expectStatus(assert, await ctx.request('PUT', `/cms/banners/${b._id}`, { body: { title: 'x', __v: 0 } }), 401);
    expectStatus(assert, await as(fx.tokens.customer)('PUT', `/cms/banners/${b._id}`, { title: 'x', __v: 0 }), 403);
    const demoted = await ctx.createUser({ role: 'admin', email: 'banner-demoted@parisutra.test' });
    await ctx.models.User.updateOne({ _id: demoted.user._id }, { role: 'customer' });
    expectStatus(assert, await as(demoted.token)('PUT', `/cms/banners/${b._id}`, { title: 'x', __v: 0 }), 403);
    assert.deepEqual(await stored(b._id), before);
  });

  test('BANC-12 create and delete still work as before', async () => {
    const res = await admin('POST', '/cms/banners', { title: 'New', imageUrl: '/images/new.jpg' });
    expectStatus(assert, res, 201);
    assert.equal(res.body.item.__v, 0);
    assert.equal(res.body.item.status, 'draft', 'defaults unchanged');
    expectStatus(assert, await admin('DELETE', `/cms/banners/${res.body.item._id}`), 200);
    expectStatus(assert, await admin('DELETE', `/cms/banners/${res.body.item._id}`), 404);
  });

  test('BANC-13 the storefront sees a versioned update exactly as before', async () => {
    const b = await create({ title: 'Hero before', placement: 'homepage-hero', status: 'published', sortOrder: -100 });
    expectStatus(assert, await admin('PUT', `/cms/banners/${b._id}`, { ...b, title: 'Hero after' }), 200);
    const home = await ctx.request('GET', '/cms/public/homepage');
    assert.ok(home.body.heroBanners.some((h) => h.title === 'Hero after'));
    assert.ok(!home.body.heroBanners.some((h) => h.title === 'Hero before'));
  });
});
