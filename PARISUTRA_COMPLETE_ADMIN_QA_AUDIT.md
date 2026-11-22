# Parisutra — Complete Admin Functional QA & Reliability Audit

- **Date:** 2026-11-21
- **Scope:** every `/admin/*` route, its backend API, and the existing test suites.
- **Branch / HEAD:** `main` @ `844b76fbc240a62e83ec9485b1bffbd86d144094` ("banner changed").
- **Mode:** read-only audit. No application code, tests, configuration, dependencies or Git state were changed. The working tree was checked before and after the audit and is unchanged (see §11).
- **Earlier reports this one builds on:** `PARISUTRA_ADMIN_QA_REPORT.md` (issues ADM-001…021, SEC-A…N), `PARISUTRA_INVENTORY_AUDIT.md`, and the 5G.2 / 5G.3 / 5G.4 reports. Where a finding is still open from those reports, its old ID is given.

---

## 1. Executive summary

**The real admin features are reliable and well tested:**
- Dashboard, products, categories, inventory and stock adjustment, orders, order detail and status changes, and the inventory report.
- All four test suites gave **exactly the baseline result on two consecutive runs**, and the client build passes.
- No previously passing test fails, and no test was flaky.

**Most of the admin panel is still not real:**
- **29 of the 47 admin routes (62%) make no backend call at all.** They show hard-coded sample data, and their buttons show success toasts for actions that never happen.
- These include Customers, Returns & Refunds, every Wholesale screen, every Report except Inventory, Media Library, FAQs, Blogs, Collection Pages, Product Reviews and Variations.
- This was confirmed in a real browser, by recording the network calls each route makes on the isolated stack.

**Newly found defects in screens that *are* real.** Confirmed in a real browser:
- **QA-01 (P1): the Banners editor can silently overwrite and unpublish a live homepage banner.**
  - Steps: *Add banner* → *Edit* on an existing banner → *Save*.
  - The live banner's image, subtitle and link are replaced with the new-banner defaults, and its status is set to Draft.
  - The banner then disappears from the storefront.
- **QA-02 (P1): banner images cannot be set from the admin.** Whatever image the admin uploads or types, the banner is saved with the placeholder `/images/product-1.jpg`.
- **QA-04 (P1): a COD order can never be recorded as paid.** There is no endpoint or control for it, so paid revenue stays ₹0 for every COD order, even after delivery.
- **QA-12 (P2): a single failed `/auth/me` call logs the admin out.** For example a 503 or a network blip deletes the session token.

**Still-open security and integrity issues.** These are confirmed by the 13 failing regression tests and by the browser/API checks:
- A **demoted or deleted admin keeps full write access for up to 7 days** (ADM-008). In the probe, a demoted admin still created a published announcement.
- There is **no login throttling** (ADM-009).
- **CMS and wholesale updates bypass schema validation.** Empty required fields, out-of-enum values, client-set `createdAt` values and `javascript:` links are all accepted, and an empty announcement was published to the storefront.
- The anonymous wholesale form accepts **mass-assigned fields**.

**No P0 defect was confirmed by execution.**
- One **P0-class operational risk** was found by reading the code (S-01): `npm run seed` deletes **all orders, products and categories**, with no production guard.
- Two P1 defects are close to the P0 line:
  - QA-01 loses storefront content silently.
  - QA-03 is a privilege-retention security gap.

### Defect tally (confirmed)

| Severity | Count | IDs |
|---|---|---|
| P0 | 0 | (S-01 is a P0-class *risk*, not executed) |
| P1 | 9 | QA-01…QA-09 |
| P2 | 9 | QA-10…QA-18 |
| P3 | 6 | QA-19…QA-24 |
| Suspected / needs testing | 11 | S-01…S-11 |

---

## 2. Method and isolation

| Activity | How |
|---|---|
| Static review | Every admin page, `AdminLayout`, `App.jsx` routes, `api/client.js`, `AuthContext`. All server routes, middleware, services and models used by the admin. |
| Test execution | `npm run test:unit`, `test:api`, `test:regression`, `test:e2e`, each run **twice**. Client production build via `vite build --outDir <scratchpad>`, so `client/dist` was not touched. |
| Browser and API probe | Throwaway scripts kept **outside the repo** (session scratchpad) that reuse the repo's own harness: 29 checks, plus two follow-ups. |
| Data-source mapping | For each of the 47 admin routes, the probe opened the page as an admin and recorded every request the page sent to the API (`performance.getEntriesByType('resource')`), then looked for seeded real records in the page text. |

