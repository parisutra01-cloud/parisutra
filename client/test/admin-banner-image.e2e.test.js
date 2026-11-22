// Browser tests for banner images (QA-02, Phase B2): an uploaded or entered image reaches the save payload,
// MongoDB, the admin list and the storefront; failures are visible; QA-01 versioning still applies.
// Real headless Chrome + Vite + the real API on an isolated MongoDB. Cloudinary is mocked on both sides
// (same as admin-products.e2e): the browser's direct upload is answered inside Chrome, and the API's
// verification/deletion calls go to a local mock (server/test/helpers/cloudinaryMock.js).
import { describe, test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestContext, freePort } from '../../server/test/helpers/harness.js';
import { startCloudinaryMock } from '../../server/test/helpers/cloudinaryMock.js';
import { launchBrowser, startViteDevServer, findChrome } from './helpers/browser.js';

const CLIENT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PNG = path.join(os.tmpdir(), `parisutra-banner-e2e-${process.pid}.png`);
writeFileSync(PNG, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));

const vitePort = await freePort();
const chromeMissing = findChrome() ? false : 'Chrome/Chromium not found (set CHROME_BIN to run browser tests).';
const cloudinary = chromeMissing ? null : await startCloudinaryMock();
const ctx = chromeMissing
  ? { skipReason: chromeMissing, close: async () => {} }
  : await createTestContext(import.meta.url, { extraEnv: { ...cloudinary.env, CORS_ORIGINS: `http://127.0.0.1:${vitePort}` } });

let browser; let vite; let page; let fx; let origin;
let uploadCount = 0;
let uploadFails = false;
const uploaded = []; // secure URLs returned by the mocked direct upload, in order

after(async () => {
  await page?.close();
  await browser?.close();
  await vite?.close();
  await ctx.close();
  await cloudinary?.close();
  rmSync(PNG, { force: true });
});

const js = JSON.stringify;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitUntil = async (fn, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(50); } return false; };
const stored = (id) => ctx.models.Banner.findById(id).lean();
const createBanner = async (fields) => {
  const res = await ctx.request('POST', '/cms/banners', { token: fx.tokens.admin, body: { imageUrl: '/images/product-2.jpg', ...fields } });
  assert.equal(res.status, 201);
  return res.body.item;
};

const urlField = "document.querySelector('input[placeholder=\"Image URL\"]')";
const titleField = "document.querySelector('form input[required]')";
const setInput = (selector, value) => page.evaluate(`(() => { const el = ${selector};
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${js(value)});
  el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const clickButton = (text) => page.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === ${js(text)}); if (!b) return false; b.click(); return true; })()`);
const clickEdit = (title) => page.evaluate(`(() => {
  const row = [...document.querySelectorAll('tbody tr')].find((r) => [...r.cells].some((c) => c.textContent === ${js(title)}));
  [...row.querySelectorAll('button')].find((b) => b.textContent === 'Edit').click(); return true; })()`);
const mainText = () => page.evaluate("document.querySelector('main').innerText");

async function openPage() {
  await page.goto(`${origin}/admin/content/banners`);
  assert.ok(await page.waitFor("[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Add banner')"));
  // Record every banner save the page sends, to check the payload itself.
  await page.evaluate(`(() => { window.__bannerSaves = []; const orig = window.fetch;
    window.fetch = (url, opts = {}) => { if (/\\/cms\\/banners/.test(String(url)) && /PUT|POST/.test(opts.method || '')) window.__bannerSaves.push({ method: opts.method, url: String(url), body: JSON.parse(opts.body || '{}') });
      return orig(url, opts); }; })()`);
}
const lastSave = () => page.evaluate('window.__bannerSaves.at(-1)');

