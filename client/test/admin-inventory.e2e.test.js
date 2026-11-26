// Inventory / Stock and Inventory Reports (Phase 5G.4) in real headless Chrome against the real API and
// an isolated MongoDB. Stock changes go through the 5G.2 endpoints; request bodies are recorded in the page.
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

const q = (s) => JSON.stringify(s);
const sel = (id) => `[data-testid="${id}"]`;
const P = () => ctx.models.Product;
const dbStock = async (sku) => (await P().findOne({ sku }).lean()).stock;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const INVENTORY = '/admin/products/inventory';

async function fill(name, value) {
  assert.ok(await page.waitFor(`!!document.querySelector('[name="${name}"]')`), `field ${name}`);
  await page.evaluate(`(() => {
    const el = document.querySelector('[name="${name}"]');
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${q(String(value))});
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  })()`);
}
const click = async (selector) => {
  assert.ok(await page.waitFor(`(() => { const el = document.querySelector(${q(selector)}); if (!el || el.disabled) return false; el.click(); return true; })()`), `click ${selector}`);
};
const rowTitles = () => page.evaluate(`[...document.querySelectorAll(${q(`${sel('inventory-row')} ${sel('inventory-title')}`)})].map((e) => e.textContent.trim())`);
const waitRows = async (n, note) => {
  const ok = await page.waitFor(`document.querySelectorAll(${q(sel('inventory-row'))}).length === ${n} && document.querySelector(${q(sel('inventory-list'))})?.getAttribute('aria-busy') === 'false'`);
  assert.ok(ok, `${note}: expected ${n} rows, saw ${JSON.stringify(await rowTitles())}`);
};
/** Waits until exactly these titles are listed (row counts alone can match stale results). */
const waitTitles = async (titles, note) => {
  const ok = await page.waitFor(`JSON.stringify([...document.querySelectorAll(${q(`${sel('inventory-row')} ${sel('inventory-title')}`)})].map((e) => e.textContent.trim())) === ${q(JSON.stringify(titles))} && document.querySelector(${q(sel('inventory-list'))})?.getAttribute('aria-busy') === 'false'`);
  assert.ok(ok, `${note}: expected ${JSON.stringify(titles)}, saw ${JSON.stringify(await rowTitles())}`);
};
const rowText = (sku, testId) => page.evaluate(`(() => {
  const row = [...document.querySelectorAll(${q(sel('inventory-row'))})].find((r) => r.querySelector(${q(sel('inventory-sku'))})?.textContent === ${q(sku)});
  return row?.querySelector(${q(sel(testId))})?.textContent ?? null;
})()`);
const waitRowStock = (sku, value) => page.waitFor(`[...document.querySelectorAll(${q(sel('inventory-row'))})].some((r) => r.querySelector(${q(sel('inventory-sku'))})?.textContent === ${q(sku)} && r.querySelector(${q(sel('inventory-stock'))})?.textContent === ${q(value)})`);
const posts = () => page.evaluate('window.__posts || []');
const kpi = (key) => page.evaluate(`document.querySelector(${q(sel(`kpi-${key}`))})?.textContent`);

/** Opens the inventory (optionally filtered) and records every stock POST the page sends. */
async function openInventory(query = '', rows) {
  await page.goto(`${origin}${INVENTORY}${query}`);
  if (rows !== undefined) await waitRows(rows, query || 'inventory');
  await page.evaluate(`(() => {
    window.__posts = [];
    const original = window.fetch;
    window.fetch = (url, opts = {}) => {
      if (opts.method === 'POST' && String(url).includes('/stock/')) window.__posts.push({ url: String(url).replace(/^.*\\/api/, ''), body: JSON.parse(opts.body) });
      return original(url, opts);
    };
  })()`);
}
async function openDialogFor(sku) {
  await openInventory(`?q=${encodeURIComponent(sku)}`, 1);
  await click(sel('adjust-button'));
  assert.ok(await page.waitFor(`!!document.querySelector(${q(sel('adjust-dialog'))})`), 'dialog opened');
}
const dialogClosed = () => page.waitFor(`!document.querySelector(${q(sel('adjust-dialog'))})`);

