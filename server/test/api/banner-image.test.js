// QA-02 (Phase B2): banner images through the API: persistence, storefront data, QA-01 versioning with
// image changes, upload authorisation, and the in-use guard that makes orphan cleanup safe.
// Real API + isolated MongoDB; Cloudinary is a local mock (server/test/helpers/cloudinaryMock.js).
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext, expectStatus } from '../helpers/harness.js';
import { startCloudinaryMock } from '../helpers/cloudinaryMock.js';

const cloudinary = await startCloudinaryMock();
const ctx = await createTestContext(import.meta.url, { extraEnv: cloudinary.env });
after(async () => { await ctx.close(); await cloudinary.close(); });

describe('Banner images (QA-02)', { skip: ctx.skipReason }, () => {
  let fx;
  before(async () => { fx = await ctx.seed(); });
  const admin = (method, path, body) => ctx.request(method, path, { token: fx.tokens.admin, body });
  const create = async (fields) => {
    const res = await admin('POST', '/cms/banners', { title: 'Img', imageUrl: '/images/product-1.jpg', status: 'published', placement: 'homepage-hero', ...fields });
    expectStatus(assert, res, 201);
    return res.body.item;
  };
  /** Registers a (mocked) uploaded file and returns its media asset. */
  const registerUpload = async (name) => {
    const r = cloudinary.addResource(`parisutra-test/laces/${name}`, { tags: ['cat_laces'] });
    const res = await admin('POST', '/uploads/assets', { publicId: r.public_id, categoryId: String(fx.laces._id) });
    expectStatus(assert, res, 201, 'register upload');
    return res.body.asset;
  };

  test('BIMG-01 a versioned image update persists, is listed, and reaches the storefront data', async () => {
    const asset = await registerUpload('bimg-1');
    const b = await create({ title: 'Storefront-Image', sortOrder: -90 });
    const res = await admin('PUT', `/cms/banners/${b._id}`, { ...b, imageUrl: asset.secureUrl });
    expectStatus(assert, res, 200);
    assert.equal(res.body.item.imageUrl, asset.secureUrl);
    assert.equal(res.body.item.__v, 1);
    assert.equal((await ctx.models.Banner.findById(b._id).lean()).imageUrl, asset.secureUrl, 'MongoDB');
    const list = await admin('GET', '/cms/banners');
    assert.equal(list.body.items.find((x) => x._id === b._id).imageUrl, asset.secureUrl, 'admin list (reload)');
    const home = await ctx.request('GET', '/cms/public/homepage');
    assert.equal(home.body.heroBanners.find((h) => h._id === b._id).imageUrl, asset.secureUrl, 'storefront data');
  });

  test('BIMG-02 a stale image update gets 409 and keeps the newer banner\'s image', async () => {
    const b = await create({ title: 'Stale-Image' });
    expectStatus(assert, await admin('PUT', `/cms/banners/${b._id}`, { __v: 0, imageUrl: '/images/newer.jpg' }), 200, 'another admin');
    const stale = await admin('PUT', `/cms/banners/${b._id}`, { ...b, imageUrl: '/images/stale.jpg' });
    expectStatus(assert, stale, 409);
    assert.equal(stale.body.code, 'BANNER_CONFLICT');
    const doc = await ctx.models.Banner.findById(b._id).lean();
    assert.deepEqual({ imageUrl: doc.imageUrl, __v: doc.__v }, { imageUrl: '/images/newer.jpg', __v: 1 });
  });

  test('BIMG-03 an update that doesn\'t mention the image keeps it (no silent removal)', async () => {
    const b = await create({ title: 'Keep-Image', imageUrl: '/images/keep.jpg' });
    const res = await admin('PUT', `/cms/banners/${b._id}`, { title: 'Keep-Image 2', __v: 0 });
    expectStatus(assert, res, 200);
    assert.equal(res.body.item.imageUrl, '/images/keep.jpg');
  });

  test('BIMG-04 create: the image is stored; the existing "image required" rule is unchanged', async () => {
    const asset = await registerUpload('bimg-4');
    const made = await create({ title: 'Created-With-Image', imageUrl: asset.secureUrl });
    assert.equal(made.imageUrl, asset.secureUrl);
    expectStatus(assert, await admin('POST', '/cms/banners', { title: 'No image' }), 400, 'imageUrl still required on create');
  });

  test('BIMG-05 legacy banners without an image can still be updated, and no image is invented', async () => {
    const { insertedId } = await ctx.mongoose.connection.db.collection('banners').insertOne({ title: 'Legacy-No-Image', status: 'draft', placement: 'homepage-hero', sortOrder: 0 });
    const res = await admin('PUT', `/cms/banners/${insertedId}`, { title: 'Legacy edited', __v: 0 });
    expectStatus(assert, res, 200);
    assert.equal(res.body.item.imageUrl, undefined);
  });

  test('BIMG-06 upload routes stay admin-only (sign, register, delete) and banner updates too', async () => {
    const asset = await registerUpload('bimg-6');
    const b = await create({ title: 'Guarded-Image' });
    const calls = [
      ['POST', '/uploads/sign', { categoryId: String(fx.laces._id) }],
      ['POST', '/uploads/assets', { publicId: 'parisutra-test/laces/bimg-6', categoryId: String(fx.laces._id) }],
      ['DELETE', `/uploads/assets/${asset._id}`],
      ['PUT', `/cms/banners/${b._id}`, { __v: 0, imageUrl: '/x.jpg' }],
    ];
    for (const [method, path, body] of calls) {
      expectStatus(assert, await ctx.request(method, path, { body }), 401, `${method} ${path} anonymous`);
      expectStatus(assert, await ctx.request(method, path, { token: fx.tokens.customer, body }), 403, `${method} ${path} customer`);
    }
    expectStatus(assert, await admin('POST', '/uploads/sign', { categoryId: String(fx.laces._id) }), 200, 'admin can sign');
    assert.equal((await ctx.models.Banner.findById(b._id).lean()).imageUrl, '/images/product-1.jpg');
    assert.ok(await ctx.mongoose.connection.db.collection('mediaassets').findOne({ _id: new ctx.mongoose.Types.ObjectId(asset._id) }));
  });

  test('BIMG-07 orphan cleanup is safe: an upload used by a banner can\'t be deleted; an unused one can', async () => {
    const used = await registerUpload('bimg-7-used');
    const unused = await registerUpload('bimg-7-unused');
    const b = await create({ title: 'Uses-Upload', imageUrl: used.secureUrl });
    const refused = await admin('DELETE', `/uploads/assets/${used._id}`);
    expectStatus(assert, refused, 409);
    assert.match(refused.body.message, /banner/);
    assert.equal((await ctx.models.Banner.findById(b._id).lean()).imageUrl, used.secureUrl);
    expectStatus(assert, await admin('DELETE', `/uploads/assets/${unused._id}`), 200);
    assert.ok(cloudinary.destroyed().includes('parisutra-test/laces/bimg-7-unused'));
    assert.ok(!cloudinary.destroyed().includes('parisutra-test/laces/bimg-7-used'));
    assert.deepEqual(cloudinary.calls.filter((c) => c.type === 'unexpected'), [], 'only mocked Cloudinary calls');
  });
});
