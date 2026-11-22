// Browser tests for session handling (QA-12, Phase B3): a temporary failure of the start-up session
// check keeps the admin signed in (token kept, retry offered); a definite rejection still signs out.
// Real headless Chrome + Vite dev server (React StrictMode on) + the real API on an isolated MongoDB.
// Transient failures are simulated inside Chrome (page.mock, or a fetch wrapper injected before the app
// loads); invalid sessions use real tokens against the real server.
import { describe, test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestContext, freePort, PASSWORDS } from '../../server/test/helpers/harness.js';
import { launchBrowser, startViteDevServer, findChrome } from './helpers/browser.js';

const CLIENT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const vitePort = await freePort();
const chromeMissing = findChrome() ? false : 'Chrome/Chromium not found (set CHROME_BIN to run browser tests).';
const ctx = chromeMissing
  ? { skipReason: chromeMissing, close: async () => {} }
  : await createTestContext(import.meta.url, { extraEnv: { CORS_ORIGINS: `http://127.0.0.1:${vitePort}` } });

let browser; let vite; let page; let fx; let origin;
const injected = [];
after(async () => {
  await page?.close();
  await browser?.close();
  await vite?.close();
  await ctx.close();
});

const js = JSON.stringify;
const ME = /\/api\/auth\/me$/;
const SHELL = "!!document.querySelector('aside a[href=\"/admin\"]')";
const PANEL = "!!document.querySelector('[data-testid=\"session-unavailable\"]')";
const token = () => page.evaluate("localStorage.getItem('arc_token')");
const pathname = () => page.evaluate('location.pathname');

async function setToken(t) {
  await page.goto(`${origin}/favicon.svg`);
  await page.evaluate(t ? `localStorage.setItem('arc_token', ${js(t)})` : "localStorage.removeItem('arc_token')");
}
/** Runs `source` in every new document before the app's own scripts (removed after each test). */
async function injectBeforeLoad(source) {
  const { identifier } = await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source });
  injected.push(identifier);
}
async function expectKeptWithRetry(t, where, messageRe) {
  assert.ok(await page.waitFor(PANEL), `${where}: retry panel shown`);
  assert.equal(await token(), t, `${where}: token kept`);
  assert.equal(await pathname(), '/admin', `${where}: not redirected to /login`);
  if (messageRe) assert.match(await page.evaluate("document.querySelector('[data-testid=\"session-unavailable\"]').innerText"), messageRe);
  assert.match(await page.evaluate("document.querySelector('[data-testid=\"session-unavailable\"]').innerText"), /still signed in/);
}

