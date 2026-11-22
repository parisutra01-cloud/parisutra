// Browser tests for the Banners editor (QA-01, Phase B1): the editor always edits the banner it shows,
// and a save made from an out-of-date version is refused visibly instead of overwriting newer data.
// Real headless Chrome + Vite dev server + the real API on an isolated MongoDB (server/test harness).
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestContext, freePort } from '../../server/test/helpers/harness.js';
import { launchBrowser, startViteDevServer, findChrome } from './helpers/browser.js';

const CLIENT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const vitePort = await freePort();
const chromeMissing = findChrome() ? false : 'Chrome/Chromium not found (set CHROME_BIN to run browser tests).';
const ctx = chromeMissing
  ? { skipReason: chromeMissing, close: async () => {} }
  : await createTestContext(import.meta.url, { extraEnv: { CORS_ORIGINS: `http://127.0.0.1:${vitePort}` } });

let browser; let vite; let page; let fx; let origin;
after(async () => {
  await page?.close();
  await browser?.close();
  await vite?.close();
  await ctx.close();
});

const js = JSON.stringify;
const stored = async (id) => ctx.models.Banner.findById(id).lean();
const createBanner = async (fields) => {
  const res = await ctx.request('POST', '/cms/banners', { token: fx.tokens.admin, body: { imageUrl: '/images/product-2.jpg', ...fields } });
  assert.equal(res.status, 201);
  return res.body.item;
};

async function openPage() {
  await page.goto(`${origin}/admin/content/banners`);
  assert.ok(await page.waitFor("[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Add banner')"), 'banners page rendered');
}
const waitForRow = (title) => page.waitFor(`[...document.querySelectorAll('tbody td')].some((td) => td.textContent === ${js(title)})`);
const clickEdit = (title) => page.evaluate(`(() => {
  const row = [...document.querySelectorAll('tbody tr')].find((r) => [...r.cells].some((c) => c.textContent === ${js(title)}));
  [...row.querySelectorAll('button')].find((b) => b.textContent === 'Edit').click(); return true; })()`);
