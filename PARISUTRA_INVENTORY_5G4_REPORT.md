# Parisutra — Phase 5G.4: Real Inventory Management UI

Fixes audit finding INV-A5: the inventory screen was sample data. It now uses real product data and makes
every stock change through the safe APIs from 5G.2. Builds on `PARISUTRA_INVENTORY_5G2_REPORT.md` and
`PARISUTRA_INVENTORY_5G3_REPORT.md`.

## Files

| File | Why |
|---|---|
| `server/src/services/inventory.js` | **New.** Read-only inventory model: the stock-status rule, the status filter expressions, the KPI counts, and the item view (inventory fields only). |
| `server/src/routes/products.js` | **New `GET /products/inventory`** (admin only). The `/manage` filter code was extracted into `adminProductFilter` and is shared; `/manage` behaviour and its response are unchanged. The low/out-of-stock expressions moved to `inventory.js` unchanged. |
| `client/src/pages/admin/products/AdminInventoryPage.jsx` | **Rewritten.** Real list, filters, pagination, adjustment dialog. The 853-line sample page is gone. |
| `client/src/pages/admin/reports/AdminInventoryReportsPage.jsx` | **Rewritten.** Real current-stock summary, with an explicit "not available yet" note. |
| `client/src/utils/inventory.js` | **New.** Status labels and colours, the client copy of the status rule, limits. |
| `server/test/api/inventory-admin.test.js` | **New.** INVA-01…08 |
| `server/test/unit/inventory-status.test.js` | **New.** UNIT-INV-01…02 |
| `client/test/admin-inventory.e2e.test.js` | **New.** IE-01…18; IE-16 runs at 4 widths, so 21 tests. |
| `client/test/admin-responsive.e2e.test.js` | The shared-layout checks (RL-390…1440) now also cover `/admin/products/inventory` and `/admin/reports/inventory`. Only additions; nothing was removed. |
| `server/test/README.md` | Lists the new suites. |

## APIs powering the page

| Purpose | Endpoint (exact, from the code) |
|---|---|
| List and KPI counts | `GET /api/products/inventory?q=&stock=all\|in\|low\|out\|untracked&tracking=all\|tracked\|untracked&status=all\|active\|inactive&category=&sort=&page=&limit=` (new, admin only, read-only) |
| Add or remove | `POST /api/products/:id/stock/adjust` `{ operation: "add" \| "remove", quantity, reason }` (5G.2, unchanged) |
| Set an exact count | `POST /api/products/:id/stock/set` `{ quantity, expectedStock, reason }` (5G.2, unchanged; 409 + `currentStock` if stale) |

**List response:** `{ products, pagination: { page, limit, total, pages }, stats }`.
- Each product has: `_id, title, sku, slug, unit, image, category{_id,name}, stock, stockRecorded, lowStockAlert, trackStock, isActive, stockStatus, updatedAt`.
- It contains no prices, cost price, descriptions or SEO fields.
- `stats` has: `total, inStock, lowStock, outOfStock, notTracked, inactive`.

There is no second stock-writing implementation, and the page never calls `PUT /products/:id`.

## Stock status (consistent with checkout)

| Status | Rule |
|---|---|
| `not_tracked` | `trackStock === false`. Checkout never blocks these, so they are never "out of stock", whatever the number. |
| `out_of_stock` | Tracked and stock ≤ 0 |
| `low_stock` | Tracked and 0 < stock ≤ `lowStockAlert` |
| `in_stock` | Tracked and stock > `lowStockAlert` |

- **Old products:** a missing or `null` stock counts as 0 (shown as "no value recorded"), and a missing `lowStockAlert` counts as 10. This matches 5G.2/5G.3 and the existing `/manage` expressions.
- **The rule is defined once**, server-side, as both the filter expression and the per-item function. A unit test checks them, and an API test checks that the filter totals equal the counts.
- **`/manage` and the products page are unchanged:** their "In stock" filter still includes untracked products.

## Filtering and pagination

- **Server-side filtering and pagination:** 20 per page by default; 50 and 100 per page are also offered; the server caps the limit at 100. The default sort is name A→Z.
- **Search:** name or SKU, case-insensitive; special characters are matched literally.
- **Filters:** the stock-status and tracking filters (values listed in the API table above) and active/inactive. The KPI cards also act as status filters.
- **State in the URL:** filters, search and page are kept in the URL, so they survive refresh and back/forward. Changing a filter resets to page 1. This follows the products page conventions.
- **Bad input:** invalid filter values return 400. Operator objects in the query (`?stock[$ne]=x`) are ignored, never applied.

## Adjustment workflows (one dialog per product)

- **Add stock:** positive whole quantity and a required reason, sent to `stock/adjust` with `operation: "add"`.
- **Remove stock:** the same, with `operation: "remove"`.
  - If the quantity is more than the stock shown, a warning appears before submitting.
  - The decision is the server's atomic check (stock ≥ quantity), because stock may have changed since.
  - The submit button names the action, e.g. "Remove 3 units", and the button is red.
- **Set exact count:** the counted quantity (0 or more) and a reason.
  - `expectedStock` is the stock shown when the dialog opened.
  - The dialog states that the count is saved only if stock is still that value.
- **All modes:**
  - A preview ("10 → 15") and a submit label that names the action ("Set stock to 25") give clear feedback before submitting.
  - Client-side checks match the server limits (whole numbers, 1 or 0 to 10,000,000, reason 1–200 characters). Invalid input is not sent.