describe('Admin session handling (QA-12)', { skip: ctx.skipReason }, () => {
  before(async () => {
    fx = await ctx.seed();
    vite = await startViteDevServer({ clientDir: CLIENT_DIR, port: vitePort, apiBase: ctx.base });
    origin = vite.origin;
    browser = await launchBrowser();
    page = await browser.newPage();
  });
  afterEach(async () => {
    page.clearMocks();
    page.clearHolds();
    while (injected.length) await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: injected.pop() });
  });

  test('SES-01 a valid admin session opens the admin panel', async () => {
    await setToken(fx.tokens.admin);
    await page.goto(`${origin}/admin`);
    assert.ok(await page.waitFor(SHELL));
    assert.equal(await token(), fx.tokens.admin);
  });

  for (const [status, re] of [[403, /refused/], [429, /busy/], [500, /temporarily unavailable/], [502, /temporarily unavailable/], [503, /temporarily unavailable/]]) {
    test(`SES-02 HTTP ${status} from the session check keeps the session; Retry recovers without signing in again`, async () => {
      await setToken(fx.tokens.admin);
      page.mock('GET', ME, () => ({ status, body: { message: 'temporary' } }));
      await page.goto(`${origin}/admin`);
      await expectKeptWithRetry(fx.tokens.admin, `HTTP ${status}`, re);
      page.clearMocks();
      await page.evaluate("document.querySelector('[data-testid=\"session-retry\"]').click()");
      assert.ok(await page.waitFor(SHELL), 'admin panel after retry');
      assert.equal(await token(), fx.tokens.admin);
      await page.goto(`${origin}/admin/orders`);
      assert.ok(await page.waitFor("document.querySelectorAll('[data-testid=\"order-row\"]').length >= 0 && !!document.querySelector('main h1, main h2')"), 'a later page works');
      assert.ok(await page.waitFor(SHELL));
    });
  }

  test('SES-03 a network failure keeps the session and offers a retry', async () => {
    await setToken(fx.tokens.admin);
    await injectBeforeLoad(`(() => { const orig = window.fetch;
      window.fetch = (url, opts) => /\\/auth\\/me$/.test(String(url)) ? Promise.reject(new TypeError('Failed to fetch')) : orig(url, opts); })()`);
    await page.goto(`${origin}/admin`);
    await expectKeptWithRetry(fx.tokens.admin, 'network', /could not be reached/);
  });

  test('SES-04 a session check that times out keeps the session and offers a retry', async () => {
    await setToken(fx.tokens.admin);
    // Shorten the timeout for the test and make /auth/me hang until it is aborted.
    await injectBeforeLoad(`(() => { const t = AbortSignal.timeout.bind(AbortSignal); AbortSignal.timeout = () => t(300);
      const orig = window.fetch;
      window.fetch = (url, opts = {}) => /\\/auth\\/me$/.test(String(url))
        ? new Promise((_, reject) => opts.signal?.addEventListener('abort', () => reject(opts.signal.reason)))
        : orig(url, opts); })()`);
    await page.goto(`${origin}/admin`);
    await expectKeptWithRetry(fx.tokens.admin, 'timeout', /too long/);
  });

  test('SES-05 an expired token still ends the session and goes to login (real server 401)', async () => {
    const expired = ctx.signToken({ sub: String(fx.admin._id), role: 'admin', exp: Math.floor(Date.now() / 1000) - 60 });
    await setToken(expired);
    await page.goto(`${origin}/admin/orders`);
    assert.ok(await page.waitFor("location.pathname === '/login'"));
    assert.equal(await token(), null, 'token cleared');
  });

  test('SES-06 a deleted admin (real server 404) is signed out; the server refuses the token too', async () => {
    const extra = await ctx.createUser({ role: 'admin', email: 'ses-deleted@parisutra.test' });
    await ctx.models.User.deleteOne({ _id: extra.user._id });
    await setToken(extra.token);
    await page.goto(`${origin}/admin`);
    assert.ok(await page.waitFor("location.pathname === '/login'"));
    assert.equal(await token(), null);
    assert.equal((await ctx.request('GET', '/orders', { token: extra.token })).status, 401, 'QA-03: server refuses it');
  });

  test('SES-07 a malformed-subject token (real server 400) is signed out', async () => {
    await setToken(ctx.signToken({ sub: 'not-an-object-id', role: 'admin' }, { expiresIn: '1h' }));
    await page.goto(`${origin}/admin`);
    assert.ok(await page.waitFor("location.pathname === '/login'"));
    assert.equal(await token(), null);
  });

  test('SES-08 a demoted admin is kept out of the admin panel and refused by the server (QA-03)', async () => {
    const extra = await ctx.createUser({ role: 'admin', email: 'ses-demoted@parisutra.test' });
    await ctx.models.User.updateOne({ _id: extra.user._id }, { role: 'customer' });
    await setToken(extra.token);
    await page.goto(`${origin}/admin`);
    assert.ok(await page.waitFor("location.pathname === '/'"), 'sent to the storefront, as before');
    assert.equal(await token(), extra.token, 'still a valid customer session');
    assert.equal((await ctx.request('GET', '/orders', { token: extra.token })).status, 403);
  });

  test('SES-09 a 403 from another admin API shows an error but does not sign the admin out', async () => {
    await setToken(fx.tokens.admin);
    page.mock('GET', /\/api\/orders(\?|$)/, () => ({ status: 403, body: { message: 'Admin access required' } }));
    await page.goto(`${origin}/admin/orders`);
    assert.ok(await page.waitFor("/Admin access required/.test(document.querySelector('main')?.innerText || '')"), 'error shown');
    assert.equal(await token(), fx.tokens.admin);
    assert.equal(await page.evaluate(SHELL), true, 'still in the admin panel');
    assert.equal(await pathname(), '/admin/orders');
  });

  test('SES-10 duplicate session checks (StrictMode) with 401 sign out once, cleanly', async () => {
    const expired = ctx.signToken({ sub: String(fx.admin._id), role: 'admin', exp: Math.floor(Date.now() / 1000) - 60 });
    await setToken(expired);
    page.resetLogs();
    const startIndex = (await page.cdp('Page.getNavigationHistory')).entries.length;
    await page.goto(`${origin}/admin`);
    assert.ok(await page.waitFor("location.pathname === '/login'"));
    const checks = await page.evaluate("performance.getEntriesByType('resource').filter((e) => /\\/auth\\/me$/.test(e.name)).length");
    assert.ok(checks >= 1, `session checks: ${checks}`);
    assert.equal(await token(), null);
    const history = await page.cdp('Page.getNavigationHistory');
    assert.equal(history.entries.slice(startIndex).filter((e) => e.url.endsWith('/login')).length, 1, 'one redirect to login in this test');
    assert.deepEqual(page.exceptions, [], 'no uncaught errors');
  });

  test('SES-11 a late 401 for an old token never clears a newer sign-in', async () => {
    const expired = ctx.signToken({ sub: String(fx.admin._id), role: 'admin', exp: Math.floor(Date.now() / 1000) - 60 });
    await setToken(expired);
    page.hold(ME, 1500); // the old token's check answers late
    await page.goto(`${origin}/admin`);
    await page.evaluate(`localStorage.setItem('arc_token', ${js(fx.tokens.admin)})`); // e.g. signed in again in another tab
    await new Promise((r) => setTimeout(r, 2000));
    assert.equal(await token(), fx.tokens.admin, 'the newer token survives the old token\'s 401');
    page.clearHolds();
    await page.goto(`${origin}/admin`);
    assert.ok(await page.waitFor(SHELL));
  });

  test('SES-12 explicit logout still clears the session', async () => {
    await setToken(fx.tokens.admin);
    await page.goto(`${origin}/account/logout`);
    assert.ok(await page.waitFor("[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Logout')"));
    await page.evaluate("[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Logout').click()");
    assert.ok(await page.waitFor("location.pathname === '/login'"));
    assert.equal(await token(), null);
    await page.goto(`${origin}/admin`);
    assert.ok(await page.waitFor("location.pathname === '/login'"), 'admin pages need a new sign-in');
  });

  test('SES-13 customer sign-in and protected routes are unchanged', async () => {
    await setToken(null);
    await page.goto(`${origin}/login`);
    assert.ok(await page.waitFor("!!document.querySelector('input[type=email]') && !!document.querySelector('input[type=password]')"));
    // The login form is the one with the password field (the page also has header search forms).
    const set = (sel, v) => page.evaluate(`(() => { const el = document.querySelector('input[type=password]').form.querySelector(${js(sel)});
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${js(v)});
      el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await set('input[type=email]', fx.customer.email);
    await set('input[type=password]', PASSWORDS.customer);
    await page.evaluate("document.querySelector('input[type=password]').form.querySelector('button[type=submit]').click()");
    assert.ok(await page.waitFor("location.pathname === '/account'"), 'customer lands on the account page');
    assert.ok(await token());
    await page.goto(`${origin}/admin`);
    assert.ok(await page.waitFor("location.pathname === '/'"), 'customers are kept out of /admin');
  });
});
