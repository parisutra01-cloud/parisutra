// QA-13 (Phase B4): the server side of the banner delete and contact-message list actions. Authorisation
// (incl. QA-03 revocation), response contracts the UI relies on, and duplicate-request semantics that the
// client-side in-flight guards exist for. Real API + isolated throwaway MongoDB.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext, expectStatus } from '../helpers/harness.js';

const ctx = await createTestContext(import.meta.url);
after(() => ctx.close());

describe('CMS admin actions (QA-13)', { skip: ctx.skipReason }, () => {
  let fx; let demoted; let deleted;
  before(async () => {
    fx = await ctx.seed();
    demoted = await ctx.createUser({ role: 'admin', email: 'b4-demoted@parisutra.test' });
    await ctx.models.User.updateOne({ _id: demoted.user._id }, { role: 'customer' });
    deleted = await ctx.createUser({ role: 'admin', email: 'b4-deleted@parisutra.test' });
    await ctx.models.User.deleteOne({ _id: deleted.user._id });
    await ctx.request('POST', '/contact', { body: { name: 'A', email: 'a@parisutra.test', subject: 'S', message: 'M' } });
  });
  const admin = (method, path, body) => ctx.request(method, path, { token: fx.tokens.admin, body });
  const createBanner = async (title) => (await admin('POST', '/cms/banners', { title, imageUrl: '/images/x.jpg' })).body.item;

  test('ACT-01 contact list: admin 200 { messages }; anonymous 401, customer 403, demoted 403, deleted 401', async () => {
    const ok = await admin('GET', '/contact');
    expectStatus(assert, ok, 200);
    assert.deepEqual(Object.keys(ok.body), ['messages', 'total', 'page', 'limit', 'pagination']);
    assert.ok(Array.isArray(ok.body.messages) && ok.body.messages.length >= 1);
    expectStatus(assert, await ctx.request('GET', '/contact'), 401);
    expectStatus(assert, await ctx.request('GET', '/contact', { token: fx.tokens.customer }), 403);
    expectStatus(assert, await ctx.request('GET', '/contact', { token: demoted.token }), 403);
    expectStatus(assert, await ctx.request('GET', '/contact', { token: deleted.token }), 401);
  });

  test('ACT-02 banner delete: anonymous 401, customer 403, demoted 403, deleted 401; the banner stays', async () => {
    const b = await createBanner('Protected-Delete');
    expectStatus(assert, await ctx.request('DELETE', `/cms/banners/${b._id}`), 401);
    expectStatus(assert, await ctx.request('DELETE', `/cms/banners/${b._id}`, { token: fx.tokens.customer }), 403);
    expectStatus(assert, await ctx.request('DELETE', `/cms/banners/${b._id}`, { token: demoted.token }), 403);
    expectStatus(assert, await ctx.request('DELETE', `/cms/banners/${b._id}`, { token: deleted.token }), 401);
    assert.ok(await ctx.models.Banner.exists({ _id: b._id }));
  });

  test('ACT-03 banner delete contract: 200 { ok: true }, then 404 { message: "Not found" }', async () => {
    const b = await createBanner('Delete-Contract');
    const first = await admin('DELETE', `/cms/banners/${b._id}`);
    expectStatus(assert, first, 200);
    assert.deepEqual(first.body, { ok: true });
    const second = await admin('DELETE', `/cms/banners/${b._id}`);
    expectStatus(assert, second, 404);
    assert.deepEqual(second.body, { message: 'Not found' });
  });

  test('ACT-04 two simultaneous deletes: one 200 and one 404 (why the UI sends only one)', async () => {
    const b = await createBanner('Delete-Race');
    const results = await Promise.all([admin('DELETE', `/cms/banners/${b._id}`), admin('DELETE', `/cms/banners/${b._id}`)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 404]);
  });

  test('ACT-05 two simultaneous creates make two banners: the server has no duplicate protection, so the UI guard is required', async () => {
    const results = await Promise.all([1, 2].map(() => admin('POST', '/cms/banners', { title: 'Server-Double-Create', imageUrl: '/images/x.jpg' })));
    assert.deepEqual(results.map((r) => r.status), [201, 201]);
    assert.equal(await ctx.models.Banner.countDocuments({ title: 'Server-Double-Create' }), 2);
  });
});
