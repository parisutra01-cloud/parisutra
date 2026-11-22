// Browser tests for QA-13 (Phase B4): loading, error and duplicate-request handling for the Banners and
// Contact messages admin pages. Real headless Chrome + Vite + the real API on an isolated MongoDB.
// Failures and slow responses are simulated inside Chrome (page.mock / page.hold); every request the
// page sends is counted by a fetch wrapper installed before the app loads.
import { describe, test, before, after, afterEach } from 'node:test';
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stored = (id) => ctx.models.Banner.findById(id).lean();
const createBanner = async (fields) => {
  const res = await ctx.request('POST', '/cms/banners', { token: fx.tokens.admin, body: { imageUrl: '/images/product-2.jpg', ...fields } });
  assert.equal(res.status, 201);
  return res.body.item;
};

const titleField = "document.querySelector('form input[required]')";
const setTitle = (v) => page.evaluate(`(() => { const el = ${titleField};
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${js(v)});
  el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
const rowFor = (title) => `[...document.querySelectorAll('tbody tr')].find((r) => [...r.cells].some((c) => c.textContent === ${js(title)}))`;
const clickRowButton = (title, label) => page.evaluate(`(() => { const row = ${rowFor(title)};
  const b = [...row.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith(${js(label)})); b.click(); return true; })()`);
const saveButton = "[...document.querySelectorAll('form button[type=submit]')][0]";
const requests = (method, re) => page.evaluate(`window.__reqs.filter((r) => r.method === ${js(method)} && new RegExp(${js(re)}).test(r.url)).length`);
const text = (testid) => page.evaluate(`document.querySelector('[data-testid=${js(testid)}]')?.innerText ?? null`);

async function openBanners() {
  await page.goto(`${origin}/admin/content/banners`);
  assert.ok(await page.waitFor("[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Add banner')"));
}

describe('Banner and contact message reliability (QA-13)', { skip: ctx.skipReason }, () => {
  before(async () => {
    fx = await ctx.seed();
    vite = await startViteDevServer({ clientDir: CLIENT_DIR, port: vitePort, apiBase: ctx.base });
    origin = vite.origin;
    browser = await launchBrowser();
    page = await browser.newPage();
    // Count every API request and auto-accept the native delete confirmation (unless a test says otherwise).
    await page.cdp('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => { window.__reqs = []; window.__confirmAnswer = true; window.confirm = () => window.__confirmAnswer;
        const orig = window.fetch; window.fetch = (url, opts = {}) => { window.__reqs.push({ method: (opts.method || 'GET').toUpperCase(), url: String(url) }); return orig(url, opts); }; })()`,
    });
    await page.goto(`${origin}/favicon.svg`);
    await page.evaluate(`localStorage.setItem('arc_token', ${js(fx.tokens.admin)})`);
  });
  afterEach(() => { page.clearMocks(); page.clearHolds(); });

  // ── Banner list ───────────────────────────────────────────────────────────────────────────
  test('B13-01 banner list: a loading state while pending, cleared afterwards', async () => {
    await createBanner({ title: 'Listed-Banner' });
    page.hold(/\/api\/cms\/banners$/, 800);
    await page.goto(`${origin}/admin/content/banners`);
    assert.ok(await page.waitFor("!!document.querySelector('[data-testid=\"banners-loading\"]')"), 'loading shown');
    assert.ok(await page.waitFor(`!!(${rowFor('Listed-Banner')})`, { timeout: 5000 }), 'list shown');
    assert.equal(await text('banners-loading'), null, 'loading cleared');
  });

  test('B13-02 banner list: a failed load shows an error with Try again (not an empty list); retry recovers', async () => {
    page.mock('GET', /\/api\/cms\/banners$/, () => ({ status: 500, body: { message: 'Server error' } }));
    page.resetLogs();
    await page.goto(`${origin}/admin/content/banners`);
    assert.ok(await page.waitFor("!!document.querySelector('[data-testid=\"banners-error\"]')"), 'error shown');
    assert.match(await text('banners-error'), /Server error/);
    assert.equal(await page.evaluate("document.querySelectorAll('tbody tr').length"), 0);
    assert.deepEqual(page.exceptions, [], 'no uncaught errors');
    page.clearMocks();
    await page.evaluate("document.querySelector('[data-testid=\"banners-retry\"]').click()");
    assert.ok(await page.waitFor(`!!(${rowFor('Listed-Banner')})`), 'retry loads the list');
    assert.equal(await text('banners-error'), null);
  });

  test('B13-03 a failed image-category load is reported (not silently empty)', async () => {
    page.mock('GET', /\/api\/categories$/, () => ({ status: 503, body: { message: 'Service temporarily unavailable' } }));
    await openBanners();
    await page.evaluate("[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Add banner').click()");
    assert.ok(await page.waitFor("!!document.querySelector('[data-testid=\"banner-categories-error\"]')"));
    assert.match(await text('banner-categories-error'), /image categories/i);
  });

  // ── Banner save ───────────────────────────────────────────────────────────────────────────
  test('B13-04 save: "Saving…" and disabled while pending; success shown only after the server confirms', async () => {
    const b = await createBanner({ title: 'Save-Me' });
    await openBanners();
    await page.waitFor(`!!(${rowFor('Save-Me')})`);
    await clickRowButton('Save-Me', 'Edit');
    await page.waitFor(`!!${titleField}`);
    await setTitle('Saved-Title');
    page.hold(/\/api\/cms\/banners\/[a-f0-9]{24}$/, 800);
    await page.evaluate(`${saveButton}.click()`);
    assert.ok(await page.waitFor(`${saveButton}?.disabled === true && ${saveButton}.textContent.trim() === 'Saving…'`), 'pending state');
    assert.equal(await text('banners-success'), null, 'no success before the server answers');
    assert.ok(await page.waitFor(`!${titleField}`, { timeout: 5000 }), 'editor closes after success');
    assert.match(await text('banners-success'), /saved/i);
    assert.equal((await stored(b._id)).title, 'Saved-Title');
  });

  test('B13-05 save: a failure shows the error, keeps the typed changes, re-enables Save, and shows no success', async () => {
    const b = await createBanner({ title: 'Fail-Save' });
    await openBanners();
    await page.waitFor(`!!(${rowFor('Fail-Save')})`);
    await clickRowButton('Fail-Save', 'Edit');
    await page.waitFor(`!!${titleField}`);
    await setTitle('My unsaved typing');
    page.mock('PUT', /\/api\/cms\/banners\//, () => ({ status: 500, body: { message: 'Server error' } }));
    await page.evaluate(`${saveButton}.click()`);
    assert.ok(await page.waitFor("document.querySelector('[data-testid=\"banner-save-error\"]')?.textContent === 'Server error'"));
    assert.equal(await page.evaluate(`${titleField}.value`), 'My unsaved typing', 'editor contents kept');
    assert.equal(await page.evaluate(`${saveButton}.disabled`), false, 'Save usable again');
    assert.equal(await page.evaluate(`${saveButton}.textContent.trim()`), 'Save');
    assert.equal(await text('banners-success'), null);
    assert.equal((await stored(b._id)).title, 'Fail-Save');
  });

  test('B13-06 save (edit): rapid repeated clicks send one request, and no false conflict appears', async () => {
    const b = await createBanner({ title: 'Double-Edit' });
    await openBanners();
    await page.waitFor(`!!(${rowFor('Double-Edit')})`);
    await clickRowButton('Double-Edit', 'Edit');
    await page.waitFor(`!!${titleField}`);
    await setTitle('Double-Edit (saved once)');
    page.hold(/\/api\/cms\/banners\/[a-f0-9]{24}$/, 600);
    const before = await requests('PUT', '/api/cms/banners/');
    await page.evaluate(`(() => { const f = document.querySelector('form'); for (let i = 0; i < 4; i += 1) f.requestSubmit(); })()`);
    assert.ok(await page.waitFor(`!${titleField}`, { timeout: 5000 }));
    assert.equal(await requests('PUT', '/api/cms/banners/') - before, 1, 'exactly one PUT');
    assert.equal(await text('banner-conflict'), null, 'no false conflict');
    assert.equal((await stored(b._id)).__v, 1);
  });

  test('B13-07 save (new): rapid repeated clicks create exactly one banner', async () => {
    await openBanners();
    await page.evaluate("[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Add banner').click()");
    await page.waitFor(`!!${titleField}`);
    await setTitle('Created-Once');
    page.hold(/\/api\/cms\/banners$/, 600);
    const before = await requests('POST', '/api/cms/banners$');
    await page.evaluate(`(() => { const f = document.querySelector('form'); for (let i = 0; i < 4; i += 1) f.requestSubmit(); })()`);
    assert.ok(await page.waitFor(`!${titleField}`, { timeout: 5000 }));
    assert.equal(await requests('POST', '/api/cms/banners$') - before, 1, 'exactly one POST');
    assert.equal(await ctx.models.Banner.countDocuments({ title: 'Created-Once' }), 1);
  });

  // ── Banner delete ─────────────────────────────────────────────────────────────────────────
  test('B13-08 delete: a failure shows an error, keeps the banner listed, and re-enables Delete', async () => {
    const b = await createBanner({ title: 'Keep-On-Failure' });
    await openBanners();
    await page.waitFor(`!!(${rowFor('Keep-On-Failure')})`);
    page.mock('DELETE', /\/api\/cms\/banners\//, () => ({ status: 500, body: { message: 'Server error' } }));
    await clickRowButton('Keep-On-Failure', 'Delete');
    assert.ok(await page.waitFor("!!document.querySelector('[data-testid=\"banners-error\"]')"));
    assert.match(await text('banners-error'), /Server error/);
    assert.ok(await page.evaluate(`!!(${rowFor('Keep-On-Failure')})`), 'still listed');
    assert.equal(await page.evaluate(`[...(${rowFor('Keep-On-Failure')}).querySelectorAll('button')].find((x) => x.textContent.trim() === 'Delete').disabled`), false);
    assert.equal(await text('banners-success'), null);
    assert.ok(await stored(b._id));
  });

  test('B13-09 delete: repeated clicks send one request; the row goes only after the server confirms', async () => {
    const b = await createBanner({ title: 'Delete-Once' });
    await openBanners();
    await page.waitFor(`!!(${rowFor('Delete-Once')})`);
    page.hold(/\/api\/cms\/banners\/[a-f0-9]{24}$/, 800);
    const before = await requests('DELETE', '/api/cms/banners/');
    // Three clicks in one turn of the event loop (a true double-click race), then one more after re-render.
    await page.evaluate(`(() => { const b = [...(${rowFor('Delete-Once')}).querySelectorAll('button')].find((x) => x.textContent.trim() === 'Delete');
      for (let i = 0; i < 3; i += 1) b.click(); })()`);
    await clickRowButton('Delete-Once', 'Delet');
    assert.ok(await page.waitFor(`(${rowFor('Delete-Once')})?.innerText.includes('Deleting…')`), 'pending state');
    assert.ok(await page.evaluate(`!!(${rowFor('Delete-Once')})`), 'still listed while the server has not confirmed');
    assert.equal(await text('banners-success'), null);
    assert.ok(await page.waitFor(`!(${rowFor('Delete-Once')})`, { timeout: 5000 }), 'removed after confirmation');
    assert.equal(await requests('DELETE', '/api/cms/banners/') - before, 1, 'exactly one DELETE');
    assert.match(await text('banners-success'), /deleted/i);
    assert.equal(await stored(b._id), null);
  });

  test('B13-10 delete: cancelling the confirmation sends nothing', async () => {
    const b = await createBanner({ title: 'Not-Confirmed' });
    await openBanners();
    await page.waitFor(`!!(${rowFor('Not-Confirmed')})`);
    await page.evaluate('window.__confirmAnswer = false');
    const before = await requests('DELETE', '/api/cms/banners/');
    await clickRowButton('Not-Confirmed', 'Delete');
    await sleep(300);
    assert.equal(await requests('DELETE', '/api/cms/banners/') - before, 0);
    assert.ok(await stored(b._id));
    await page.evaluate('window.__confirmAnswer = true');
  });

  test('B13-11 QA-01 recovery: a failed "Reload latest version" is reported and the conflict notice stays', async () => {
    const c = await createBanner({ title: 'Reload-Fails' });
    await openBanners();
    await page.waitFor(`!!(${rowFor('Reload-Fails')})`);
    await clickRowButton('Reload-Fails', 'Edit');
    await page.waitFor(`!!${titleField}`);
    await ctx.request('PUT', `/cms/banners/${c._id}`, { token: fx.tokens.admin, body: { __v: 0, title: 'Changed elsewhere' } });
    await page.evaluate(`${saveButton}.click()`);
    assert.ok(await page.waitFor("!!document.querySelector('[data-testid=\"banner-conflict\"]')"));
    page.mock('GET', /\/api\/cms\/banners$/, () => ({ status: 503, body: { message: 'Service temporarily unavailable' } }));
    page.resetLogs();
    await page.evaluate("document.querySelector('[data-testid=\"banner-conflict-reload\"]').click()");
    assert.ok(await page.waitFor("/Service temporarily unavailable/.test(document.querySelector('[data-testid=\"banner-conflict\"]')?.innerText || '')"), 'error shown in the conflict notice');
    assert.equal(await page.evaluate(`!!${titleField}`), false, 'no stale editor reopened');
    assert.deepEqual(page.exceptions, []);
    page.clearMocks();
    await page.evaluate("document.querySelector('[data-testid=\"banner-conflict-reload\"]').click()");
    assert.ok(await page.waitFor(`${titleField}?.value === 'Changed elsewhere'`), 'retrying the reload works');
    await page.evaluate("[...document.querySelectorAll('form button')].find((b) => b.textContent.trim() === 'Cancel').click()");
  });

  // ── Contact messages ──────────────────────────────────────────────────────────────────────
  test('C13-01 messages list: loading while pending, then the real messages', async () => {
    await ctx.request('POST', '/contact', { body: { name: 'Visitor One', email: 'v1@parisutra.test', subject: 'Hello', message: 'First message' } });
    page.hold(/\/api\/contact$/, 800);
    await page.goto(`${origin}/admin/content/messages`);
    assert.ok(await page.waitFor("!!document.querySelector('[data-testid=\"messages-loading\"]')"), 'loading shown');
    assert.ok(await page.waitFor("/First message/.test(document.querySelector('main').innerText)", { timeout: 5000 }));
    assert.equal(await text('messages-loading'), null, 'loading cleared');
  });

  test('C13-02 messages list: a failure shows an error (not "No messages yet"); loading clears; retry recovers', async () => {
    page.mock('GET', /\/api\/contact$/, () => ({ status: 503, body: { message: 'Service temporarily unavailable' } }));
    page.resetLogs();
    await page.goto(`${origin}/admin/content/messages`);
    assert.ok(await page.waitFor("!!document.querySelector('[data-testid=\"messages-error\"]')"));
    assert.match(await text('messages-error'), /Service temporarily unavailable/);
    assert.doesNotMatch(await page.evaluate("document.querySelector('main').innerText"), /No messages yet/);
    assert.equal(await text('messages-loading'), null);
    assert.deepEqual(page.exceptions, []);
    page.clearMocks();
    await page.evaluate("document.querySelector('[data-testid=\"messages-retry\"]').click()");
    assert.ok(await page.waitFor("/First message/.test(document.querySelector('main').innerText)"));
    assert.equal(await text('messages-error'), null);
  });

  test('C13-03 messages retry: clicks fired together send one request (the request is held, so it is in flight)', async () => {
    page.mock('GET', /\/api\/contact$/, () => ({ status: 500, body: { message: 'Server error' } }));
    await page.goto(`${origin}/admin/content/messages`);
    assert.ok(await page.waitFor("!!document.querySelector('[data-testid=\"messages-retry\"]')"));
    page.clearMocks();
    page.hold(/\/api\/contact$/, 600); // the real request answers late
    const before = await requests('GET', '/api/contact$');
    // Four clicks in one turn of the event loop (before React re-renders): a true double-click race.
    await page.evaluate("(() => { const b = document.querySelector('[data-testid=\"messages-retry\"]'); for (let i = 0; i < 4; i += 1) b.click(); })()");
    assert.ok(await page.waitFor("/First message/.test(document.querySelector('main').innerText)", { timeout: 5000 }));
    assert.equal(await requests('GET', '/api/contact$') - before, 1, 'one request');
    assert.equal(await text('messages-loading'), null, 'loading cleared after success');
  });

  test('C13-03b a failed retry keeps the error state (no empty list), clears loading and re-enables Try again', async () => {
    page.mock('GET', /\/api\/contact$/, () => ({ status: 500, body: { message: 'Server error' } }));
    await page.goto(`${origin}/admin/content/messages`);
    assert.ok(await page.waitFor("!!document.querySelector('[data-testid=\"messages-retry\"]')"));
    await page.evaluate("document.querySelector('[data-testid=\"messages-retry\"]').click()");
    await sleep(300);
    assert.match(await text('messages-error'), /Server error/, 'still an error, not an empty list');
    assert.doesNotMatch(await page.evaluate("document.querySelector('main').innerText"), /No messages yet/);
    assert.equal(await text('messages-loading'), null);
    assert.equal(await page.evaluate("document.querySelector('[data-testid=\"messages-retry\"]').disabled"), false, 'retry usable again');
  });

  test('C13-04 an empty inbox still says "No messages yet" (only after a successful load)', async () => {
    await ctx.mongoose.connection.db.collection('contactmessages').deleteMany({});
    await page.goto(`${origin}/admin/content/messages`);
    assert.ok(await page.waitFor("/No messages yet/.test(document.querySelector('main').innerText)"));
    assert.equal(await text('messages-error'), null);
  });

  test('C13-05 QA-12 still applies on these pages: a transient session-check failure keeps the token', async () => {
    page.mock('GET', /\/api\/auth\/me$/, () => ({ status: 503, body: { message: 'Service temporarily unavailable' } }));
    await page.goto(`${origin}/admin/content/messages`);
    assert.ok(await page.waitFor("!!document.querySelector('[data-testid=\"session-unavailable\"]')"));
    assert.equal(await page.evaluate("localStorage.getItem('arc_token')"), fx.tokens.admin);
  });
});