/** Picks the image category and uploads the test PNG through the real upload field. Returns the new URL. */
async function uploadImage() {
  await page.waitFor("!!document.querySelector('form') && !!document.querySelector('input[type=file]')");
  await page.evaluate(`(() => { const s = [...document.querySelectorAll('select')].find((x) => [...x.options].some((o) => o.textContent === 'Laces'));
    const proto = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    proto.set.call(s, ${js(String(fx.laces._id))}); s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await page.waitFor("!document.querySelector('input[type=file]').disabled");
  const before = uploaded.length;
  await page.setFiles('input[type=file]', [PNG]);
  if (!uploadFails) {
    assert.ok(await waitUntil(() => uploaded.length > before), 'mocked upload received');
    assert.ok(await page.waitFor(`${urlField}?.value === ${js(uploaded.at(-1))}`), 'uploaded URL is in the editor');
    return uploaded.at(-1);
  }
  return null;
}

describe('Banner images (QA-02)', { skip: ctx.skipReason }, () => {
  before(async () => {
    fx = await ctx.seed();
    vite = await startViteDevServer({ clientDir: CLIENT_DIR, port: vitePort, apiBase: ctx.base });
    origin = vite.origin;
    browser = await launchBrowser();
    page = await browser.newPage();
    page.mock('POST', /^https:\/\/api\.cloudinary\.com\/v1_1\/[^/]+\/image\/upload$/, () => {
      if (uploadFails) return { status: 400, body: { error: { message: 'Invalid image file' } } };
      uploadCount += 1;
      const r = cloudinary.addResource(`parisutra-test/laces/banner-e2e-${uploadCount}`, { tags: ['cat_laces'] });
      uploaded.push(r.secure_url);
      return { status: 200, body: { public_id: r.public_id, secure_url: r.secure_url, format: r.format, bytes: r.bytes } };
    });
    await page.goto(`${origin}/favicon.svg`);
    await page.evaluate(`localStorage.setItem('arc_token', ${js(fx.tokens.admin)})`);
  });
  beforeEach(() => { uploadFails = false; });

  test('IMG-E2E-01 upload on an existing banner → editor state → payload → MongoDB → admin reload → storefront', async () => {
    const b = await createBanner({ title: 'Hero-Upload', status: 'published', placement: 'homepage-hero', sortOrder: -50 });
    await openPage();
    await page.waitFor("[...document.querySelectorAll('td')].some((t) => t.textContent === 'Hero-Upload')");
    await clickEdit('Hero-Upload');
    const url = await uploadImage();
    assert.match(await mainText(), /Image uploaded to this category\./);
    assert.equal(await page.evaluate(`document.querySelector('form')?.previousElementSibling ? !!document.querySelector('img[src=${js(url)}]') : !!document.querySelector('img[src=${js(url)}]')`), true, 'preview shows the upload');

    assert.ok(await clickButton('Save'));
    assert.ok(await page.waitFor(`!${titleField}`), 'saved');
    const save = await lastSave();
    assert.equal(save.method, 'PUT');
    assert.equal(save.body.imageUrl, url, 'the uploaded URL is in the update payload');
    assert.equal(save.body._id, String(b._id), 'payload keeps the banner id (QA-01)');
    assert.equal(save.body.__v, 0, 'payload keeps the loaded version (QA-01)');

    const doc = await stored(b._id);
    assert.equal(doc.imageUrl, url, 'persisted in MongoDB');
    assert.equal(doc.__v, 1, 'version incremented (QA-01)');

    await openPage();
    assert.ok(await page.waitFor(`!!document.querySelector('tbody img[src=${js(url)}]')`), 'admin list shows the saved image after reload');
    await clickEdit('Hero-Upload');
    assert.ok(await page.waitFor(`${urlField}?.value === ${js(url)}`), 'reopening the banner shows the saved image');
    await clickButton('Cancel');

    const home = await ctx.request('GET', '/cms/public/homepage');
    assert.equal(home.body.heroBanners.find((h) => h.title === 'Hero-Upload')?.imageUrl, url, 'storefront data has the saved image');
  });

  test('IMG-E2E-02 a new banner created with an uploaded image stores that image (not the placeholder)', async () => {
    await openPage();
    await clickButton('Add banner');
    const url = await uploadImage();
    await setInput(titleField, 'New-With-Image');
    await clickButton('Save');
    assert.ok(await page.waitFor(`!${titleField}`));
    assert.equal((await lastSave()).body.imageUrl, url);
    const doc = await ctx.models.Banner.findOne({ title: 'New-With-Image' }).lean();
    assert.equal(doc.imageUrl, url);
  });

  test('IMG-E2E-03 a failed upload shows an error, no success message, and the banner keeps its image', async () => {
    const b = await createBanner({ title: 'Upload-Fails', imageUrl: '/images/product-3.jpg' });
    await openPage();
    await page.waitFor("[...document.querySelectorAll('td')].some((t) => t.textContent === 'Upload-Fails')");
    await clickEdit('Upload-Fails');
    uploadFails = true;
    await uploadImage();
    assert.ok(await page.waitFor("[...document.querySelectorAll('p')].some((p) => p.textContent === 'Invalid image file')"), 'upload error visible');
    assert.doesNotMatch(await mainText(), /Image uploaded to this category/);
    assert.equal(await page.evaluate(`${urlField}.value`), '/images/product-3.jpg', 'image field unchanged');
    await clickButton('Save');
    assert.ok(await page.waitFor(`!${titleField}`));
    assert.equal((await stored(b._id)).imageUrl, '/images/product-3.jpg');
  });

  test('IMG-E2E-04 an image URL typed into the field is saved too (existing alternative to uploading)', async () => {
    const b = await createBanner({ title: 'Typed-Url' });
    await openPage();
    await page.waitFor("[...document.querySelectorAll('td')].some((t) => t.textContent === 'Typed-Url')");
    await clickEdit('Typed-Url');
    await page.waitFor(`!!${urlField}`);
    await setInput(urlField, '/images/product-7.jpg');
    await clickButton('Save');
    assert.ok(await page.waitFor(`!${titleField}`));
    assert.equal((await stored(b._id)).imageUrl, '/images/product-7.jpg');
  });

  test('IMG-E2E-05 a failed save is reported, keeps the new image in the editor, and a retry saves it', async () => {
    const b = await createBanner({ title: 'Save-Fails' });
    await openPage();
    await page.waitFor("[...document.querySelectorAll('td')].some((t) => t.textContent === 'Save-Fails')");
    await clickEdit('Save-Fails');
    const url = await uploadImage();
    page.mock('PUT', /\/cms\/banners\//, () => ({ status: 500, body: { message: 'Server error' } }));
    try {
      await clickButton('Save');
      assert.ok(await page.waitFor("document.querySelector('[data-testid=\"banner-save-error\"]')?.textContent === 'Server error'"));
      assert.equal(await page.evaluate(`!!${titleField}`), true, 'editor still open (no false success)');
      assert.equal(await page.evaluate(`${urlField}.value`), url, 'the uploaded image is not discarded');
      assert.equal((await stored(b._id)).imageUrl, '/images/product-2.jpg', 'nothing saved yet');
    } finally {
      page.mocks.splice(page.mocks.findIndex((m) => m.method === 'PUT'), 1);
    }
    await clickButton('Save');
    assert.ok(await page.waitFor(`!${titleField}`));
    assert.equal((await stored(b._id)).imageUrl, url, 'retry persists the image');
  });

  test('IMG-E2E-06 stale image update → 409; the newer banner is kept; the unsaved image is offered back explicitly', async () => {
    const b = await createBanner({ title: 'Image-Conflict', subtitle: 'Original' });
    await openPage();
    await page.waitFor("[...document.querySelectorAll('td')].some((t) => t.textContent === 'Image-Conflict')");
    await clickEdit('Image-Conflict');
    const url = await uploadImage();
    const other = await ctx.request('PUT', `/cms/banners/${b._id}`, { token: fx.tokens.admin, body: { __v: 0, subtitle: 'Other admin', imageUrl: '/images/product-9.jpg' } });
    assert.equal(other.status, 200);

    await clickButton('Save');
    assert.ok(await page.waitFor("!!document.querySelector('[data-testid=\"banner-conflict\"]')"));
    assert.equal((await lastSave()).body.imageUrl, url, 'the stale request did carry the new image');
    const kept = await stored(b._id);
    assert.deepEqual({ imageUrl: kept.imageUrl, subtitle: kept.subtitle, __v: kept.__v }, { imageUrl: '/images/product-9.jpg', subtitle: 'Other admin', __v: 1 }, 'newer banner not overwritten');
    assert.match(await page.evaluate("document.querySelector('[data-testid=\"banner-conflict\"]').innerText"), /image/i, 'conflict mentions the unsaved image');

    await page.evaluate("document.querySelector('[data-testid=\"banner-conflict-reload\"]').click()");
    assert.ok(await page.waitFor(`${urlField}?.value === '/images/product-9.jpg'`), 'reload shows the latest image, not the unsaved one');
    assert.ok(await page.waitFor("!!document.querySelector('[data-testid=\"banner-unsaved-image-use\"]')"), 'unsaved image offered');
    await page.evaluate("document.querySelector('[data-testid=\"banner-unsaved-image-use\"]').click()");
    assert.ok(await page.waitFor(`${urlField}?.value === ${js(url)}`));
    await clickButton('Save');
    assert.ok(await page.waitFor(`!${titleField}`));
    const final = await stored(b._id);
    assert.deepEqual({ imageUrl: final.imageUrl, subtitle: final.subtitle, __v: final.__v }, { imageUrl: url, subtitle: 'Other admin', __v: 2 });
  });

  test('IMG-E2E-07 a banner without an image (legacy data) can still be opened and saved', async () => {
    const { insertedId } = await ctx.mongoose.connection.db.collection('banners').insertOne({ title: 'No-Image', placement: 'homepage-hero', status: 'draft', sortOrder: 0, ctaLabel: 'Shop', ctaLink: '/' });
    await openPage();
    await page.waitFor("[...document.querySelectorAll('td')].some((t) => t.textContent === 'No-Image')");
    await clickEdit('No-Image');
    await page.waitFor(`!!${titleField}`);
    await setInput(titleField, 'No-Image (edited)');
    await clickButton('Save');
    assert.ok(await page.waitFor(`!${titleField}`));
    const doc = await stored(insertedId);
    assert.equal(doc.title, 'No-Image (edited)');
    assert.equal(doc.imageUrl, undefined, 'no image invented');
  });

  test('IMG-E2E-09 an upload that finishes after switching to another banner is not applied to it', async () => {
    const a = await createBanner({ title: 'Slow-A' });
    const b = await createBanner({ title: 'Switch-B', imageUrl: '/images/product-5.jpg' });
    await openPage();
    await page.waitFor("[...document.querySelectorAll('td')].some((t) => t.textContent === 'Switch-B')");
    await clickEdit('Slow-A');
    await page.waitFor("!!document.querySelector('input[type=file]')");
    page.hold(/\/api\/uploads\/assets$/, 1500); // the upload registration answers late
    try {
      await page.evaluate(`(() => { const s = [...document.querySelectorAll('select')].find((x) => [...x.options].some((o) => o.textContent === 'Laces'));
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${js(String(fx.laces._id))});
        s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await page.waitFor("!document.querySelector('input[type=file]').disabled");
      const before = uploaded.length;
      await page.setFiles('input[type=file]', [PNG]);
      assert.ok(await waitUntil(() => uploaded.length > before));
      await clickEdit('Switch-B'); // switch while the upload is still being registered
      await sleep(2000);
      assert.equal(await page.evaluate(`${urlField}.value`), '/images/product-5.jpg', 'B\'s image field untouched by A\'s late upload');
    } finally {
      page.clearHolds();
    }
    await setInput(titleField, 'Switch-B (edited)');
    await clickButton('Save');
    assert.ok(await page.waitFor(`!${titleField}`));
    assert.equal((await stored(b._id)).imageUrl, '/images/product-5.jpg');
    assert.equal((await stored(a._id)).imageUrl, '/images/product-2.jpg');
  });

  test('IMG-E2E-08 orphan uploads: a replaced or cancelled upload is discarded; the saved image is kept', async () => {
    const b = await createBanner({ title: 'Orphans' });
    await openPage();
    await page.waitFor("[...document.querySelectorAll('td')].some((t) => t.textContent === 'Orphans')");
    await clickEdit('Orphans');
    const first = await uploadImage();
    const second = await uploadImage();
    await clickButton('Save');
    assert.ok(await page.waitFor(`!${titleField}`));
    assert.equal((await stored(b._id)).imageUrl, second);
    const Asset = ctx.mongoose.connection.db.collection('mediaassets');
    assert.ok(await waitUntil(async () => !(await Asset.findOne({ secureUrl: first }))), 'replaced upload removed from the media library');
    assert.ok(await Asset.findOne({ secureUrl: second }), 'saved image kept');
    assert.ok(cloudinary.destroyed().some((id) => first.includes(id)), 'replaced upload destroyed in (mock) Cloudinary');

    await clickEdit('Orphans');
    const third = await uploadImage();
    await clickButton('Cancel');
    assert.ok(await waitUntil(async () => !(await Asset.findOne({ secureUrl: third }))), 'cancelled upload removed');
    assert.equal((await stored(b._id)).imageUrl, second, 'cancel leaves the saved image alone');
    assert.ok(await Asset.findOne({ secureUrl: second }));
  });
});
