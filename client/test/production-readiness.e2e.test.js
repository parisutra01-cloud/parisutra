import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestContext, freePort } from '../../server/test/helpers/harness.js';
import { launchBrowser, startViteDevServer } from './helpers/browser.js';
const port = await freePort();
const origin = 'http://127.0.0.1:' + port;
const ctx = await createTestContext(import.meta.url, { extraEnv: { CORS_ORIGINS: origin } });
let browser, vite, fx, page;
after(async () => { await page?.close(); await browser?.close(); await vite?.close(); await ctx.close(); });
describe('Production audit browser regressions', { skip: ctx.skipReason }, () => {
  before(async () => {
    fx = await ctx.seed();
    vite = await startViteDevServer({ clientDir: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), port, apiBase: ctx.base });
    browser = await launchBrowser();
  });
  test('Delayed shipping settings never display a provisional total and block checkout until loaded', async () => {
    page = await browser.newPage();
    await page.goto(origin + '/favicon.svg');
    await page.evaluate(`localStorage.setItem('arc_cart', JSON.stringify([{productId: '${fx.lace._id}', title: 'Test Lace', price: 240, quantity: 1, unit: 'meter'}]))`);
    page.hold(/cms\/public\/settings/, 2500);
    page.mock('GET', /cms\/public\/settings/, () => ({ body: { settings: { shippingFee: 0, freeShippingThreshold: 999 } } }));
    // Delay through a held real endpoint instead of mocking, since mocked requests bypass holds.
    page.clearMocks();
    const { StoreSettings } = await import('../../server/src/models/StoreSettings.js');
    await StoreSettings.findOneAndUpdate({ _id: 'storefront' }, { shippingFee: 0, freeShippingThreshold: 999 }, { upsert: true });
    await page.goto(origin + '/cart');
    assert.ok(await page.waitFor("document.body.innerText.includes('Calculating shipping')"));
    assert.equal(await page.evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('Proceed to Checkout')).disabled"), true);
    assert.equal(await page.evaluate("document.body.innerText.includes('₹339')"), false);
    assert.ok(await page.waitFor("!document.body.innerText.includes('Calculating shipping') && document.body.innerText.includes('FREE')"));
    assert.equal(await page.evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('Proceed to Checkout')).disabled"), false);
    await page.close();
  });
  test('Empty and failed reviews never produce sample testimonials or recommendations', async () => {
    page = await browser.newPage();
    await page.goto(origin + '/product/' + fx.lace.slug);
    assert.ok(await page.waitFor("document.body.innerText.includes('Based on 0 published reviews') && !document.body.innerText.includes('Loading reviews')"));
    assert.equal(await page.evaluate("document.body.innerText.includes('Pooja Shah') || document.body.innerText.includes('100% of customers recommend')"), false);
    await page.evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Add to Cart' || b.textContent.trim()==='ADD TO CART').click()");
    assert.ok(await page.waitFor(`JSON.parse(localStorage.getItem('arc_cart')).some(i=>i.productId==='${fx.lace._id}' && i.reviewCount===0)`));
    page.mock('GET', /reviews\/product\/[^/]+$/, () => ({ status: 500, body: { message: 'Test failure' } }));
    await page.reload();
    assert.ok(await page.waitFor("document.body.innerText.includes('Reviews could not be loaded')"));
    assert.equal(await page.evaluate("document.body.innerText.includes('rev-sample') || document.body.innerText.includes('Exquisite bridal latkan')"), false);
    await page.close();
  });
  test('Failed shipping settings block checkout and show a recovery message', async () => {
    page = await browser.newPage();
    page.mock('GET', /cms\/public\/settings/, () => ({ status: 503, body: {} }));
    await page.goto(origin + '/cart');
    assert.ok(await page.waitFor("document.body.innerText.includes('Shipping unavailable')"));
    assert.equal(await page.evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('Proceed to Checkout')).disabled"), true);
    await page.close();
  });
  test('Unknown URLs show a recovery page and mobile zoom remains enabled', async () => {
    page = await browser.newPage();
    await page.goto(origin + '/audit-missing-route');
    assert.ok(await page.waitFor("document.body.innerText.includes('Page not found')"));
    assert.equal(await page.evaluate("document.querySelector('meta[name=viewport]').content.includes('user-scalable=no')"), false);
    assert.equal(page.exceptions.length, 0);
    await page.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await page.goto(origin + '/');
    assert.ok(await page.waitFor("document.body.innerText.includes('The Finishing')"));
    assert.equal(await page.evaluate('document.documentElement.scrollWidth'), 390);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const screenshot = await page.cdp('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync('/private/tmp/parisutra-fixed-mobile.png', Buffer.from(screenshot.data, 'base64'));
  });
});
