// The checkout page must not offer or submit COD while online payment is unavailable.
// Uses local services and a disposable MongoDB; browser external requests are blocked.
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

describe('Checkout safety', { skip: ctx.skipReason }, () => {
  before(async () => {
    fx = await ctx.seed();
    vite = await startViteDevServer({ clientDir: CLIENT_DIR, port: vitePort, apiBase: ctx.base });
    browser = await launchBrowser();
    page = await browser.newPage();
    origin = `http://127.0.0.1:${vitePort}`;
  });

  test('COD is not offered and checkout stays disabled without online payment configuration', async () => {
    await page.goto(`${origin}/favicon.svg`);
    await page.evaluate(`(() => {
      localStorage.setItem('arc_token', ${JSON.stringify(fx.tokens.customer)});
      localStorage.setItem('arc_cart', JSON.stringify([{
        productId: ${JSON.stringify(String(fx.lace._id))},
        slug: 'test-lace', title: 'Test Lace', price: 100, quantity: 1,
        unit: 'piece', image: '/images/product-1.jpg'
      }]));
    })()`);
    await page.goto(`${origin}/checkout`);
    assert.ok(await page.waitFor("location.pathname === '/checkout' && document.body.innerText.includes('Online payments are not configured')"), 'checkout should explain why ordering is unavailable');
    assert.equal(await page.evaluate("document.body.innerText.includes('Cash on Delivery')"), false, 'COD must not be offered');
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('button')].filter((button) => button.textContent.includes('Online payment unavailable')).map((button) => button.disabled)"), [true], 'payment-unavailable button must stay disabled');
    assert.equal(await page.evaluate("JSON.parse(localStorage.getItem('arc_cart') || '[]').length"), 1, 'unavailable checkout keeps the cart');
  });
});