**Isolation, verified in the harness code before running anything:**
- **MongoDB:** a throwaway `mongod` on `127.0.0.1` with a random port and a temporary `--dbpath`, deleted afterwards. `assertSafeTestMongoUri` refuses Atlas, SRV and non-local hosts. `MONGODB_TEST_URI` was unset.
- **API:** runs as a child process with a synthetic environment (`buildServerEnv`; nothing from the developer's shell is passed through). `server-entry.js` doesn't load dotenv, so `server/.env` is never read. It uses a test-only `JWT_SECRET`.
- **Cloudinary:** fake credentials or a local mock.
- **Razorpay and Firebase:** not configured.
- **Vite:** blank Firebase config, and `VITE_API_URL` pointed at the test API.
- **Chrome:** headless, with **every non-local request blocked**.
- **Result:** no production MongoDB, Atlas, Firebase, Cloudinary, Razorpay or production API was contacted.

---

## 3. Admin route / screen inventory and functional status

**Columns:**
- **Data** is what the browser probe observed:
  - **REAL** means the page calls the named endpoints.
  - **SAMPLE** means the page made zero API calls, and the seeded real data (customer, wholesale enquiry) did not appear.
- **States** means L = loading, E = empty, Err = error state present (✓ / ✗ / –).
- **Tests:** **U** = unit, **A** = stable API, **B** = browser E2E, **R** = responsive (390/430/768/1024/1440), **N** = NAV-01 direct-link and refresh only.

Every route passes NAV-01: it renders on direct navigation and on refresh, with no React errors.

### 3.1 Real screens (18 routes)

| Route | Component | Data (endpoints) | States L/E/Err | Actions verified | Tests | Status |
|---|---|---|---|---|---|---|
| `/admin` | `AdminDashboard` | REAL `/orders/stats`, `/products` | ✓/✓/✓ (+Retry) | KPIs, status counts, recent orders | A, B, R | ✅ Works. Revenue is ₹0 for COD orders (QA-04). The product preview uses the *public* list, so inactive products are not shown. |
| `/admin/products` | `AdminProductsPage` | REAL `/products/manage`, `/categories/manage` | ✓/✓/✓ | Search, filters, sort, pagination, CSV export, soft delete with a confirmation modal, restore | A, B, R | ✅ Works |
| `/admin/products/new`, `/:id/edit` | `AdminProductFormPage` | REAL `/products/manage/:id`, `/categories/manage`, `/uploads/*` | ✓/–/✓ (not found handled) | Create and edit, field errors, `expectedStock` conflict, image upload and discard | A, B | ✅ Works. No variations editor, even though the model has `variations` (QA-08). |
| `/admin/products/categories` | `AdminCategoriesPage` | REAL `/categories/manage`, `/uploads/config` | ✓/✓/✓ | Create, edit, deactivate, restore, guarded delete, image | A, B, R | ✅ Works |
| `/admin/products/bulk-upload` | `AdminProductsPage` (alias) | REAL (same as products) | — | **None.** The nav item "Bulk Upload (Excel)" shows the product list, which has no file input. | N | ❌ Mislabelled (QA-20) |
| `/admin/products/inventory` | `AdminInventoryPage` | REAL `/products/inventory`, `/products/:id/stock/*` | ✓/✓/✓ | Add, remove and exact count, 409 conflict, duplicate-submit guard | U, A, B, R | ✅ Works |
| `/admin/orders` and `/pending`, `/processing`, `/shipped`, `/delivered`, `/cancelled` | `AdminOrdersPage` (`presetStatus`) | REAL `/orders`, `/orders/stats` | ✓/✓/✓ | Search, status, payment and date filters, pagination in the URL, CSV export | A, B, R | ✅ Works. The top-bar search feeds it (verified). |
| `/admin/orders/:id` | `AdminOrderDetailPage` | REAL `/orders/:id`, `PATCH /orders/:id/status` | ✓/–/✓ (invalid id: "This order link is not valid") | Transitions with a confirmation dialog, in-flight guard, stock-restore message | A, B, R | ✅ Works. No payment or refund actions (QA-04, QA-06). |
| `/admin/content/banners` | `AdminBannersPage` + `CmsEditor` | REAL `/cms/banners`, `/categories` | ✗/✗/✗ | Create, edit, delete (`window.confirm`) | **none** | ❌ **Broken:** QA-01, QA-02, QA-13 |
| `/admin/content/announcements` | `AdminAnnouncementsPage` | REAL `/cms/announcements` | ✗/–/✓ | Create, edit, delete. No fields for schedule (`startAt`/`endAt`) or link. | **none** | ⚠️ Partial. The server accepts empty text (QA-10). |
| `/admin/content/messages` (nav label "Settings") | `AdminContactMessagesPage` | REAL `/contact` | ✗/✓/✗ | Read-only list, newest 100 | **none** | ⚠️ Partial. API failure shows "No messages yet" (QA-13). Capped at 100 (QA-15). |
| `/admin/reports/inventory` | `AdminInventoryReportsPage` | REAL `/products/inventory` | ✓/✓/✓ | KPI links, low-stock and out-of-stock lists | B, R | ✅ Works. Shows an honest "not available yet" note for movement history. |

### 3.2 Sample-data screens (29 routes): zero API calls

These screens render hard-coded arrays (`INITIAL_CUSTOMERS`, `INITIAL_RETURN_ORDERS`, `INITIAL_MEDIA_FILES`, …). Their actions update only React state and show success toasts. For example, `AdminCustomersPage.jsx:279` shows "Exported customers CSV successfully." and `AdminCustomersPage.jsx:295` shows "Customer status updated."

None of their writes persist, refresh loses all changes, and none of them have functional tests (NAV-01 only).

| Area | Routes | Backend exists? | Finding |
|---|---|---|---|
| Customers | `/admin/customers`, `/groups`, `/reviews`, `/email-marketing`, `/loyalty` (+ nav "Coupons & Offers", "Marketing") | **No** (`GET /api/users` → 404; CUST-01…03 fail) | QA-05 |
| Returns & refunds | `/admin/orders/returns` | **No** | QA-06 |
| Wholesale | `/admin/wholesale`, `/overview`, `/customers`, `/bulk-orders`, `/price-lists`, `/product-catalog`, `/quotations`, `/applications`, `/credit`, `/reports` | Enquiries only (`/api/wholesale/enquiries`) | QA-07: real enquiries are not visible anywhere |
| Reports | `/admin/reports`, `/sales`, `/products`, `/customers`, `/marketing`, `/export` | No (except `/orders/stats`) | QA-09 |
| CMS: FAQs | `/admin/content/faqs` (+ nav "Support / Help") | **Yes:** `/api/cms/faqs` CRUD → 200 | QA-08 |
| CMS: Blogs | `/admin/content/blogs` | **Yes:** `/api/cms/blogs` CRUD → 200 | QA-08 |
| CMS: Collection pages | `/admin/content/homepage` | **Yes:** `/api/cms/homepage-sections` → 200 | QA-08 |
| CMS hub | `/admin/content` | Yes (`/api/cms/stats`) | Sample counts (QA-08) |
| Media | `/admin/media` | **Yes:** `/api/uploads/assets` → 200 | QA-08 |
| Catalog extras | `/admin/products/variations`, `/admin/products/reviews` | Model field only, or none | QA-08 / QA-05 |

### 3.3 Not routed (dead code)

| File | Note |
|---|---|
| `pages/admin/AdminWholesalePage.jsx` | **The only real wholesale-enquiry UI** (`GET /wholesale/enquiries`, `PATCH …/status`). It is not imported by `App.jsx` (QA-07). |
| `pages/admin/orders/Admin{Pending,Processing,Shipped,Delivered,Cancelled}OrdersPage.jsx` | Old sample pages (≈4,400 lines), replaced by `AdminOrdersPage presetStatus`. They are no longer bundled (nothing imports them), but they remain in the source tree (QA-23). |

### 3.4 Shell (`AdminLayout`)

| Item | Observed |
|---|---|
| Auth guard | ✓ Shows "Checking access…" while the session loads, redirects to `/login` with `from`, and redirects non-admins to `/`. Hooks-order fix in place (ADM-003 fixed). |
| Top-bar search | ✓ Feeds the real Orders, Products and Categories pages through outlet context (verified on Orders: 1 row → 0 rows for a non-matching term). |
| Logout | ✗ **None** in the admin shell (QA-19, ADM-020). |
| Bell badge | ✗ Hard-coded **"5"** with no data behind it, and it links to the announcements editor (QA-20). |
| Avatar | ✗ Hard-coded initials **"AS"**; the admin's name comes from the session (QA-20). |
| "Upgrade Plan →" | ✗ A button with no handler (ADM-019). |
| Mislabelled nav | "Settings" → contact messages; "Marketing" → email marketing (sample); "Support / Help" → FAQs (sample); "Coupons & Offers" → loyalty (sample); "Bulk Upload (Excel)" → product list (QA-20). |
| Unknown `/admin/*` | ✗ No catch-all route. The shell renders with an **empty main area** and no not-found message (QA-21). |
| Responsive | ✓ RL-390…1440 and the drawer tests cover the shell and the real list screens. The sample screens are not covered beyond the shell. |

---

## 4. Real API vs sample data mapping (summary)

| Functional area | Backend | Admin UI | Wired? |
|---|---|---|---|
| Auth / session | `/auth/login`, `/auth/me`, `/auth/google` | Login page, `AdminLayout` guard | ✅ (no admin logout) |
| Dashboard | `/orders/stats` | `AdminDashboard` | ✅ |
| Products | `/products/manage*`, `POST/PUT/DELETE /products` | Products, product form | ✅ |
| Categories | `/categories/manage*`, `POST/PATCH/DELETE /categories` | Categories | ✅ |
| Inventory | `/products/inventory`, `/products/:id/stock/{adjust,set}` | Inventory, inventory report | ✅ |
| Orders | `/orders`, `/orders/:id`, `PATCH /orders/:id/status` | Orders, order detail | ✅ (no payment or refund actions) |
| Customers | **none** | 5 sample screens | ❌ |
| Returns / refunds | **none** (no `refunded` payment status, no return model) | Sample screen | ❌ |
| Banners | `/cms/banners` CRUD | Banners | ⚠️ Wired but broken (QA-01/02) |
| Announcements | `/cms/announcements` CRUD | Top banner | ✅ (validation gap on the server) |
| FAQs / Blogs / Homepage sections | `/cms/faqs`, `/cms/blogs`, `/cms/homepage-sections` | Sample screens | ❌ API unused |
| Media | `/uploads/assets` (list, register, delete), `/uploads/sign` | Sample Media Library; the real upload field is used inside product, category and banner forms | ⚠️ Partial |
| Contact messages | `GET /contact` (newest 100) | Messages | ✅ (read-only) |
| Wholesale enquiries | `/wholesale/enquiries` (+status) | **Unrouted** real page; 10 sample screens | ❌ |
| Settings / configuration | **none** | Nav item points to messages | ❌ |
| Reports (non-inventory) | none | 6 sample screens | ❌ |

---

## 5. Test execution results

Commands were run from the repo root with the isolated harness, in two complete passes, run one after the other.

| Suite | Command | Run 1 | Run 2 | Baseline | Δ |
|---|---|---|---|---|---|
| Unit | `npm run test:unit` | **46/46** pass (0.35 s) | 46/46 | 46/46 | none |
| Stable API | `npm run test:api` | **235/235** pass, 25 suites (40.0 s) | 235/235 | 235/235 | none |
| Browser E2E (incl. responsive) | `npm run test:e2e` | **86/86** pass, 7 suites (79.4 s), 0 skipped | 86/86 | 86/86 | none |
| Regression (known bugs) | `npm run test:regression` | **59/72** (13 fail) | 59/72, same 13 | 59/72 | none |
| Client build | `vite build` | ✅ built in 1.57 s | — | passing | none |

- **Newly failing tests:** none.
- **Previously passing tests that now fail:** none.
- **Flaky tests:** none observed. Every result was identical across both passes, and the 13 failing regression tests were the same set by name.
- **Build warning, not a failure:** the client ships as one 1.81 MB JS chunk (335 kB gzip), with no code splitting (QA-23).
- **Uncommitted 5G.4 test files:** `inventory-admin`, `inventory-status`, `admin-inventory` and the additions to `admin-responsive` ran as part of these totals and pass.

---

## 6. Known regression failures (13): all still open

| Test | Suite file | Asserts | Actual | Issue |
|---|---|---|---|---|
| AUTH-13 | `auth.regression` | A demoted admin's token gets 403 | **200** | ADM-008 → QA-03 |
| AUTH-14 | `auth.regression` | A deleted admin's token gets 401/403 | **200** | ADM-008 → QA-03 |
| AUTH-15 | `auth.regression` | 429 within 25 failed logins | Always 401 | ADM-009 → QA-14 |
| CUST-01 | `customers.regression` | Admin lists customers without sensitive fields | **404**, no endpoint | ADM-011 → QA-05 |
| CUST-02 | `customers.regression` | Admin views one customer | **404** | ADM-011 → QA-05 |
| CUST-03 | `customers.regression` | The customer list is admin-only | **404** | ADM-011 → QA-05 |
| WHS-01 | `security.regression` | Anonymous enquiry can't set `status` or `user` | Accepted | SEC-F → QA-11 |
| SEC-I | `security.regression` | Arbitrary `*.vercel.app` origins are not allowed by CORS | Reflected | QA-22 |
| SEC-J | `security.regression` | Security headers present, `X-Powered-By` removed | Missing | QA-22 |
| SEC-M | `security.regression` | Banner `ctaLink` rejects `javascript:` | **201** stored | QA-10 |
| CMS-03 | `validation.regression` | Banner update with bad `placement`/`status` gets 400 | **200**, persisted `"bogus"` | ADM-016 → QA-10 |
| CMS-07 | `validation.regression` | Homepage-section key outside the enum gets 400/404 | **200**, created `not-a-key` | ADM-016 → QA-10 |
| WHS-02 | `validation.regression` | Enquiry status `"hacked"` gets 400 | **200**, persisted | ADM-018 → QA-11 |

Earlier audit items that are now **fixed** (their regression tests have moved to the stable suite and pass):
- ADM-001 (crash on a malformed id)
- ADM-003 (blank page on refresh)
- ADM-004 (dashboard KPIs)
- ADM-005 / ADM-006 (stock restore and the status state machine)
- ADM-007 (order numbers)
- ADM-010 / ADM-013 / ADM-014 (product validation, fractional quantities, soft-deleted products)
- ADM-012 (oversell race)
- ADM-015 (category slugs and activation)
- ADM-021 (500 on login)
- SEC-D (`costPrice` exposure)
- SEC-G / SEC-H (query and regex injection)

---

## 7. Newly discovered defects (confirmed)

The probe and follow-up scripts are not in the repo. Each defect's evidence quotes their exact output.

### QA-01 — Banners editor overwrites and unpublishes a live banner when switching from "Add" to "Edit" · **P1**
- **Screen:** `/admin/content/banners`
- **Reproduction:**
  1. A published hero banner "LIVE-HERO" exists.
  2. Click **Add banner**.
  3. Without cancelling, click **Edit** on LIVE-HERO.
  4. The form header now says "Edit banner", and the image field shows LIVE-HERO's image.
  5. Type a title and click **Save**.
- **Expected:** the form shows LIVE-HERO's data, and only the title changes.
- **Actual:** the form keeps the blank new-banner state, and that state is sent as a `PUT` to LIVE-HERO.
  - Before: `{title:"LIVE-HERO", subtitle:"Live subtitle", imageUrl:"/images/live-hero.jpg", ctaLink:"/category/laces", status:"published"}`
  - After: `{title:"LIVE-HERO (edited)", subtitle:"", imageUrl:"/images/product-1.jpg", ctaLink:"/", status:"draft"}`
  - Public homepage hero list afterwards: `[]`. The banner disappeared from the storefront.
- **Variant:** Edit A → Edit B shows A's data under B. Saving sends A's `_id` in the body to B's URL, which fails as a **503 "Service temporarily unavailable"**. That failure is uncaught, and the editor stays open with no message.
- **Evidence:** probe `followup2.mjs`; `followup.mjs` F-3/F-4.
- **Cause:** `CmsEditor` copies `initial` into `useState` once (`CmsEditor.jsx:4`), and `AdminBannersPage` renders it without a `key`, so a new `editing` value never resets the form. The server `PUT` also takes the whole `req.body` (QA-10).
- **Files:** `client/src/components/admin/CmsEditor.jsx`, `client/src/pages/admin/cms/AdminBannersPage.jsx`, `server/src/routes/cms.js:74`.
- **Fix:**
  - Key the editor by record (`key={editing._id || 'new'}`), or sync it from props.
  - Strip `_id`, `createdAt`, `updatedAt` and `__v` from the payload.
  - On the server, whitelist fields and use `runValidators`.
- **Regression test (browser):**
  - Add → Edit(existing) → Save: the existing banner's other fields are unchanged.
  - Edit A → Edit B: the form shows B.

### QA-02 — The banner image the admin uploads or types is never saved · **P1**
- **Screen:** `/admin/content/banners`
- **Reproduction:**
  1. Click **Add banner**.
  2. Enter `/images/PROBE-NEW-IMAGE.jpg` in the image field (or upload a file).
  3. Enter a title and click **Save**.
- **Expected:** `imageUrl` = the entered or uploaded image.
- **Actual:** saved `imageUrl` = `"/images/product-1.jpg"`, the default.
  - The same happens on edit: the old image is kept.
  - A real Cloudinary upload is still registered as a `MediaAsset` but is never referenced, leaving an orphan.
- **Evidence:** PROBE-10 `{"savedImageUrl":"/images/product-1.jpg","entered":"/images/PROBE-NEW-IMAGE.jpg"}`.
- **Cause:** `CloudinaryUploadField` updates the parent's `editing.imageUrl`, but `save(form)` uses `CmsEditor`'s private copy (same root cause as QA-01).
- **Files:** `AdminBannersPage.jsx:57-66,92-104`, `CmsEditor.jsx`.
- **Fix:** keep a single form state. For example, merge `editing.imageUrl` into the payload in `save`, or move the upload field into the editor.
- **Regression test:** browser create and edit tests asserting the database `imageUrl` equals the uploaded URL.

### QA-03 — Revoked admins keep full admin write access for up to 7 days · **P1 (security)** · ADM-008
- **Screen:** every admin API.
- **Reproduction:**
  1. Log in as an admin.
  2. Set that user's role to `customer` (or delete the user).
  3. Reuse the old token.
- **Expected:** 403 or 401 immediately.
- **Actual:**
  - AUTH-13 gets 200 on `/orders`; AUTH-14 gets 200 on `/contact`.
  - In the probe, the demoted admin's token **created a published announcement (201)**.
  - The UI did redirect to `/`, because `/auth/me` returns the role from the database, but the API still accepts the token.
- **Evidence:** AUTH-13/14 (both runs); PROBE-29 `{"uiRedirectedTo":"/","cmsWriteStatus":201}`.
- **Cause:** `adminRequired` trusts the `role` claim in the JWT (`middleware/auth.js:21`). Tokens last `7d`, and logout is client-side only.
- **Files:** `server/src/middleware/auth.js`, `server/src/routes/auth.js:9`.
- **Fix:**
  - Load the user (role and status) from the database in `adminRequired`. A small cache is acceptable.
  - Add a `tokenVersion` (or `passwordChangedAt`) check.
  - Shorten admin token lifetime.
- **Regression test:** AUTH-13/14 already exist. Add a write-path variant (CMS POST, order status PATCH).

### QA-04 — A COD order can never be recorded as paid, so revenue stays ₹0 · **P1**
- **Screen:** `/admin/orders/:id`, `/admin` dashboard.
- **Reproduction:**
  1. Place a COD order.
  2. Move it pending → processing → shipped → delivered.
  3. Try to record the payment.
- **Expected:** the admin can mark a delivered COD order as paid (cash collected), and it counts as revenue.
- **Actual:**
  - `paymentStatus` stays `pending`. `PATCH /orders/:id/status` ignores `paymentStatus`.
  - There is no other endpoint: `PATCH /orders/:id/payment`, `PATCH /orders/:id` and `PUT /orders/:id` all return 404.
  - The dashboard shows `revenue.paid: 0`, `revenue.unpaid: 599`.
  - For a COD-only store, paid revenue is permanently ₹0, and "unpaid" only grows.
- **Evidence:** follow-up F-1.
- **Files:** `server/src/routes/orders.js`, `server/src/services/orderStatus.js`, `client/src/pages/admin/AdminOrderDetailPage.jsx`.
- **Fix:** add an admin "Record payment" action that only moves `pending → paid`, records who and when, and works on delivered or shipped COD orders. Optionally, set paid automatically on COD delivery, if the business agrees.
- **Regression test:**
  - API: a delivered COD order is marked paid and `revenue.paid` includes it.
  - API: a customer can't mark an order paid.
  - Browser: the action button and its confirmation.

### QA-05 — Customer management doesn't exist; the 5 customer screens are sample data · **P1** · ADM-011
- **Screen:** `/admin/customers*`
- **Reproduction:** seed a real customer (`customer@parisutra.test`), then open `/admin/customers`.
- **Expected:** real customers with paging and search, a detail view and order history, and no sensitive fields.
- **Actual:**
  - The page makes 0 API calls and doesn't show the seeded customer.
  - Its buttons show success toasts for exports and status changes that don't happen.
  - `GET /api/users` returns 404.
- **Evidence:** PROBE-01/03; CUST-01…03.
- **Files:** `client/src/pages/admin/customers/*`, a new admin users route.
- **Fix:**
  - Add admin-only `GET /api/users` (paged, with a projection that excludes `password`, `firebaseUid`, `addresses` unless needed) and `GET /api/users/:id` with order summary.
  - Wire the screens to them.
  - Hide or label the sample-only screens (groups, loyalty, email marketing) until they have a backend.
- **Regression test:** CUST-01…03 exist. Add browser tests for the list, search and detail screens.

### QA-06 — Returns & refunds are not implemented; cancelled paid orders have no refund tracking · **P1**
- **Screen:** `/admin/orders/returns`, `/admin/orders/:id`
- **Actual:**
  - The returns screen uses `INITIAL_RETURN_ORDERS`, makes 0 API calls, and its actions show fake toasts.
  - The `Order` model has no return or refund fields, and `paymentStatus` has no `refunded` value.
  - The dashboard reports "N cancelled orders still marked paid".
  - The order detail page says refunds must be done in the payment provider.
- **Evidence:** PROBE-01; `models/Order.js:28-29`; `AdminOrderDetailPage.jsx:44`.
- **Fix:**
  - Decide the scope first.
  - At a minimum, add a `refunded` / `partially_refunded` payment status and an admin "record refund" action with an audit trail.
  - Until then, hide the sample returns screen or label it as a preview.
- **Regression test:** API state-machine tests for refund status, and a browser test of the action.

### QA-07 — Wholesale enquiries from the storefront can't be seen anywhere in the admin · **P1**
- **Screen:** `/admin/wholesale*`
- **Reproduction:** submit the public wholesale form (`POST /api/wholesale/enquiries`), then visit all 10 wholesale admin routes.
- **Expected:** the enquiry appears, for example under Applications.
- **Actual:**
  - No screen shows it (`screensShowingIt: []`), and all 10 routes make 0 API calls.
  - The working page `AdminWholesalePage.jsx` (list and status update) exists but isn't routed.
  - Real B2B leads are silently lost from the admin's view.
- **Evidence:** PROBE-02; §3.3.
- **Files:** `client/src/App.jsx`, `client/src/pages/admin/AdminWholesalePage.jsx`, `pages/admin/wholesale/*`.
- **Fix:** route the real enquiries page (for example at `/admin/wholesale/applications`) and add pagination. Label the remaining wholesale screens as previews.
- **Regression test:** browser test — a submitted enquiry is visible in the admin, and a status change persists.

### QA-08 — FAQs, Blogs, Collection Pages, Content hub and Media Library ignore their existing APIs · **P1**
- **Screens:** `/admin/content/faqs`, `/content/blogs`, `/content/homepage`, `/content`, `/admin/media`, `/admin/products/variations`
- **Actual:**
  - The backend CRUD returns 200 for `/cms/faqs`, `/cms/blogs`, `/cms/homepage-sections` and `/uploads/assets`.
  - The screens make **0 calls** and show sample data with fake save, publish and delete toasts.
  - Admins believe they have published FAQs or blog posts that the storefront will never show.
  - The product model has `variations`, but no real UI edits them.
- **Evidence:** PROBE-24…27.
- **Files:** `client/src/pages/admin/cms/{AdminFaqsPage,AdminBlogPage,AdminHomepagePage,AdminContentHub}.jsx`, `AdminMediaPage.jsx`, `products/AdminVariationsPage.jsx`.
- **Fix:** wire each screen to its API, after fixing QA-10 so writes are validated. Until then, remove the fake success toasts.
- **Regression test:** for each screen, a browser create → reload → visible on the storefront test.

### QA-09 — Sales, Product, Customer, Marketing and Export reports show invented numbers · **P1**
- **Screens:** `/admin/reports`, `/sales`, `/products`, `/customers`, `/marketing`, `/export`
- **Actual:**
  - The screens make 0 API calls and show hard-coded revenue, top products and so on.
  - The "export" buttons show success toasts without exporting anything.
  - A business decision based on these numbers would be wrong. (The real dashboard and inventory report are correct.)
- **Evidence:** PROBE-01.
- **Fix:** build from `/orders/stats` plus new aggregations, or hide these screens or mark them clearly as sample data.
- **Regression test:** an API aggregation test per report, and a browser test checking the KPIs equal the seeded data.

### QA-10 — CMS create/update skip validation; empty and invalid content reaches the storefront · **P2** · ADM-016, SEC-E, SEC-M
- **Endpoints:** `POST`/`PUT /api/cms/{banners,announcements,faqs,blogs}`, `PUT /cms/homepage-sections/:key`
- **Reproduction and actual results:**
  - `PUT /cms/announcements/:id {text:""}` returns **200**, and the public `/cms/public/announcements` then returns `[""]`: an empty strip on the storefront (PROBE-17).
  - `PUT /cms/banners/:id {title:"", imageUrl:""}` returns 200 and the values are stored (PROBE-18).
  - Out-of-enum `placement`/`status` values are stored (CMS-03).
  - An arbitrary homepage section key is upserted (CMS-07).
  - A `javascript:` `ctaLink` is stored (SEC-M).
  - Client-supplied `createdAt: 2000-01-01` is stored on a blog post (PROBE-19).
- **Expected:** 400 with field errors; only whitelisted fields accepted.
- **Cause:** `findByIdAndUpdate(id, req.body, { new: true })` without `runValidators`, plus `Model.create(req.body)`.
- **Files:** `server/src/routes/cms.js`.
- **Fix:**
  - Use per-model input parsers, like `productInput.js`.
  - Add `runValidators: true`, and drop `context: 'query'` upserts for unknown keys.
  - Allow only relative or `https:` links.
- **Regression test:** CMS-03, CMS-07 and SEC-M exist. Add tests for empty required fields on update and for the `createdAt` whitelist.

### QA-11 — Wholesale enquiry endpoints accept mass-assigned and out-of-enum fields · **P2** · SEC-F, ADM-018
- **Actual:**
  - Anonymous `POST /wholesale/enquiries` spreads `req.body`, so the caller can set `status` and `user` (WHS-01).
  - The admin status PATCH stores `"hacked"` (WHS-02).
  - `user: req.userId` is always undefined, because the route has no auth middleware.
- **Files:** `server/src/routes/wholesale.js`.
- **Fix:** whitelist fields; use `runValidators`; optionally attach the user via optional auth.
- **Regression test:** WHS-01/02 exist.

### QA-12 — A transient `/auth/me` failure logs the admin out · **P2**
- **Reproduction:** while logged in as an admin, make `/auth/me` return 503 (simulated in the browser), then load `/admin`.
- **Expected:** keep the token and show a "can't reach server — retry" message. Clear the token only on 401.
- **Actual:** the token is removed and the admin lands on `/login` (`{"tokenRemoved":true,"landedOn":"/login"}`). Any brief API outage or network blip during page load ends every admin session.
- **Cause:** `AuthContext.jsx:31-34` calls `logout()` on any error.
- **Fix:** call `logout()` only when `err.status === 401`. Otherwise keep the token and expose an error or retry state.
- **Regression test:** a browser test mocking 503 and network failure on `/auth/me` that checks the token is kept. A 401 still logs out.

### QA-13 — Banners and Contact messages have no loading or error states; failures are silent · **P2** · ADM-017
- **Actual:**
  - When `GET /cms/banners` returns 500, Banners shows an empty table with no message, and two uncaught promise rejections appear in the console.
  - When `GET /contact` fails, the page says **"No messages yet."**, which is misleading.
  - Failed banner saves (F-3) and deletes are uncaught, and the editor stays open with no feedback.
  - There is no duplicate-submit guard on banner save.
- **Evidence:** PROBE-12/13; F-3.
- **Files:** `AdminBannersPage.jsx`, `AdminContactMessagesPage.jsx`.
- **Fix:** follow the pattern used on the Products and Orders pages: loading skeleton, `role="alert"` error with Retry, disabled submit while saving, and a confirmation modal instead of `window.confirm`.
- **Regression test:** browser tests for API failure on list, save and delete, and for a double-clicked Save sending one request.

### QA-14 — No login throttling · **P2** · ADM-009
- **Evidence:** AUTH-15 — 25 consecutive wrong passwords all return 401, never 429.
- **Fix:** rate-limit `POST /auth/login` per IP and per account, with a lockout or backoff.
- **Regression test:** AUTH-15 exists.

### QA-15 — Contact messages are capped at 100, with no pagination or read/archive · **P2**
- **Evidence:** PROBE-20 — 106 created; `GET /contact?page=2` returns 100, with no pagination object. Message 101 onwards can't be reached.
- **Files:** `server/src/routes/contact.js:21`, `AdminContactMessagesPage.jsx`.
- **Fix:** paged API with `{ page, limit, total }`, read/archived flags, and search.
- **Regression test:** API paging test with more than 100 messages; a browser test for the second page.

### QA-16 — Razorpay verify leaks an internal error and returns 500 when unconfigured · **P2** (note only; 5H scope)
- **Evidence:** PROBE-21 — `POST /payments/razorpay/verify` returns **500** `{"message":"The \"key\" argument must be of type string … Received undefined"}`.
- **Expected:** 503 "not configured", or 400.
- **Files:** `server/src/routes/payments.js:59-94`. It uses a plain `Router` and returns `err.message` to the client.
- **Fix (during 5H):** check `isRazorpayEnabled()` first and send errors through the central handler.
- **Regression test:** API test for an unconfigured verify call.

### QA-17 — Stock audit trail only goes to stdout · **P2** (data integrity)
- **Actual:**
  - Every manual stock change and product-edit stock change writes `[stock-audit] {...}` with `console.log` (`stockAdjustment.js:71-73`). Nothing is stored.
  - On Vercel, logs expire, so there is no lasting record of who changed stock, when or why.
  - The inventory report correctly says movement history is "not available yet".
- **Fix:** store a `StockMovement` record in the same transaction or conditional update.
- **Regression test:** an API test that an adjustment creates a movement row with actor, reason and the before and after values.

### QA-18 — Server returns 503 "Service temporarily unavailable" for a client mistake · **P2**
- **Evidence:** F-4 — `PUT /cms/banners/:B` with a body containing another `_id` returns **503**. The Mongo immutable-field error is classified as a database outage, so admins are told the service is down.
- **Files:** `server/src/middleware/errorHandler.js` (generic `MongoServerError` → 503), `cms.js`.
- **Fix:** strip `_id` from update bodies (QA-10). Map `MongoServerError` codes 66 and 2 to 400.
- **Regression test:** API test that a PUT with a foreign `_id` returns 400 and leaves the record unchanged.

### QA-19 — No logout control in the admin panel · **P3** · ADM-020
- **Evidence:** PROBE-05 `logout:false`. Admins must go to `/account/logout` on the storefront.
- **Fix:** add a logout item to the avatar menu. Pair it with server-side revocation (QA-03).

### QA-20 — Placeholder shell elements and mislabelled navigation · **P3** · ADM-019
- **Evidence:** PROBE-05…08:
  - The bell badge is always "5", and the avatar is always "AS".
  - "Upgrade Plan →" does nothing.
  - "Settings" goes to `/admin/content/messages`, "Marketing" to email marketing, "Support / Help" to FAQs, and "Coupons & Offers" to loyalty.
  - "Bulk Upload (Excel)" opens the product list, which has no file input.
- **Files:** `client/src/components/admin/AdminLayout.jsx` (nav arrays and lines ≈570-790), `App.jsx:112`.
- **Fix:** remove or disable items with no backend, label the rest correctly, and derive the initials from `user.name`.

### QA-21 — Unknown admin URLs render an empty page · **P3**
- **Evidence:** PROBE-04 — the main area of `/admin/this-route-does-not-exist` is empty. There is no `*` route under `/admin`, nor in the storefront.
- **Fix:** add `<Route path="*">` with a not-found message and a link back to the dashboard.
- **Regression test:** extend NAV-01 with an unknown path.

### QA-22 — Permissive CORS for `*.vercel.app` and missing security headers · **P3** · SEC-I, SEC-J
- **Evidence:** SEC-I and SEC-J fail.
- **Impact:** limited, because auth uses Bearer tokens, not cookies.
- **Fix:** restrict CORS to the project's preview prefix; add `helmet` (or equivalent headers); disable `x-powered-by`.

### QA-23 — Dead code and one large bundle · **P3**
- **Actual:**
  - Six unrouted admin pages remain in `client/src` (§3.3), about 4,400 lines of sample code.
  - 29 sample screens are bundled into a single 1.81 MB chunk.
- **Fix:** delete the orphaned files, and lazy-load admin routes (`React.lazy`).

### QA-24 — The announcements editor can't set the schedule or link that the storefront uses · **P3**
- **Actual:**
  - The model and `activeAnnouncementFilter` support `startAt`, `endAt` and `linkUrl`.
  - The admin form only edits text, order and status.
  - The storefront `TopBar` doesn't render `linkUrl`; it doesn't appear in any non-admin component.
- **Files:** `AdminAnnouncementsPage.jsx`, `models/Announcement.js`, `utils/cmsPublish.js`.
- **Fix:** add the schedule fields to the form, and either render `linkUrl` or remove it from the model.

---

## 8. Security and data-integrity findings

### 8.1 Verified

| ID | Finding | Severity | Defect |
|---|---|---|---|
| — | Every admin API route is behind `authRequired` + `adminRequired` (all route files checked); customer tokens get 403 on admin endpoints (authorization suite; PROBE-28) | ✅ OK | — |
| — | Public product endpoints exclude `costPrice`; `/inventory` returns no prices | ✅ OK | — |
| — | Order tracking returns a minimal view (no address, phone or email) | ✅ OK | — |
| — | Central error handler hides DB and stack details (except QA-16) | ✅ OK | — |
| — | Query-operator and regex injection blocked on product, order and inventory filters | ✅ OK | — |
| — | Stock: atomic COD reservation, exactly-once restore on cancel (transaction), compare-and-set on edits and exact counts, duplicate-submit guards | ✅ OK | — |
| V-1 | Demoted or deleted admins keep write access for 7 days | P1 | QA-03 |
| V-2 | No login throttling | P2 | QA-14 |
| V-3 | CMS mass assignment and validation bypass; `javascript:` links stored | P2 | QA-10 |
| V-4 | Anonymous wholesale mass assignment | P2 | QA-11 |
| V-5 | Internal error text leaked by Razorpay verify | P2 | QA-16 |
| V-6 | Silent overwrite of live CMS content from the UI | P1 | QA-01 |
| V-7 | No lasting stock audit trail | P2 | QA-17 |
| V-8 | CORS wildcard and missing headers | P3 | QA-22 |
| V-9 | Destructive CMS deletes use `window.confirm` with no undo; banners and announcements are **hard-deleted** | P3 | QA-13 |

### 8.2 Suspected issues (code reading only; not executed or needing further testing)

| ID | Potential issue | Why suspected | Risk | How to confirm |
|---|---|---|---|---|
| **S-01** | **`npm run seed` deletes all orders, products and categories** (`seed.js:483`), with no check against a production `MONGODB_URI`. It also creates admin `admin@parisutra.in` / **`Admin@12345`** if `SEED_ADMIN_PASSWORD` is unset. | Code. It is a root-level npm script that loads `server/.env` (the production URI on a developer machine). | **P0-class** (irreversible data loss if run once by mistake) | Review only. **Do not run.** Add an `ALLOW_DESTRUCTIVE_SEED` check, refuse `*.mongodb.net`, and require the password to be set. |
| S-02 | Razorpay orders: `deductStock` isn't atomic (oversell), and there is no `stockReservation`, so cancelling a paid order reports `not-recorded` and **doesn't restore stock**. Intent completion isn't atomic, so a repeated verify could create 2 orders. The total is recomputed at verify and may differ from the amount paid. | `payments.js:59-94`, `orderService.js:52-91` | P1 (5H scope) | API tests with a local Razorpay signature using a test secret |
| S-03 | Cloudinary signed uploads don't sign `allowed_formats` or a maximum size, so files that are never registered stay in Cloudinary as orphans. | `uploads.js:68-93` | P3 | Cloudinary mock test |
| S-04 | No global 401 handling. When the token expires mid-session, admin pages show "Invalid or expired token" without redirecting to login. | `api/client.js` | P3 | Browser test with an expired JWT after the page has loaded |
| S-05 | Concurrent CMS edits are last-write-wins, with no version check. | `cms.js` PUTs | P3 | API test with two PUTs |
| S-06 | `GET /wholesale/enquiries` is capped at 200 with no paging (once QA-07 is routed). | `wholesale.js:24` | P3 | API test |
| S-07 | `/auth/google` returns `err.message` and `err.code` to the client. | `auth.js:115-119`; SEC-K | P3 | Needs Firebase; mock test |
| S-08 | The public `?inStock=true` filter (`stock > 0`) hides untracked products, which inventory and checkout treat as always available. | `products.js:47` | P3 | API test |
| S-09 | The JWT is stored in `localStorage`, where any XSS could read it. | SEC-L | P3 | Design decision |
| S-10 | The dashboard product preview uses the public `/products?limit=6`, so it never shows inactive products. | `AdminDashboard.jsx:34` | P3 | Browser test |
| S-11 | Banner and announcement deletes have no duplicate-click guard. A double-click sends two DELETEs; the second gets 404 and an uncaught error. | `AdminBannersPage.jsx:69-73` | P3 | Browser test |

---

## 9. Missing test coverage

### 9.1 Coverage of the real screens

| Screen | Covered | Missing (priority order) |
|---|---|---|
| Auth / session | Login, guard redirects, direct links (A, B) | 503 or network error on `/auth/me` (QA-12); expired token mid-session (S-04); admin logout; a demoted admin on write endpoints (QA-03) |
| Dashboard | Stats correctness, states (A, B) | COD payment recording (QA-04); large datasets; date-range edge cases in the UI |
| Products | List, create, edit, delete, uploads, stock conflict (A, B) | A concurrent edit by two admins on non-stock fields (last-write-wins); a network failure during save; a double-clicked delete *on the modal*; 1,000+ products paging in the browser |
| Categories | Full CRUD, slug history (A, B) | Network failure on deactivate and delete |
| Inventory | Comprehensive (U, A, B, R) | Large datasets (1,000+) in the browser; a stock change from a parallel checkout while the dialog is open (covered at API level only) |
| Orders / detail | List, filters, transitions (A, B, R) | Two admins changing the same order at once in the UI; a network failure during a transition; malformed query parameters typed into the URL (`?page=-1&status[$ne]=x`) in the browser |
| **Banners** | **None** | **Everything:** QA-01, QA-02, QA-13, S-11; upload flow; storefront visibility after publish |
| **Announcements** | **None** (API: CMS suite only) | CRUD in the browser; empty text; storefront visibility; schedule fields |
| **Contact messages** | **None** | Error state; more than 100 messages |
| Inventory report | B, R | Empty database |

### 9.2 Not testable yet

These areas have no real backend, so there is no meaningful functional test to write until they are wired:

- Customers (5 screens)
- Returns
- Wholesale (10 screens)
- Reports (6 screens)
- Media
- FAQs, Blogs, Homepage
- Variations
- Reviews

For now, only NAV-01 (renders on direct link and refresh) protects them. Recommended guard test now: a **"no fake success" browser test** — for each sample screen, either assert that a "preview / sample data" banner is visible, or assert that the screen sends an API request. That stops new fake screens from shipping unlabelled.

### 9.3 Cross-cutting gaps
- No browser test for unknown `/admin/*` routes (QA-21).
- No responsive tests for the CMS screens (Banners, Announcements, Messages).
- No accessibility checks beyond the inventory dialog.
- No tests of the `seed` scripts' safety (S-01).
- Razorpay paths are untested (5H).

---

## 10. Prioritized defect backlog

| Rank | ID | Sev | Screen / area | Summary | Effort | Regression test to add |
|---|---|---|---|---|---|---|
| 1 | S-01 | P0-risk | `server/src/seed.js` | Destructive seed with no production guard; default admin password | S | Seed refuses Atlas/SRV URIs and runs without `--force` |
| 2 | QA-03 | P1 | All admin APIs | Revoked admins keep access for 7 days | S–M | AUTH-13/14 + write variants |
| 3 | QA-01 | P1 | Banners | Stale editor overwrites and unpublishes a live banner | S | Browser Add→Edit→Save keeps other fields |
| 4 | QA-02 | P1 | Banners | Uploaded image never saved | S | Browser upload → DB `imageUrl` |
| 5 | QA-04 | P1 | Orders / dashboard | COD payment can't be recorded; revenue ₹0 | M | API + browser "record payment" |
| 6 | QA-07 | P1 | Wholesale | Real enquiries invisible (route the existing page) | S | Browser: submitted enquiry visible |
| 7 | QA-10 | P2 | CMS API | Validation and mass-assignment bypass (needed before QA-08) | M | CMS-03/07, SEC-M + empty fields |
| 8 | QA-12 | P2 | Session | A transient error logs the admin out | S | Browser: `/auth/me` 503 keeps the token |
| 9 | QA-13 | P2 | Banners / messages | No loading or error states; silent failures | S | Browser: API failures, double-click |
| 10 | QA-08 | P1 | FAQs / blogs / homepage / media | Wire to existing APIs | M–L | Browser create → storefront |
| 11 | QA-05 | P1 | Customers | Build the admin users API and wire the list and detail screens | M–L | CUST-01…03 + browser |
| 12 | QA-06 | P1 | Returns / refunds | Define scope; add refund status; meanwhile hide the sample screen | M–L | API state machine |
| 13 | QA-09 | P1 | Reports | Hide or label sample reports; build sales report from stats | M | Aggregation tests |
| 14 | QA-14 | P2 | Login | Rate limiting | S | AUTH-15 |
| 15 | QA-11 | P2 | Wholesale API | Field whitelist and enum validation | S | WHS-01/02 |
| 16 | QA-17 | P2 | Inventory | Store stock movements | M | Movement row per adjustment |
| 17 | QA-15 | P2 | Messages | Pagination, read/archive | S | More than 100 messages |
| 18 | QA-18 | P2 | Error handler | 503 for client errors | S | Foreign `_id` → 400 |
| 19 | QA-16 | P2 | Payments | Error leak (do this within 5H) | S | Unconfigured verify → 503 |
| 20 | QA-19/20/21 | P3 | Shell | Logout; placeholders; mislabelled nav; 404 route | S | NAV-01 extension, shell test |
| 21 | QA-22 | P3 | API | CORS and headers | S | SEC-I/J |
| 22 | QA-23/24 | P3 | Client | Dead code, code splitting, announcement fields | S–M | Bundle-size budget (optional) |

S/M/L are rough effort guesses, not estimates.

---

## 11. Audit hygiene and what was not tested

**Working tree, before and after the audit:**
- HEAD stayed `844b76fbc240a62e83ec9485b1bffbd86d144094`.
- `git status --porcelain -uall` output was identical.
- `git diff` was byte-identical.
- The SHA-1 hashes of all six modified or untracked files were identical.
- Nothing was staged.
- The only file this audit adds is this report.

**Leftovers:**
- No `mongod` or Vite process was left running.
- Nine older `parisutra-test-mongod-*` folders in `$TMPDIR` are dated 2026-11-20, before this audit. They were left alone.

**Not tested:**
- Real Cloudinary, Razorpay and Google sign-in.
- Behaviour on Vercel serverless (cold starts, the 10 s function limit).
- Real mobile devices: only headless Chrome viewport emulation was used.
- Large production-scale datasets.
- Screen-reader and accessibility testing, beyond the existing inventory dialog checks.
- Interactive behaviour of each of the 29 sample screens: they were classified by network activity and code, not clicked through.
- Email and notification delivery: none is implemented.