describe('Admin inventory in the browser', { skip: ctx.skipReason }, () => {
  before(async () => {
    fx = await ctx.seed(); // Test Gold Lace SKU-1 stock 10 (low), Test Silver Trim SKU-2 stock 3 (low)
    const base = { category: fx.trims._id, price: 50 };
    await P().create({ ...base, title: 'Plenty Tassel', slug: 'plenty-tassel', sku: 'TAS-9', stock: 500 });
    await P().create({ ...base, title: 'Empty Pom', slug: 'empty-pom', sku: 'POM-0', stock: 0 });
    await P().create({ ...base, title: 'Untracked Zero Bead', slug: 'untracked-zero-bead', sku: 'BEAD-U', stock: 0, trackStock: false });
    await P().insertMany(Array.from({ length: 45 }, (_, i) => ({
      ...base, title: `Bulk Ribbon ${String(i + 1).padStart(2, '0')}`, slug: `bulk-ribbon-${i + 1}`, sku: `BR-${i + 1}`, stock: 100 + i,
    })));
    vite = await startViteDevServer({ clientDir: CLIENT_DIR, port: vitePort, apiBase: ctx.base });
    origin = vite.origin;
    browser = await launchBrowser();
    page = await browser.newPage();
    await page.goto(`${origin}/favicon.svg`);
    await page.evaluate(`localStorage.setItem('arc_token', ${q(fx.tokens.admin)})`);
  });

  test('IE-01 the page shows real products and live counts (no sample data)', async () => {
    await openInventory('', 20);
    const body = await page.evaluate('document.body.innerText');
    for (const sample of ['Golden Zari Lace Trim', 'Red Bridal Latkan', 'Mirror Work Border', 'GT-1023']) assert.ok(!body.includes(sample), sample);
    assert.equal(await kpi('all'), '50');
    assert.equal(await kpi('low'), '2');
    assert.equal(await kpi('out'), '1');
    assert.equal(await kpi('untracked'), '1');
    assert.equal(await kpi('in'), '46');
    assert.match(await page.evaluate(`document.querySelector(${q(sel('pagination-summary'))}).textContent`), /Showing 1 – 20 of 50 products/);
  });

  test('IE-02 products beyond the first page are reachable; page and filters survive a refresh', async () => {
    await openInventory('', 20);
    await click('button[aria-label="Next page"]');
    assert.ok(await page.waitFor("new URLSearchParams(location.search).get('page') === '2'"));
    const page2 = Array.from({ length: 20 }, (_, i) => `Bulk Ribbon ${i + 21}`);
    await waitTitles(page2, 'page 2');
    await page.reload();
    await waitTitles(page2, 'page 2 after refresh');
    await click('button[aria-label="Next page"]');
    await waitTitles([41, 42, 43, 44, 45].map((n) => `Bulk Ribbon ${n}`).concat(['Empty Pom', 'Plenty Tassel', 'Test Gold Lace', 'Test Silver Trim', 'Untracked Zero Bead']), 'page 3');
  });

  test('IE-03 search by product name and by SKU; the search survives a refresh', async () => {
    await openInventory('', 20);
    await fill('q', 'silver');
    await waitTitles(['Test Silver Trim'], 'name search');
    await fill('q', 'tas-9');
    await waitTitles(['Plenty Tassel'], 'SKU search');
    assert.ok(await page.waitFor("new URLSearchParams(location.search).get('q') === 'tas-9'"));
    await page.reload();
    await waitRows(1, 'search after refresh');
    assert.equal(await page.evaluate("document.querySelector('[name=\"q\"]').value"), 'tas-9');
  });

  test('IE-04 stock filters; untracked products are labelled "Not tracked", never out of stock', async () => {
    await openInventory('', 20);
    await fill('stock', 'out');
    await waitTitles(['Empty Pom'], 'out of stock');
    assert.equal(await rowText('POM-0', 'stock-status'), 'Out of stock');
    await fill('stock', 'low');
    await waitTitles(['Test Gold Lace', 'Test Silver Trim'], 'low stock');
    await fill('stock', 'untracked');
    await waitTitles(['Untracked Zero Bead'], 'not tracked');
    assert.equal(await rowText('BEAD-U', 'stock-status'), 'Not tracked');
    assert.equal(await rowText('BEAD-U', 'inventory-tracking'), 'Not tracked');
    assert.equal(await rowText('BEAD-U', 'inventory-stock'), '0');
    await fill('stock', 'all');
    await fill('tracking', 'tracked');
    await fill('q', 'zero bead');
    await waitRows(0, 'tracked only hides the untracked product');
    await page.goto(`${origin}${INVENTORY}?q=bead`);
    await waitRows(1, 'all statuses');
    assert.equal(await rowText('BEAD-U', 'stock-status'), 'Not tracked');
  });

  test('IE-05 loading, API error with retry, and empty states', async () => {
    page.hold(/\/api\/products\/inventory/, 1200);
    try {
      await page.goto(`${origin}${INVENTORY}`);
      assert.ok(await page.waitFor(`!!document.querySelector(${q(sel('inventory-loading'))})`), 'loading state');
      await waitRows(20, 'after loading');
    } finally {
      page.clearHolds();
    }
    page.mock('GET', /\/api\/products\/inventory/, () => ({ status: 500, body: { message: 'Inventory service unavailable' } }));
    try {
      await page.goto(`${origin}${INVENTORY}`);
      assert.equal(await page.waitFor(`document.querySelector(${q(sel('inventory-error'))})?.innerText.includes('Inventory service unavailable')`), true);
    } finally {
      page.clearMocks();
    }
    await page.evaluate("[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Try again').click()");
    await waitRows(20, 'retry loads the data');
    await openInventory('?q=no-such-product-xyz', 0);
    assert.ok(await page.waitFor(`document.querySelector(${q(sel('empty-state'))})?.textContent.includes('No products match')`));
  });

  test('IE-06 add stock with a reason; the row shows the quantity returned by the server', async () => {
    await openDialogFor('SKU-1');
    assert.equal(await page.evaluate(`document.querySelector(${q(sel('dialog-current-stock'))}).textContent`), '10');
    // A sale happens after the dialog opened: the server's answer (8 + 5 = 13), not the client's 15, is shown.
    await P().updateOne({ _id: fx.lace._id }, { $inc: { stock: -2 } }); // synthetic concurrent sale; no checkout/payment flow
    await fill('quantity', '5');
    await fill('reason', 'Delivery from Surat');
    assert.match(await page.evaluate(`document.querySelector(${q(sel('adjust-preview'))}).textContent`), /10 → 15/);
    await click(sel('adjust-submit'));
    assert.ok(await dialogClosed(), 'dialog closes after success');
    assert.ok(await page.waitFor(`document.querySelector(${q(sel('toast'))})?.textContent.includes('Stock is now 13 (was 8)')`));
    assert.ok(await waitRowStock('SKU-1', '13'), 'row shows 13');
    assert.equal(await dbStock('SKU-1'), 13);
    assert.deepEqual(await posts(), [{ url: `/products/${fx.lace._id}/stock/adjust`, body: { operation: 'add', quantity: 5, reason: 'Delivery from Surat' } }]);
    assert.equal(await rowText('SKU-1', 'stock-status'), 'In stock', 'status recalculated (13 > alert 10)');
  });

  test('IE-07 remove stock with a reason', async () => {
    await openDialogFor('SKU-1');
    await click(sel('mode-remove'));
    await fill('quantity', '3');
    await fill('reason', 'Damaged in storage');
    assert.match(await page.evaluate(`document.querySelector(${q(sel('adjust-submit'))}).textContent`), /Remove 3 units/);
    assert.match(await page.evaluate(`document.querySelector(${q(sel('adjust-preview'))}).textContent`), /13 → 10/);
    await click(sel('adjust-submit'));
    assert.ok(await dialogClosed());
    assert.equal(await dbStock('SKU-1'), 10);
    assert.ok(await waitRowStock('SKU-1', '10'));
    assert.deepEqual((await posts())[0].body, { operation: 'remove', quantity: 3, reason: 'Damaged in storage' });
  });

  test('IE-08 removing more than is in stock is refused by the server and changes nothing', async () => {
    await openDialogFor('SKU-1');
    await click(sel('mode-remove'));
    await fill('quantity', '50');
    await fill('reason', 'Write-off');
    assert.ok(await page.waitFor(`!!document.querySelector(${q(sel('adjust-warning'))})`), 'warning before submit');
    await click(sel('adjust-submit'));
    const message = await page.waitFor(`document.querySelector(${q(sel('adjust-error'))})?.textContent`);
    assert.match(message, /Cannot remove 50: only 10 in stock/);
    assert.equal(await page.evaluate(`!!document.querySelector(${q(sel('adjust-dialog'))})`), true, 'dialog stays open');
    assert.equal(await dbStock('SKU-1'), 10);
    assert.equal((await posts()).length, 1, 'sent once, not retried');
  });

  test('IE-09 set an exact count: quantity plus the stock shown when the dialog opened', async () => {
    await openDialogFor('SKU-1');
    await click(sel('mode-set'));
    await fill('quantity', '25');
    await fill('reason', 'Physical recount');
    assert.match(await page.evaluate(`document.querySelector(${q(sel('adjust-submit'))}).textContent`), /Set stock to 25/);
    await click(sel('adjust-submit'));
    assert.ok(await dialogClosed());
    assert.deepEqual((await posts())[0], { url: `/products/${fx.lace._id}/stock/set`, body: { quantity: 25, expectedStock: 10, reason: 'Physical recount' } });
    assert.equal(await dbStock('SKU-1'), 25);
    assert.ok(await page.waitFor(`document.querySelector(${q(sel('toast'))})?.textContent.includes('Stock is now 25')`));
  });

  test('IE-10 a stale exact count shows a conflict, keeps the current stock, and needs an explicit review', async () => {
    await openDialogFor('SKU-1');
    await P().updateOne({ _id: fx.lace._id }, { $inc: { stock: -2 } }); // synthetic concurrent sale; no checkout/payment flow
    await click(sel('mode-set'));
    await fill('quantity', '30');
    await fill('reason', 'Recount');
    await click(sel('adjust-submit'));
    assert.ok(await page.waitFor(`!!document.querySelector(${q(sel('adjust-conflict'))})`), 'conflict shown');
    assert.equal(await page.evaluate(`document.querySelector(${q(sel('conflict-opened'))}).textContent`), '25');
    assert.equal(await page.evaluate(`document.querySelector(${q(sel('conflict-current'))}).textContent`), '23');
    assert.equal(await page.evaluate(`document.querySelector(${q(sel('adjust-submit'))}).disabled`), true, 'cannot resubmit before reviewing');
    assert.equal(await dbStock('SKU-1'), 23, 'the sale was not overwritten');
    assert.ok(await waitRowStock('SKU-1', '23'), 'the list shows the authoritative value');
    await sleep(300);
    assert.equal((await posts()).length, 1, 'no silent retry');

    await click(sel('conflict-review'));
    assert.equal(await page.evaluate(`document.querySelector(${q(sel('dialog-current-stock'))}).textContent`), '23');
    await fill('quantity', '30');
    await click(sel('adjust-submit'));
    assert.ok(await dialogClosed());
    assert.deepEqual((await posts())[1].body, { quantity: 30, expectedStock: 23, reason: 'Recount' });
    assert.equal(await dbStock('SKU-1'), 30);
  });

  test('IE-11 missing reason and invalid quantities are caught before sending; server errors are shown', async () => {
    await openDialogFor('SKU-2');
    await click(sel('adjust-submit'));
    assert.ok(await page.waitFor(`!!document.querySelector(${q(sel('error-quantity'))}) && !!document.querySelector(${q(sel('error-reason'))})`));
    for (const [mode, value] of [['add', '0'], ['add', '1.5'], ['remove', '-2'], ['set', '-1'], ['add', '10000001']]) {
      await click(sel(`mode-${mode}`));
      await fill('quantity', value);
      await fill('reason', 'Valid reason');
      await click(sel('adjust-submit'));
      assert.ok(await page.waitFor(`!!document.querySelector(${q(sel('error-quantity'))})`), `${mode} ${value}`);
    }
    await click(sel('mode-add'));
    await fill('quantity', '2');
    await fill('reason', '    ');
    await click(sel('adjust-submit'));
    assert.match(await page.waitFor(`document.querySelector(${q(sel('error-reason'))})?.textContent`), /reason is required/i);
    assert.deepEqual(await posts(), [], 'nothing was sent');
    assert.equal(await dbStock('SKU-2'), 3);

    // A legacy product with a null stock value: the server's explanation is shown.
    await P().updateOne({ sku: 'SKU-2' }, { $set: { stock: null } });
    await openDialogFor('SKU-2');
    await fill('quantity', '2');
    await fill('reason', 'Delivery');
    await click(sel('adjust-submit'));
    assert.match(await page.waitFor(`document.querySelector(${q(sel('adjust-error'))})?.textContent`), /no recorded stock value/);
    assert.equal(await dbStock('SKU-2'), null);
    await P().updateOne({ sku: 'SKU-2' }, { $set: { stock: 3 } });
  });

  test('IE-12 duplicate submissions are prevented while a change is pending', async () => {
    await openDialogFor('TAS-9');
    await fill('quantity', '4');
    await fill('reason', 'Delivery');
    page.hold(/\/stock\/adjust$/, 800);
    try {
      await page.evaluate(`(() => { const b = document.querySelector(${q(sel('adjust-submit'))}); b.click(); b.click(); b.form.requestSubmit(); b.click(); })()`);
      assert.ok(await page.waitFor(`document.querySelector(${q(sel('adjust-submit'))})?.textContent === 'Saving…' && document.querySelector(${q(sel('adjust-submit'))}).disabled`), 'pending state');
      assert.ok(await dialogClosed());
    } finally {
      page.clearHolds();
    }
    assert.equal((await posts()).length, 1, 'one request');
    assert.equal(await dbStock('TAS-9'), 504, 'applied exactly once');
  });

  test('IE-13 adjusting an untracked product leaves tracking off and its status "Not tracked"', async () => {
    await openDialogFor('BEAD-U');
    await fill('quantity', '3');
    await fill('reason', 'Samples received');
    await click(sel('adjust-submit'));
    assert.ok(await dialogClosed());
    const doc = await P().findOne({ sku: 'BEAD-U' }).lean();
    assert.deepEqual([doc.stock, doc.trackStock, doc.isActive], [3, false, true]);
    assert.equal(await rowText('BEAD-U', 'stock-status'), 'Not tracked');
  });

  test('IE-14 the dialog is keyboard operable: focus starts inside, Tab wraps, Escape closes and restores focus', async () => {
    await openDialogFor('POM-0');
    assert.equal(await page.evaluate('document.activeElement?.name'), 'quantity', 'focus starts on the quantity');
    const tab = (shift) => page.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: ${shift}, bubbles: true, cancelable: true }))`);
    await page.evaluate(`document.querySelector(${q(sel('adjust-submit'))}).focus()`);
    await tab(false);
    assert.equal(await page.evaluate("document.activeElement?.getAttribute('aria-label')"), 'Close', 'Tab from the last control wraps to the first');
    await tab(true);
    assert.equal(await page.evaluate("document.activeElement?.getAttribute('data-testid')"), 'adjust-submit', 'Shift+Tab wraps back');
    await page.evaluate("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
    assert.ok(await dialogClosed(), 'Escape closes');
    assert.ok(await page.waitFor("document.activeElement?.getAttribute('data-testid') === 'adjust-button'"), 'focus returns to the Adjust button');
    assert.equal(await page.evaluate(`document.querySelector('[role="dialog"]')`), null);
    assert.deepEqual(await posts(), []);
  });

  test('IE-15 customers cannot open the inventory', async () => {
    await page.evaluate(`localStorage.setItem('arc_token', ${q(fx.tokens.customer)})`);
    try {
      await page.goto(`${origin}${INVENTORY}`);
      assert.ok(await page.waitFor("location.pathname === '/'"), 'redirected away from admin');
      await page.goto(`${origin}/admin/reports/inventory`);
      assert.ok(await page.waitFor("location.pathname === '/'"));
    } finally {
      await page.evaluate(`localStorage.setItem('arc_token', ${q(fx.tokens.admin)})`);
    }
  });

  for (const width of [390, 768, 1024, 1440]) {
    test(`IE-16 at ${width}px: no horizontal scrolling; rows, actions and the dialog fit the screen`, async () => {
      await page.cdp('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 1024 });
      try {
        await openInventory('', 20);
        const m = await page.evaluate(`(() => {
          const rows = [...document.querySelectorAll(${q(sel('inventory-row'))})].slice(0, 5);
          return {
            vw: window.innerWidth,
            overflow: document.documentElement.scrollWidth - window.innerWidth,
            buttons: rows.map((r) => r.querySelector(${q(sel('adjust-button'))}).getBoundingClientRect()).map((b) => [b.left, b.right, b.width]),
            rows: rows.map((r) => r.getBoundingClientRect().right),
            stockVisible: rows.every((r) => r.querySelector(${q(sel('inventory-stock'))}).getBoundingClientRect().width > 0),
          };
        })()`);
        assert.ok(m.overflow <= 0, `page scrolls horizontally by ${m.overflow}px`);
        for (const [left, right, w] of m.buttons) assert.ok(left >= 0 && right <= m.vw + 0.5 && w > 0, `Adjust button on screen (${left}–${right})`);
        for (const right of m.rows) assert.ok(right <= m.vw + 0.5, 'row fits');
        assert.ok(m.stockVisible, 'stock quantity visible');

        await click(sel('adjust-button'));
        assert.ok(await page.waitFor(`!!document.querySelector(${q(sel('adjust-dialog'))})`));
        const d = await page.evaluate(`(() => { const b = document.querySelector(${q(sel('adjust-dialog'))}).getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, vw: innerWidth, vh: innerHeight, overflow: document.documentElement.scrollWidth - innerWidth }; })()`);
        assert.ok(d.left >= 0 && d.right <= d.vw + 0.5 && d.top >= 0 && d.bottom <= d.vh + 0.5, `dialog fits the screen ${JSON.stringify(d)}`);
        assert.ok(d.overflow <= 0);
        await page.evaluate("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
        assert.ok(await dialogClosed());
      } finally {
        await page.cdp('Emulation.clearDeviceMetricsOverride', {});
      }
    });
  }

  test('IE-17 Inventory Reports shows a real current-stock summary and no fake analytics', async () => {
    const api = (await ctx.request('GET', '/products/inventory?limit=1', { token: fx.tokens.admin })).body.stats;
    await page.goto(`${origin}/admin/reports/inventory`);
    assert.ok(await page.waitFor(`document.querySelector(${q(sel('report-kpi-all'))})?.textContent === ${q(String(api.total))}`), 'real total');
    for (const [key, field] of [['in', 'inStock'], ['low', 'lowStock'], ['out', 'outOfStock'], ['untracked', 'notTracked']]) {
      assert.equal(await page.evaluate(`document.querySelector(${q(sel(`report-kpi-${key}`))}).textContent`), String(api[field]), key);
    }
    assert.ok(await page.waitFor(`document.querySelector(${q(sel('report-low'))}).innerText.includes('Test Silver Trim')`));
    assert.ok((await page.evaluate(`document.querySelector(${q(sel('report-out'))}).innerText`)).includes('Empty Pom'));
    const text = await page.evaluate(`document.querySelector(${q(sel('inventory-report'))}).innerText`);
    assert.ok(!/Export|Import|Supplier|Golden Zari/.test(text), 'no fake export/import/supplier actions or sample products');
    assert.match(await page.evaluate(`document.querySelector(${q(sel('movement-history'))}).innerText`), /Stock movement history/);
    assert.ok(await page.waitFor(`document.querySelectorAll(${q(sel('movement-row'))}).length > 0`), 'persisted stock movements are shown');
  });

  test('IE-18 no uncaught errors; nothing left the machine', () => {
    assert.deepEqual(page.exceptions, []);
    assert.deepEqual(page.blocked.filter((u) => !/^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(u)), []);
  });
});