- **After success:**
  - The row shows the stock returned by the server (not a client calculation), and the status is recalculated.
  - A toast reports "Stock is now N (was M)" from the server's answer.
  - The dialog closes and the list and counts are reloaded.
- **Adjusting never touches tracking or active status.** An untracked product stays "Not tracked" after an add (IE-13).

## Conflict and error handling

- **Stale exact count (409):**
  - The dialog shows "Stock changed since you opened this", with the value then and now, and says nothing was changed.
  - The list row is updated to the server's current value.
  - Submit stays disabled until the admin clicks **"Review: start from N"**. That clears the quantity, so the admin must enter the count again.
  - Nothing is retried automatically.
- **Removing more than is in stock (409):** the server's message is shown ("Cannot remove 50: only 10 in stock. Current stock: 10."). Nothing changes and the dialog stays open.
- **Other server errors** are shown in the dialog, for example the 5G.2 refusal to add to a `null` stock ("Set an exact count first").
- **Duplicate submissions:** a ref guard blocks repeat submits immediately, and the button is disabled and shows "Saving…" while pending. Four rapid submits send exactly one request.
- **List states:** a loading skeleton; an error message with **Try again**; an empty state with **Clear filters** or **Add your first product**.
- **Accessibility:** a labelled `role="dialog"` with `aria-modal`, and mode buttons as a radio group.
  - Focus starts on the quantity field, and Tab and Shift+Tab stay inside the dialog.
  - Escape closes it, unless a request is pending, and focus returns to the row's Adjust button.
  - Field errors are linked to their fields.

## Inventory Reports page

The sample page has been replaced. It previously had hard-coded products, fake "Export Report" and "Import stock sheet" buttons, a fake activity feed and fake page counts.

It is now a real current-stock summary from `GET /products/inventory`:
- the five counts, each linking to the filtered inventory;
- the 8 lowest low-stock products and the out-of-stock products, each with "View all".

A clearly labelled **"Not available yet"** note explains that movement history, adjustment logs, trends and sales-by-product reports need a stock movement record, which isn't kept. Nothing historical is invented, and there are no export buttons.

## Responsive results

| Width | Result |
|---|---|
| 390px (IE-16 and RL-390) | Pass |
| 768px (IE-16 and RL-768) | Pass |
| 1024px (IE-16 and RL-1024) | Pass |
| 1440px (IE-16 and RL-1440) | Pass |
| 430px (RL-430) | Pass |

- **What is checked at each width:**
  - no horizontal page scrolling;
  - rows, stock quantity and Adjust buttons on screen;
  - the dialog fully inside the viewport;
  - the shared top bar and navigation drawer checks.
- **Narrow screens:** below 768px each product is a stacked card with a full-width Adjust button; from 768px it is a table-style grid. On phones the dialog opens from the bottom and scrolls if needed.
- **Repeat runs:** the responsive suite passed twice in a row (9/9 each).

## Test results

| Suite | 5G.3 baseline | 5G.4 |
|---|---|---|
| Unit | 44/44 | **46/46** (+2) |
| Stable API | 227/227 | **235/235** (+8) |
| Browser | 65/65 | **86/86** (+21) |
| Regression | 59/72 | **59/72**, the same 13 known failures |
| Client build | ok | **ok** |

**The 13 regression failures** are the same known ones, none involving stock, orders or products: AUTH-13/14/15, CUST-01/02/03, WHS-01/02, SEC-I/J/M, CMS-03/07. All product, order and inventory tests pass, including the product management (PE-*, PM-*), product-edit stock (PES-*, PSE-*) and order (AO-*, OS-*, SR-*) suites.

**Failures during development were all mistakes in the new tests, not app bugs:**
- IE-02 and IE-03 waited for a row count that matched the stale results. They now wait for the exact titles.
- IE-17 matched the sidebar's "Export Reports" link. It now checks only the report content.
- INVA-08 looked up a low-stock product inside the "in stock" results.
- The reports-page ready condition in the responsive test was true before the page had rendered.

**Mutation checks** (files restored, verified identical with `cmp`):

| Change | Failing tests |
|---|---|
| Duplicate-submit guard removed | IE-12 |
| Silent retry with the new value after a stale exact count | IE-10 |
| Untracked products treated as out of stock | UNIT-INV-01, INVA-02, INVA-03, IE-04 |

## Not done in this phase

- **Dashboard low/out-of-stock indicators (5G.5)** are not started.
- **The storefront `inStock` filter (INV-A6, 5G.5)** is not changed.
- **Razorpay `deductStock` (INV-A4, 5H)** is not changed.
- **The audit trail is still temporary** `[stock-audit]` log lines; there is no stock movement collection.
- **The admin top bar's placeholder text** on the inventory route still reads "Search products, SKUs, orders, customers…". `AdminLayout.jsx` was not edited, to stay out of the shared layout; the top-bar search does feed the inventory search.

## Confirmations

- **5G.5 and 5H were not started.**
- **No stock movement collection was created.** The models are unchanged.
- **Checkout, cancellation, payment and stock reservation code is unchanged:** `orderService.js`, `orderStatus.js`, `payments.js` and `stockAdjustment.js` were not modified.
- **No production services were contacted:** only throwaway local MongoDB replica sets from the test harness, a local Vite server, and headless Chrome with external traffic blocked.
- **Nothing was staged, committed or pushed by me.** The staged count is 0.
  - Repository commit `844b76f` ("banner changed"), made during this phase outside my session, includes the 5G.4 source files listed above, in their final form, alongside other changes.
  - The new test files, the responsive-test addition, the README and this report are uncommitted.