const clickButton = (text) => page.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === ${js(text)}); if (!b) return false; b.click(); return true; })()`);
const titleField = "document.querySelector('form input[required]')";
const formState = () => page.evaluate(`({ open: !!${titleField}, heading: document.querySelector('form h3')?.textContent, title: ${titleField}?.value })`);
const typeTitle = (value) => page.evaluate(`(() => { const el = ${titleField};
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${js(value)});
  el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const settle = () => new Promise((r) => setTimeout(r, 300));

describe('Banners editor (QA-01)', { skip: ctx.skipReason }, () => {
  before(async () => {
    fx = await ctx.seed();
    vite = await startViteDevServer({ clientDir: CLIENT_DIR, port: vitePort, apiBase: ctx.base });
    origin = vite.origin;
    browser = await launchBrowser();
    page = await browser.newPage();
    await page.goto(`${origin}/favicon.svg`);
    await page.evaluate(`localStorage.setItem('arc_token', ${js(fx.tokens.admin)})`);
  });

  test('BAN-E2E-01 Add banner, then Edit an existing banner: the form shows that banner, and saving changes only the edited field', async () => {
    const live = await createBanner({ title: 'LIVE-HERO', subtitle: 'Live subtitle', ctaLink: '/category/laces', status: 'published', placement: 'homepage-hero' });
    await openPage();
    await waitForRow('LIVE-HERO');
    assert.ok(await clickButton('Add banner'));
    await settle();
    await clickEdit('LIVE-HERO');
    await settle();
    const form = await formState();
    assert.equal(form.heading, 'Edit banner');
    assert.equal(form.title, 'LIVE-HERO', 'the form shows the banner being edited, not the blank new-banner form');
    await typeTitle('LIVE-HERO (edited)');
    assert.ok(await clickButton('Save'));
    assert.ok(await page.waitFor(`!${titleField}`), 'editor closes after a successful save');
    const after = await stored(live._id);
    assert.deepEqual(
      { title: after.title, subtitle: after.subtitle, imageUrl: after.imageUrl, ctaLink: after.ctaLink, status: after.status, __v: after.__v },
      { title: 'LIVE-HERO (edited)', subtitle: 'Live subtitle', imageUrl: live.imageUrl, ctaLink: '/category/laces', status: 'published', __v: 1 },
    );
    const home = await ctx.request('GET', '/cms/public/homepage');
    assert.ok(home.body.heroBanners.some((b) => b.title === 'LIVE-HERO (edited)'), 'still live on the storefront');
  });

  test('BAN-E2E-02 Edit A, then Edit B: the form shows B, and saving changes B only', async () => {
    const a = await createBanner({ title: 'Banner-A', status: 'draft' });
    const b = await createBanner({ title: 'Banner-B', status: 'published', subtitle: 'B subtitle' });
    await openPage();
    await waitForRow('Banner-B');
    await clickEdit('Banner-A');
    await settle();
    await clickEdit('Banner-B');
    await settle();
    assert.equal((await formState()).title, 'Banner-B');
    await typeTitle('Banner-B (edited)');
    await clickButton('Save');
    assert.ok(await page.waitFor(`!${titleField}`));
    assert.equal((await stored(b._id)).title, 'Banner-B (edited)');
    assert.equal((await stored(b._id)).subtitle, 'B subtitle');
    const aAfter = await stored(a._id);
    assert.deepEqual({ title: aAfter.title, status: aAfter.status, __v: aAfter.__v }, { title: 'Banner-A', status: 'draft', __v: 0 });
  });

  test('BAN-E2E-03 another admin saved first: the conflict is shown, nothing is overwritten, and the admin must reload before saving', async () => {
    const c = await createBanner({ title: 'Shared-Banner', status: 'published', subtitle: 'Original' });
    await openPage();
    await waitForRow('Shared-Banner');
    await clickEdit('Shared-Banner');
    await settle();
    // Meanwhile another admin saves the same banner.
    const other = await ctx.request('PUT', `/cms/banners/${c._id}`, { token: fx.tokens.admin, body: { __v: 0, title: 'Other admin title', subtitle: 'Other admin subtitle' } });
    assert.equal(other.status, 200);

    await typeTitle('My stale edit');
    await clickButton('Save');
    assert.ok(await page.waitFor("!!document.querySelector('[data-testid=\"banner-conflict\"]')"), 'conflict message shown');
    const alert = await page.evaluate("document.querySelector('[data-testid=\"banner-conflict\"]').innerText");
    assert.match(alert, /changed after you opened it/);
    assert.match(alert, /not saved/);
    assert.equal((await formState()).open, false, 'the stale form is closed, so it can\'t be saved again');
    const afterConflict = await stored(c._id);
    assert.deepEqual({ title: afterConflict.title, subtitle: afterConflict.subtitle, __v: afterConflict.__v },
      { title: 'Other admin title', subtitle: 'Other admin subtitle', __v: 1 }, 'the newer data was not overwritten');

    await page.evaluate("document.querySelector('[data-testid=\"banner-conflict-reload\"]').click()");
    assert.ok(await page.waitFor(`${titleField}?.value === 'Other admin title'`), 'the editor reopens with the latest version');
    assert.equal(await page.evaluate("!!document.querySelector('[data-testid=\"banner-conflict\"]')"), false);
    await typeTitle('Edit on latest');
    await clickButton('Save');
    assert.ok(await page.waitFor(`!${titleField}`));
    const final = await stored(c._id);
    assert.deepEqual({ title: final.title, subtitle: final.subtitle, __v: final.__v }, { title: 'Edit on latest', subtitle: 'Other admin subtitle', __v: 2 });
  });

  test('BAN-E2E-04 other save failures are shown and the editor stays open (no silent failure)', async () => {
    const d = await createBanner({ title: 'Error-Banner' });
    await openPage();
    await waitForRow('Error-Banner');
    await clickEdit('Error-Banner');
    await settle();
    page.mock('PUT', /\/cms\/banners\//, () => ({ status: 500, body: { message: 'Server error' } }));
    try {
      await typeTitle('Will fail');
      await clickButton('Save');
      assert.ok(await page.waitFor("document.querySelector('[data-testid=\"banner-save-error\"]')?.textContent === 'Server error'"));
      assert.equal((await formState()).open, true);
      assert.equal((await stored(d._id)).title, 'Error-Banner');
    } finally {
      page.clearMocks();
    }
  });
});
