import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestContext, freePort } from '../../server/test/helpers/harness.js';
import { launchBrowser, startViteDevServer, findChrome } from './helpers/browser.js';

const port = await freePort();
const ctx = findChrome()
  ? await createTestContext(import.meta.url, { extraEnv: { CORS_ORIGINS: 'http://127.0.0.1:' + port } })
  : { skipReason: 'Chrome is unavailable', close: async () => {} };
let page, browser, vite;
after(async () => {
  await page?.close();
  await browser?.close();
  await vite?.close();
  await ctx.close();
});

describe('Razorpay checkout callbacks in the browser', { skip: ctx.skipReason }, () => {
  before(async () => {
    const fx = await ctx.seed();
    await ctx.models.User.updateOne({ _id: fx.customer._id }, { $set: { addresses: [{
      fullName: 'Test Customer', phone: '9123456789', line1: 'Synthetic address',
      city: 'Mumbai', state: 'Maharashtra', pincode: '400001', isDefault: true,
    }] } });
    vite = await startViteDevServer({
      clientDir: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
      port, apiBase: ctx.base,
    });
    browser = await launchBrowser();
    page = await browser.newPage();
    page.mock('GET', /\/payments\/config$/, () => ({ body: { enabled: true, keyId: 'rzp_test_fixture' } }));
    page.mock('POST', /\/payments\/razorpay\/prepare$/, () => ({ body: {
      intentId: 'test-intent', razorpayOrderId: 'order_Test', amount: 59900, currency: 'INR', keyId: 'rzp_test_fixture',
    } }));
    page.mock('POST', /\/payments\/razorpay\/verify$/, () => ({ body: {
      order: { orderNumber: 'TEST10001', total: 599 },
    } }));
    await page.goto(vite.origin + '/favicon.svg');
    await page.evaluate(`localStorage.setItem('arc_token', ${JSON.stringify(fx.tokens.customer)});
      localStorage.setItem('arc_cart', JSON.stringify([${JSON.stringify({
        productId: String(fx.lace._id), title: fx.lace.title, price: 500, quantity: 1, slug: fx.lace.slug,
      })}]));`);
    await page.goto(vite.origin + '/checkout');
    assert.ok(await page.waitFor("document.body.innerText.includes('Pay securely online')"));
    assert.ok(await page.waitFor("document.body.innerText.includes('Synthetic address')"));
    await page.evaluate(`window.Razorpay = class {
      constructor(options) { window.checkoutOptions = options; }
      on(event, handler) { window.checkoutFailure = handler; }
      open() {}
      close() { window.checkoutOptions.modal.ondismiss(); }
    };`);
  });

  async function pay() {
    await page.evaluate("window.checkoutOptions = null; [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Pay online').click()");
    assert.ok(await page.waitFor("!!window.checkoutOptions"));
  }

  test('dismissal restores the payment button and preserves the cart', async () => {
    await pay();
    await page.evaluate('window.checkoutOptions.modal.ondismiss()');
    assert.ok(await page.waitFor("document.body.innerText.includes('Payment cancelled')"));
    assert.equal(await page.evaluate("JSON.parse(localStorage.getItem('arc_cart')).length"), 1);
  });

  test('failure shows provider feedback and permits retry', async () => {
    await pay();
    await page.evaluate("window.checkoutFailure({error:{description:'Synthetic bank decline'}})");
    assert.ok(await page.waitFor("document.body.innerText.includes('Synthetic bank decline')"));
    assert.equal(await page.evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Pay online').disabled"), false);
  });

  test('verified success clears cart and keeps the confirmation route', async () => {
    await pay();
    await page.evaluate("window.checkoutOptions.handler({razorpay_order_id:'order_Test',razorpay_payment_id:'pay_Test',razorpay_signature:'test-signature'})");
    assert.ok(await page.waitFor("location.pathname === '/order-success' && document.body.innerText.includes('TEST10001')"));
    assert.equal(await page.evaluate("JSON.parse(localStorage.getItem('arc_cart')).length"), 0);
    await page.evaluate('new Promise(resolve => setTimeout(resolve, 200))');
    assert.equal(await page.evaluate('location.pathname'), '/order-success');
  });
});
