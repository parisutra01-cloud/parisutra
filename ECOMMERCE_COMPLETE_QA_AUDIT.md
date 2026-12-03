# Parisutra E-commerce QA and Production Readiness Audit

**Latest audit:** 29 November 2026 — see section 17 for current scope, results and score. Sections 1–16 are the historical 26 November snapshot; section 17 supersedes conflicts.
**Current verdict:** **NOT READY FOR PRODUCTION**
**Current score:** **56/100**, based on tests re-run on 29 November and remaining evidence gaps.
**Audit mode:** Read-only application audit; no source fixes, commits or pushes were made.

## 1. Executive summary

Parisutra is a React/Vite storefront with an Express/Mongoose API. The code and test harness contain substantial safeguards for authentication, stock concurrency, validation, and admin CRUD. The production frontend build succeeds. The isolated MongoDB/API and browser suites execute, and many focused flows pass.

This is not a production approval. The previously mock/local-state admin routes are now explicitly routed to an unavailable state, avoiding misleading sample records; only `/admin/wholesale/enquiries` is backed by the real enquiry module. Online payment-provider behavior and real identity/media integrations remain unverified. All executed unit, API, regression and browser tests pass; payment-dependent tests are excluded under the owner's instruction. The legacy Codex reports in the repository are not treated as current evidence where newer code or tests supersede them.

No P0 issue was confirmed during this bounded audit. The mock pages no longer present fabricated records, but remain unavailable until implemented. Online checkout/payment-provider verification, unvisited admin workflows, production integrations, deployment configuration and scale testing remain release blockers or evidence gaps.

## 2. Architecture and scope

### System architecture

```mermaid
flowchart LR
  Browser[React 19 + Vite storefront/admin]
  API[Express API]
  Auth[JWT authentication + Firebase Google provider]
  DB[(MongoDB via Mongoose)]
  Cloud[Cloudinary media]
  Pay[Razorpay integration]
  Browser -->|JSON /api requests| API
  Browser -->|Firebase sign-in| Auth
  API --> Auth
  API --> DB
  Browser -->|signed upload| Cloud
  API --> Cloud
  API -. excluded from live testing .-> Pay
```

### Frontend/backend, identity, order and administration flow

```mermaid
sequenceDiagram
  participant U as Customer/Admin browser
  participant C as React API client
  participant E as Express middleware/routes
  participant M as Mongoose/MongoDB
  U->>C: user action
  C->>E: HTTP request + Bearer token when required
  E->>E: authenticate; admin routes re-check current account role
  E->>M: validate, read or mutate
  M-->>E: persisted document/result
  E-->>C: JSON status and payload
  C-->>U: rendered result/error
```

```mermaid
flowchart LR
  Cart[Cart] --> Validate[Validate address and cart lines]
  Validate --> Online[Online payment flow]
  Online -->|provider verification required; excluded from audit| Paid[Order/payment state]
  Paid --> Stock[Stock reservation/release services]
  Stock --> Admin[Admin status workflow]
  Admin --> Customer[Account order history/tracking]
```

### Database relationships (logical)

```mermaid
erDiagram
  USER ||--o{ ORDER : places
  USER ||--o{ REVIEW : writes
  USER ||--o{ RETURN_REQUEST : requests
  USER ||--o{ COUPON_REDEMPTION : redeems
  PRODUCT }o--|| CATEGORY : belongs_to
  PRODUCT ||--o{ REVIEW : receives
  PRODUCT ||--o{ STOCK_MOVEMENT : records
  ORDER ||--o{ RETURN_REQUEST : may_have
  ORDER ||--o{ PAYMENT_INTENT : payment_state
  COUPON ||--o{ COUPON_REDEMPTION : tracks
  BANNER }o--o| MEDIA_ASSET : references
```

This diagram represents intended/reference relationships inferred from models and route usage; it is not a claim that MongoDB enforces relational foreign keys. Mongoose models inspected: 21 under `server/src/models` (including User, Product, Category, Order, PaymentIntent, Coupon, CouponRedemption, ReturnRequest, Review, StockMovement, PendingStockHold and CMS models). Model-by-model live DB/index verification was not exhaustive.

### External dependencies and background work

External services found: MongoDB, Cloudinary, Firebase Admin/Google sign-in, and Razorpay. No worker/scheduler registration was found in the inspected server entry points. No payment provider request was issued; all Razorpay-dependent checks are excluded by owner instruction. Real Firebase and Cloudinary accounts were not configured or contacted. Firebase browser SDK imports are deferred until Google sign-in is requested; provider behavior remains unverified.

## 3. Testing environment and limitations

- Test harness: repository `server/test/helpers/harness.js`; it starts a disposable local single-node Mongo replica set with a temporary directory and random localhost port, drops only that generated test DB, and starts the API with a fresh environment and test-only JWT key. It refuses Atlas, remote Mongo hosts, and database names without `test`.
- Browser tests use local services and mocked uploads. No real messages, emails, SMS, payment requests or third-party account data were sent.
- The test runner initially hit sandbox `listen EPERM`; after local-loopback permission was granted, the documented isolated suites ran. Build output was produced under ignored `client/dist`; it is generated build output, not application source.
- Runtime coverage is determined by existing suites, not an exhaustive custom test per discovered endpoint. No new temporary scripts or fixtures were needed. No production database was used.
- `npm run build`: **passed**, Vite 6.4.5; route-level splitting reduced the entry JavaScript chunk from 1,295.55 kB (284.77 kB gzip) to 359.44 kB (106.48 kB gzip), about 72% smaller minified / 63% smaller gzip. The >500 kB warning is gone. This is build artifact evidence, not a browser timing benchmark.
- `npm run test:unit`: **294 passed, 0 failed**.
- `npm run test:api`: **294 passed, 0 failed, 2 skipped**. Skips are the COD payment suite and checkout-only stock reservation suite, excluded by owner instruction.
- `npm run test:regression`: **67 passed, 0 failed, 5 skipped**. Skips are checkout/payment-dependent cases excluded by owner instruction.
- `npm run test:e2e`: **134 passed, 0 failed, 0 skipped**.
- Across all suites: **789 passed, 0 failed, 7 skipped** (796 discovered test entries). Tests run only against disposable local data/services; no Razorpay request was made.
- No 100/1,000/10,000-record benchmark was run. No live deployment or integration was tested.

## 4. Statistics and coverage reconciliation

| Measure | Result |
|---|---:|
| Express route handlers discovered | 103 |
| Route handlers exhaustively scenario-tested | 0 |
| Route handlers with relevant existing API tests | Partial coverage across auth, catalog, orders, inventory, CMS, upload, customer, coupon, return, review and wholesale areas; see route inventory |
| Razorpay endpoints | 2 excluded; no provider calls |
| Registered React routes (store/account/admin combined) | 76 route declarations including nested/layout routes |
| Admin route declarations | 49 (including aliases/status views) |
| Admin pages exhaustively tested interactively | No; focused automated coverage for products, categories, orders, inventory, banners, contact messages and routing/layout only |
| Database models discovered | 21 |
| Models inspected structurally | 21; DB constraints/index/transaction behavior only partially verified |
| Third-party integrations discovered | 3 service families (MongoDB, Cloudinary, Firebase) plus Razorpay (excluded) |
| Existing test coverage status after remediation | Unit 294/294 pass; API 298 pass, 0 fail, 2 excluded; regression 67 pass, 0 fail, 5 excluded; browser 134/134 pass. Combined: 793 pass, 0 fail, 7 skipped (800 discovered). The admin route suite was rerun after review-page changes: 11/11 passed. |

API route coverage is **partial**. The repository has 32 API test files, 9 regression files and 11 browser e2e files, but a test file existing does not mean each endpoint/scenario was passed. Full route-by-route request mutation, DB before/after inspection and authorization matrix remains incomplete. The customer workflow table and route catalog below record explicit tested/blocked status rather than implying completion.

## 5. Backend route inventory

The application mounts routers in `server/src/app.js`: `/api/auth`, `/api/categories`, `/api/products`, `/api/orders`, `/api/returns`, `/api/users`, `/api/contact`, `/api/cms`, `/api/payments`, `/api/coupons`, `/api/wholesale`, `/api/uploads`, `/api/reviews`, and `/api/products/:productId/reviews`. The final reviews mount is a nested alias. There are also health/readiness and JSON not-found handlers in `app.js`.

The following is the full source-discovered router handler inventory. `Admin` means bearer auth plus current DB role check; `User` means auth required; `Public` means no required auth in route middleware. Integration status is deliberately broad: `Partial` means some matching suite coverage exists, not that all cases passed. Line numbers refer to the current working tree.

| Method | Endpoint | Source | Access | Testing status |
|---|---|---|---|---|
| POST | `/api/auth/register` | `server/src/routes/auth.js:27` | Public | Partial; API tests |
| POST | `/api/auth/login` | `server/src/routes/auth.js:58` | Public | Partial; throttle/auth suites pass |
| POST | `/api/auth/google` | `server/src/routes/auth.js:105` | Public | Blocked: Firebase not configured |
| GET | `/api/auth/me` | `server/src/routes/auth.js:148` | User | Partial; session contract tests |
| POST | `/api/coupons/validate` | `server/src/routes/coupons.js:28` | Public/optional identity | Partial; unit workflow tests; integration not exhaustive |
| GET | `/api/coupons` | `server/src/routes/coupons.js:51` | Admin | Partial |
| POST | `/api/coupons` | `server/src/routes/coupons.js:69` | Admin | Partial |
| PATCH | `/api/coupons/:id` | `server/src/routes/coupons.js:81` | Admin | Partial |
| DELETE | `/api/coupons/:id` | `server/src/routes/coupons.js:95` | Admin | Partial |
| GET | `/api/reviews/product/:idOrSlug` | `server/src/routes/reviews.js:17` | Public | Partial |
| GET | `/api/reviews` | `server/src/routes/reviews.js:31` | Public | Partial |
| POST | `/api/reviews/product/:idOrSlug` | `server/src/routes/reviews.js:48` | Optional user | Partial |
| POST | `/api/reviews` | `server/src/routes/reviews.js:78` | Optional user | Partial |
| GET | `/api/reviews/admin` | `server/src/routes/reviews.js:111` | Admin | Partial |
| PATCH | `/api/reviews/admin/:id/status` | `server/src/routes/reviews.js:124` | Admin | Partial |
| POST | `/api/reviews/admin/:id/reply` | `server/src/routes/reviews.js:155` | Admin | Partial |
| DELETE | `/api/reviews/admin/:id` | `server/src/routes/reviews.js:188` | Admin | Partial |
| GET | `/api/products` | `server/src/routes/products.js:71` | Public | Partial; catalog tests |
| GET | `/api/products/slug/:slug` | `server/src/routes/products.js:115` | Public | Partial |
| GET | `/api/products/manage` | `server/src/routes/products.js:189` | Admin | Partial; product admin tests |
| GET | `/api/products/inventory` | `server/src/routes/products.js:210` | Admin | Partial; inventory tests |
| GET | `/api/products/inventory/movements` | `server/src/routes/products.js:234` | Admin | Partial |
| GET | `/api/products/manage/:id` | `server/src/routes/products.js:256` | Admin | Partial |
| GET | `/api/products/:id` | `server/src/routes/products.js:264` | Public | Partial |
| POST | `/api/products` | `server/src/routes/products.js:311` | Admin | Partial |
| PUT | `/api/products/:id` | `server/src/routes/products.js:359` | Admin | Partial |
| POST | `/api/products/:id/stock/adjust` | `server/src/routes/products.js:494` | Admin | Partial; concurrency tests, some stale fixture failures |
| POST | `/api/products/:id/stock/set` | `server/src/routes/products.js:504` | Admin | Partial |
| DELETE | `/api/products/:id` | `server/src/routes/products.js:517` | Admin | Partial |
| POST | `/api/orders` | `server/src/routes/orders.js:37` | User | Partial; online-only flow, older COD fixtures conflict |
| GET | `/api/orders/track` | `server/src/routes/orders.js:42` | Public | Partial |
| GET | `/api/orders/my` | `server/src/routes/orders.js:55` | User | Partial |
| GET | `/api/orders/my/:id` | `server/src/routes/orders.js:68` | User | Partial |
| PATCH | `/api/orders/my/:id/cancel` | `server/src/routes/orders.js:76` | User | Partial |
| GET | `/api/orders` | `server/src/routes/orders.js:89` | Admin | Partial; order list/detail filters and summary contract pass focused API tests |
| GET | `/api/orders/stats` | `server/src/routes/orders.js:110` | Admin | Partial; dashboard e2e |
| GET | `/api/orders/:id` | `server/src/routes/orders.js:134` | Admin | Partial |
| POST | `/api/orders/:id/payment/cod` | `server/src/routes/orders.js:146` | Admin | **Excluded by online-only owner rule; do not use** |
| PATCH | `/api/orders/:id/status` | `server/src/routes/orders.js:156` | Admin | Partial; order status tests |
| POST | `/api/contact` | `server/src/routes/contact.js:15` | Public | Partial; no outbound contact notification verified |
| GET | `/api/contact` | `server/src/routes/contact.js:27` | Admin | Partial; contact messages e2e |
| PATCH | `/api/contact/:id` | `server/src/routes/contact.js:37` | Admin | Partial |
| DELETE | `/api/contact/:id` | `server/src/routes/contact.js:54` | Admin | Partial |
| POST | `/api/returns` | `server/src/routes/returns.js:19` | User | Partial; unit/service tests, full customer UI not verified |
| GET | `/api/returns/mine` | `server/src/routes/returns.js:30` | User | Partial |
| GET | `/api/returns` | `server/src/routes/returns.js:40` | Admin | Partial |
| PATCH | `/api/returns/:id` | `server/src/routes/returns.js:63` | Admin | Partial |
| GET | `/api/categories` | `server/src/routes/categories.js:97` | Public | Partial; category tests |
| GET | `/api/categories/manage` | `server/src/routes/categories.js:106` | Admin | Partial |
| GET | `/api/categories/manage/:id` | `server/src/routes/categories.js:156` | Admin | Partial |
| POST | `/api/categories` | `server/src/routes/categories.js:163` | Admin | Partial |
| PATCH | `/api/categories/:id` | `server/src/routes/categories.js:194` | Admin | Partial |
| DELETE | `/api/categories/:id` | `server/src/routes/categories.js:235` | Admin | Partial |
| GET | `/api/categories/:slug` | `server/src/routes/categories.js:255` | Public | Partial |
| GET | `/api/cms/public/homepage` | `server/src/routes/cms.js:24` | Public | Partial |
| GET | `/api/cms/public/announcements` | `server/src/routes/cms.js:49` | Public | Partial |
| GET | `/api/cms/public/faqs` | `server/src/routes/cms.js:54` | Public | Partial |
| GET | `/api/cms/public/blogs` | `server/src/routes/cms.js:59` | Public | Partial |
| GET | `/api/cms/public/blogs/:slug` | `server/src/routes/cms.js:64` | Public | Partial |
| GET | `/api/cms/banners` | `server/src/routes/cms.js:90` | Admin | Partial; browser tests |
| POST | `/api/cms/banners` | `server/src/routes/cms.js:91` | Admin | Partial; banner e2e |
| PUT | `/api/cms/banners/:id` | `server/src/routes/cms.js:104` | Admin | Partial; banner concurrency/image tests |
| DELETE | `/api/cms/banners/:id` | `server/src/routes/cms.js:131` | Admin | Partial |
| GET | `/api/cms/announcements` | `server/src/routes/cms.js:138` | Admin | Partial |
| POST | `/api/cms/announcements` | `server/src/routes/cms.js:139` | Admin | Partial |
| PUT | `/api/cms/announcements/:id` | `server/src/routes/cms.js:150` | Admin | Partial |
| DELETE | `/api/cms/announcements/:id` | `server/src/routes/cms.js:163` | Admin | Partial |
| GET | `/api/cms/faqs` | `server/src/routes/cms.js:170` | Admin | Partial |
| POST | `/api/cms/faqs` | `server/src/routes/cms.js:171` | Admin | Partial |
| PUT | `/api/cms/faqs/:id` | `server/src/routes/cms.js:182` | Admin | Partial |
| DELETE | `/api/cms/faqs/:id` | `server/src/routes/cms.js:195` | Admin | Partial |
| GET | `/api/cms/homepage-sections` | `server/src/routes/cms.js:202` | Admin | Partial |
| PUT | `/api/cms/homepage-sections/:key` | `server/src/routes/cms.js:206` | Admin | Partial |
| GET | `/api/cms/blogs` | `server/src/routes/cms.js:227` | Admin | Partial |
| POST | `/api/cms/blogs` | `server/src/routes/cms.js:228` | Admin | Partial |
| PUT | `/api/cms/blogs/:id` | `server/src/routes/cms.js:240` | Admin | Partial |
| DELETE | `/api/cms/blogs/:id` | `server/src/routes/cms.js:254` | Admin | Partial |
| GET | `/api/cms/stats` | `server/src/routes/cms.js:261` | Admin | Partial |
| GET | `/api/uploads/config` | `server/src/routes/uploads.js:53` | Admin | Partial |
| POST | `/api/uploads/sign` | `server/src/routes/uploads.js:68` | Admin | Partial; signing tested locally, no actual Cloudinary upload |
| GET | `/api/uploads/assets` | `server/src/routes/uploads.js:95` | Admin | Partial |
| POST | `/api/uploads/assets` | `server/src/routes/uploads.js:125` | Admin | Partial; mock upload test |
| DELETE | `/api/uploads/assets/:id` | `server/src/routes/uploads.js:199` | Admin | Partial; mock upload test |
| POST | `/api/wholesale/enquiries` | `server/src/routes/wholesale.js:8` | Public | Partial; validation tests |
| GET | `/api/wholesale/enquiries` | `server/src/routes/wholesale.js:18` | Admin | Partial; real enquiry UI route is mapped and browser-routed |
| PATCH | `/api/wholesale/enquiries/:id/status` | `server/src/routes/wholesale.js:23` | Admin | Partial |
| GET | `/api/users/profile` | `server/src/routes/users.js:22` | User (auth middleware applied in route logic) | Partial |
| PATCH | `/api/users/profile` | `server/src/routes/users.js:28` | User | Partial |
| PATCH | `/api/users/password` | `server/src/routes/users.js:39` | User | Partial |
| PATCH | `/api/users/notifications` | `server/src/routes/users.js:53` | User | Partial |
| POST | `/api/users/addresses` | `server/src/routes/users.js:65` | User | Partial |
| PUT | `/api/users/addresses/:addressId` | `server/src/routes/users.js:80` | User | Partial |
| DELETE | `/api/users/addresses/:addressId` | `server/src/routes/users.js:96` | User | Partial |
| GET | `/api/users/wishlist` | `server/src/routes/users.js:109` | User | Partial |
| POST | `/api/users/wishlist/:productId` | `server/src/routes/users.js:118` | User | Partial |
| DELETE | `/api/users/wishlist/:productId` | `server/src/routes/users.js:130` | User | Partial |
| PUT | `/api/users/wishlist/sync` | `server/src/routes/users.js:137` | User | Partial |
| GET | `/api/users` | `server/src/routes/users.js:154` | Admin | Partial; admin customer tests |
| GET | `/api/users/:id` | `server/src/routes/users.js:162` | Admin | Partial |
| PATCH | `/api/users/:id` | `server/src/routes/users.js:170` | Admin | Partial |
| GET | `/api/payments/config` | `server/src/routes/payments.js:10` | Public | Excluded from provider flow; config shape static inspection only |
| POST | `/api/payments/razorpay/prepare` | `server/src/routes/payments.js:17` | User | **Excluded by owner instruction; not called** |
| POST | `/api/payments/razorpay/verify` | `server/src/routes/payments.js:72` | User | **Excluded by owner instruction; not called** |

**Inventory caveat:** the 103 count is the number of direct `router.get/post/put/patch/delete` source declarations. The nested mount `/api/products/:productId/reviews` exposes those review handlers beneath a second path prefix, increasing effective URL patterns. Route lines show direct router declarations; request schemas and frontend consumer mappings were not individually documented for all 103 handlers. This is a known deliverable gap and lowers confidence.

## 6. Admin page inventory and observed status

The route declarations in `client/src/App.jsx` include the following 49 admin URLs (aliases are counted because they resolve separately):

| Admin area | Routes | Current status based on code/tests |
|---|---|---|
| Dashboard | `/admin` | Real `/orders/stats` data and browser-tested; tested metrics/empty/error behavior passed. |
| Products | `/admin/products`, `/products/new`, `/products/:id/edit`, `/products/bulk-upload` | Products CRUD/editor flows have browser coverage; bulk-upload maps to product list and is not evidence of bulk import. |
| Categories/inventory/variations/reviews | `/products/categories`, `/products/inventory`, `/products/variations`, `/products/reviews` | Categories/inventory passed browser tests; variations are unavailable; review moderation uses persisted APIs and passed current route/API checks. |
| Orders | `/orders`, `/orders/pending`, `/orders/processing`, `/orders/shipped`, `/orders/delivered`, `/orders/cancelled`, `/orders/returns`, `/orders/:id` | List/detail/status and dashboard tests pass; return request coverage is partial. Checkout/provider flow remains excluded. |
| Customers | `/customers`, `/customers/groups`, `/customers/reviews`, `/customers/email-marketing`, `/customers/loyalty` | Customer list/detail is wired and tested; review moderation is persisted; groups, email marketing and loyalty are unavailable pending implementation. |
| Coupons | `/coupons` | API and unit coupon logic exists; page not browser-verified end-to-end. |
| CMS | `/content`, `/content/banners`, `/content/announcements`, `/content/faqs`, `/content/homepage`, `/content/blogs`, `/content/messages` | Banners/contact messages tested; announcements/FAQ/homepage/blog only partially covered; no full operator interaction audit. |
| Wholesale | `/wholesale`, `/wholesale/overview`, `/wholesale/enquiries`, `/wholesale/customers`, `/wholesale/bulk-orders`, `/wholesale/price-lists`, `/wholesale/product-catalog`, `/wholesale/quotations`, `/wholesale/applications`, `/wholesale/credit`, `/wholesale/reports` | Enquiries route uses the persisted workflow; other wholesale operations display an unavailable state pending backend implementation. |
| Media | `/media` | Upload APIs exist; page-level complete CRUD/persistence not verified against a real account. Mock uploads only. |
| Reports | `/reports`, `/reports/sales`, `/reports/products`, `/reports/customers`, `/reports/marketing`, `/reports/inventory`, `/reports/export` | Unbacked report routes display unavailable; inventory movement/adjustment workflow is separate and tested. |

### Admin route counts

- **49 URL declarations** under `/admin` when counting direct route aliases and status views.
- **8 areas/pages** have meaningful current focused browser automation: dashboard, product/category/inventory, orders, banners, contact inbox, wholesale enquiries routing, admin route/layout behavior. This is not full-page control coverage.
- **Unavailable page families:** customer groups/marketing/loyalty, product variations, and wholesale operations other than enquiries. Review management routes are now backed by persisted data. The remaining unavailable screens no longer present sample data.
- Other pages remain **untested or only partially tested**, not presumed functional.

## 7. Customer workflow matrix

| Workflow | Expected | Observed evidence | Status |
|---|---|---|---|
| Product/category browsing | Public API results, active catalog, detail routes | Catalog/category suites cover public listing, slug/id and visibility paths | Partial pass |
| Search/filter/pagination | Server-side filtering and stable page metadata | API catalog tests; full UI coverage not comprehensive | Partial |
| Cart persistence/ownership | Guest/auth cart behavior and account isolation | Code inspection only; no full multi-session browser audit | Not verified |
| Wishlist | Guest/auth sync and ownership | API tests verify privacy, deduplication, active-product sync, malformed IDs and no mutation on rejection | Partial pass |
| Customer registration/login/session | Validate, issue token, revalidate current role | API auth, rate-limit and session suites cover important cases | Partial pass |
| Google sign-in | Firebase provider flow | No credentials; API returns unavailable without config | Blocked |
| Profile/password/address management | Persist safely to owner account | API tests verify profile allowlisting, private addresses, CRUD ownership and single-default behavior; password flow remains less covered | Partial pass |
| Checkout/order creation | Validate cart, prices, stock, ownership, then order through supported online payment | Order creation is fail-closed until online payment verification; provider flow intentionally excluded | Blocked/partial |
| Razorpay checkout/verification | Payment provider verification | Excluded by user instruction; never called | Excluded |
| COD flow | Not supported under current owner instruction | Order and legacy COD payment endpoints reject COD; verified without calling a payment provider | Excluded by owner |
| Order history/detail/cancel/tracking | Customer sees only owned orders; stock/transition invariants hold | API order suites and admin order browser suite partial; COD-based fixtures block several cases | Partial |
| Returns/refunds | Submit/track request and admin decision | Return API/service exists; no complete end-to-end/refund verification | Partial/unverified |
| Contact/wholesale enquiries | Persist safely and expose to admin | Contact admin inbox e2e and wholesale validation tests; no outbound notification tested | Partial pass |

## 8. Defect register

Only issues confirmed by current working-tree evidence are classified as confirmed. Older findings in `PARISUTRA_ADMIN_QA_REPORT.md` and related historical reports may describe a previous commit and are not automatically repeated here.

### QA-001 — Wholesale operations are unavailable pending persisted workflows

- **Severity:** P2; module: admin wholesale; affected routes: `/admin/wholesale/*` except enquiries.
- **Evidence:** prior local-state sample screens are now routed to `AdminFeatureUnavailablePage`; wholesale customer, bulk order, price list, catalog, quotation, application, credit and reporting operations have no complete persisted workflow.
- **Impact:** wholesale operators cannot use these workflows in the admin panel until implementation is complete.
- **Mitigation:** the UI now states that records/actions are unavailable and links to the real enquiry workflow. `/admin/wholesale/enquiries` is routed to `AdminWholesalePage`.
- **Effort:** high; wholesale domain, persistence and API scope remain to be built. **Regression:** implement each flow and test create/update/reload against isolated persisted records.

### QA-002 — Customer groups, marketing and loyalty operations are unavailable

- **Severity:** P2; module: admin customer operations.
- **Evidence:** routes that previously used demo/local state now show the unavailable state; customer listing/detail/CSV and review moderation remain implemented separately.
- **Impact:** staff cannot manage groups, campaign delivery, or loyalty in the admin UI.
- **Mitigation:** disabled routes clearly explain the unavailable state rather than suggesting a save occurred. Review management is now backed by persisted APIs. **Regression:** add backend persistence and interaction tests before enabling each remaining route.

### QA-003 — Payment-dependent checkout remains unverified

- **Severity:** P1 release readiness; module: checkout and online payments.
- **Evidence:** checkout order creation fails closed until online payment verification. The user explicitly excluded Razorpay execution; API COD/checkout-only suites and five regression cases are skipped for that reason. Synthetic fixtures cover independent order administration/cancellation without simulating a provider call.
- **Impact:** this audit cannot establish that a real customer's online payment and order creation works in the deployed environment.
- **Remediation:** verify the supported online payment lifecycle in a separately authorized test environment. COD remains unsupported.
- **Effort:** dependent on provider test configuration and owner authorization. **Regression:** keep current fail-closed/API tests and add provider sandbox coverage only when allowed.

### QA-004 — Large production JS chunk

- **Severity:** P2; module: performance/build. **Status: mitigated.**
- **Evidence:** route-level lazy loading reduced the entry chunk to 359.44 kB minified (106.48 kB gzip) and removed the Vite >500 kB warning.
- **Remaining impact:** actual field load speed is not measured.
- **Follow-up:** monitor route chunk sizes and representative browser timings after deployment.

### QA-005 — Broad report/export workflows are not implemented

- **Severity:** P2; module: admin reporting; routes: unbacked sales/product/customer/marketing/export reports.
- **Evidence:** the routes are intentionally marked unavailable; only supported inventory movement/adjustment workflows are persisted and tested.
- **Impact:** operators cannot obtain these reports from the admin UI.
- **Mitigation:** unavailable routes avoid showing fabricated figures. **Regression:** build report queries from persisted records and verify seeded DB totals/CSV output before enabling.

### QA-006 — Address default update left multiple defaults selected

- **Severity:** P2; module: customer addresses; source: `server/src/routes/users.js`.
- **Evidence:** isolated API test reproduced two default addresses after setting an existing address as default.
- **Root cause:** update loop marked every non-target address as default before re-marking the selected address.
- **Fix/status:** **resolved** by clearing all defaults before setting the selected address; the regression test now verifies exactly one default, ownership isolation, and default reassignment after delete.

## 9. Security report

### Confirmed positive controls

- JWT authentication and admin middleware are present; unit/API regression tests verify current database role checking, deleted/demoted admin rejection, and login throttling.
- Central error response tests confirm malformed JSON, Mongoose validation, duplicate-key and unexpected failures do not expose raw database messages/stacks in response bodies.
- Security/CORS unit tests and regression checks cover configured origins, Helmet headers and removal of `X-Powered-By`.
- Product/category input validation, ownership-oriented route patterns, and inventory atomic updates have focused tests.

### Confirmed security issues

No new confirmed exploitable vulnerability was demonstrated during this audit. This is not equivalent to a clean penetration test: route-by-route IDOR, mass assignment, stored/reflected XSS, upload path/content handling and rate-limit evasion were not exhaustively exercised. Keep these as **unverified risks**, not confirmed findings.

### Potential risks needing targeted verification

- Admin APIs and all customer-owned resources need a complete cross-account IDOR matrix.
- Upload policy needs real account verification (file size/type enforcement and orphan cleanup under failure); only mocks/local signing behavior were covered.
- Firebase and production CORS/auth-provider configuration were not live-tested.
- Review moderation and user-generated content rendering need XSS tests in a browser.
- Payment state integrity cannot be assessed without violating the explicit provider exclusion; keep payment release readiness unresolved.

## 10. Mock, incomplete and disconnected functionality

- **Disabled mock/local-state routes:** product variations; customer groups, email marketing and loyalty; wholesale overview/customers/bulk orders/price lists/catalog/quotations/applications/credit/reports; and unbacked reports/exports. `AdminFeatureUnavailablePage` clearly labels these as unavailable instead of presenting sample data as live records.
- **Real wholesale inbox:** `/admin/wholesale/enquiries` is routed to the persisted enquiry workflow and was verified separately from the unavailable sample pages.
- **Bulk upload URL:** `/admin/products/bulk-upload` still resolves to the product list; a bulk import workflow is not implemented.
- **Unverified reports:** report routes without a data-backed implementation remain disabled. Inventory movement history and persisted adjustments have automated coverage, but there is no broad report dataset benchmark.
- **Excluded payment:** Razorpay endpoints exist in source but no API provider flow was invoked, per owner instruction. The tests/seed fixtures that expect COD order creation conflict with the stated online-only policy and are not an acceptable substitute.

## 11. Performance and reliability

Executed tests include deterministic concurrent stock operations, stock-ledger recovery, and login-throttle races. A lightweight benchmark used the isolated local API and disposable synthetic products; each row is 25 sequential requests to the public paginated product list across pages 1–3, with three warmups first:

| Dataset | p50 | p95 |
|---:|---:|---:|
| 100 products | 2.19 ms | 3.41 ms |
| 1,000 products | 2.02 ms | 2.54 ms |
| 10,000 products | 4.28 ms | 4.93 ms |

These measurements include local HTTP request time in this environment only. They do not establish production performance or cover concurrent load, writes, other endpoints, query plans, memory, or network latency.

Failure response unit and API tests provide evidence of generic error handling and fail-closed admin checks. Real database outage, deployment cold starts, provider timeouts, backup/restore and retry/idempotency behavior across the full API were not comprehensively simulated.

## 12. Production readiness score

**60 / 100** — conservative evidence score, not a statistical probability.

| Category | Score | Rationale |
|---|---:|---|
| Backend/API functionality (20) | 16 | Full executed API suite passes, including review authorization, filtering, persisted moderation/replies/deletion and product-rating updates; exhaustive route and dependency-failure coverage is incomplete. |
| Customer workflows (15) | 8 | Profile, address ownership/defaults and wishlist isolation now have persisted API coverage; checkout/payment remains unverified and owner-excluded, and broad browser checkout flows remain incomplete. |
| Admin functionality (20) | 11 | Focused key workflows pass in browser; product/customer review routes now use persisted moderation; mock screens are safely disabled, but several functions remain unimplemented/unverified. |
| Security (15) | 11 | Auth revocation, throttling, validation, CORS and error handling have passing checks; exhaustive XSS/IDOR/upload review is incomplete. |
| Database integrity (10) | 7 | Isolated replica-set tests pass for transactions, stock and recovery; broad model/index/reference integrity remains incomplete. |
| Integration reliability (10) | 1 | Cloudinary mocked; Firebase and real provider behavior unavailable; Razorpay excluded. |
| Performance (5) | 4 | Route-level lazy loading removed the chunk warning and cut the entry chunk about 72%; one local paginated API measured p50/p95 at 10k rows, but no concurrent/production benchmark. |
| Deployment readiness (5) | 2 | Production build passes; production configuration, monitoring and restore readiness are unverified. |
| **Total** | **60** | Payment integration is excluded, not passed; missing workflows and environmental evidence keep the score conservative. |

## 13. Remaining remediation roadmap

1. **Phase A — online checkout readiness:** validate the supported online payment lifecycle in a dedicated approved environment without COD; no payment provider was contacted during this work.
2. **Phase B — customer workflows:** finish end-to-end address/cart/wishlist/returns scenarios, price/discount checks, and account isolation across the browser/API boundary.
3. **Phase C — admin operations:** implement disabled customer groups, product variations, marketing/loyalty and wholesale workflows; implement bulk import and data-backed exports/reports.
4. **Phase D — reliability and integrations:** exercise Cloudinary with a dedicated isolated test account only when authorized/configured; test Firebase failures via mocks; validate timeout/retry/idempotency and recovery. No real outbound communications.
5. **Phase E — performance/deployment:** route-level splitting is complete and the production chunk warning is gone; benchmark 100/1k/10k fixture sizes, API pagination and p50/p95; verify production configuration, HTTPS/CORS/logging/health/backup procedures without deploying.
6. **Phase F — final regression:** reconcile every route/page/model/integration against test IDs and repeat the passing suites after remaining implementations. Keep payment provider tests excluded unless owner changes that instruction.

## 14. Final verdict

**NOT READY FOR PRODUCTION.** Build and all executed tests pass, sample-data admin pages now fail closed, and product/customer review moderation is backed by persisted records. The online payment lifecycle remains unverified by explicit owner instruction; several admin operations are unavailable, and production integrations, exhaustive route/security coverage, concurrent performance, and deployment recovery have not been demonstrated. This verdict describes the current working tree, which began with many pre-existing uncommitted changes and may differ from the committed revision.

## 15. Audit integrity and Git state

- Starting commit: `44026769258f040f0ffd67021fbec50e0ff6e3c3`.
- At audit start the worktree already contained numerous modified and untracked files across `client/`, `server/`, tests and lockfiles. Those changes were preserved and are included in the audited current tree.
- Remediation changed application and test files after the user explicitly requested that the issues be solved and tested. Pre-existing dirty files were preserved; no commit or push was performed.
- Final Git status was checked after the work. The report remains part of the working tree and build output is ignored under `client/dist`.

## 16. Final production re-audit (26 November 2026)

**Verdict: NO-GO for accepting production orders until the supported online-payment flow and production environment are verified.** This follow-up corrects earlier statements in this report: the direct order route had not been fail-closed, and the API/regression suites were not fully passing at the time of the first final re-audit.

### Resolved release blocker — direct order creation bypassed payment

- `server/src/routes/orders.js` now returns `403` for direct order requests after authentication. Client-supplied `paymentMethod: "cod"` and `paymentMethod: "paid"` are both rejected without creating an order or reserving stock.
- `client/src/pages/CheckoutPage.jsx` no longer offers COD. If online payment is not configured, checkout is disabled, the reason is shown, and the cart stays saved.
- Paid order creation remains exclusively in the existing verified-payment handler. Its real provider lifecycle was not exercised because live/payment-provider checks are excluded by owner instruction.
- API and regression suites now pass; the regression order-number fixture collisions disappeared once the test checkout requests were rejected without creating orders.

### Final verification results

| Check | Result |
|---|---:|
| Production client build | Passed |
| Unit suite | 294 passed, 0 failed |
| API suite | 299 passed, 0 failed, 2 skipped |
| Browser E2E suite | 134 passed, 0 failed; checkout safety test 1 passed |
| Regression suite | 67 passed, 0 failed, 5 skipped |
| `git diff --check` | Passed |

The two API skips and five regression skips are documented payment/checkout exclusions. Tests used isolated local databases; Cloudinary uploads and other external traffic were mocked or blocked. No real payment, live database, Firebase, email, SMS, or Cloudinary integration was exercised.

### Readiness score

The previous **60/100** score is superseded and should not be used as the current score. I have not assigned a replacement numeric score because the verified online-payment lifecycle, live integrations, deployment configuration, monitoring, and restore readiness remain unverified.
## 17. Current read-only follow-up audit — 29 November 2026

**This section supersedes conflicting counts and findings in sections 1–16, which describe the 26 November snapshot.** The current branch is `main` at `b932de2`. No application source was modified during this audit; the working tree was already dirty at the start and those changes were preserved. Only this audit report is being updated. No commit or push was made.

### Executive result

**Verdict: NOT READY FOR PRODUCTION. Current evidence-based score: 58/100.** The supported online-payment lifecycle remains unverified under the explicit owner exclusion. The frontend build and most selected isolated test suites pass, but the browser suite has one failing route expectation and several newly implemented admin features lack direct integration coverage. No P0 vulnerability was confirmed in this scoped audit.

### Test environment and safety

- Used the repository harness, which starts throwaway MongoDB test databases on loopback and launches the API with a fresh test-only environment. `MONGODB_TEST_URI` was unset, so the harness spawned temporary local databases; production `.env` files were not loaded into those processes. MongoDB binary was available.
- Browser tests intercept non-local browser requests; upload coverage uses local mocks. No external services, real email/SMS, production database, or payment provider was contacted. Razorpay prepare/verify flows and COD suites were not run.
- A default sandbox run initially failed at local `listen` with EPERM. The suites were rerun under the approved loopback test permission; those earlier EPERM attempts are environment-blocked attempts, not application failures.
- Production build passed with Vite 6.4.5 and runner config loader; output was written to `/private/tmp/parisutra-audit-build`.

### Executed test results

| Suite | Discovered | Passed | Failed | Skipped | Notes |
|---|---:|---:|---:|---:|---|
| Unit | 294 | 294 | 0 | 0 | All pass with local loopback permission. |
| API (selected payment-independent files) | 301 | 299 | 0 | 2 | COD payment and stock reservation files were excluded; two in-suite cases skip checkout-dependent behavior. |
| Regression (excluding order regression file) | 61 | 58 | 0 | 3 | Skips are checkout/payment-dependent. |
| Browser E2E | 135 | 134 | 1 | 0 | One stale expectation fails; details below. |
| **Executed total** | **791** | **785** | **1** | **5** | Excluded test files/cases are not counted as executed. |

The API tests cover broad auth, authorization, inventory, product/category, CMS, contact, upload mocks, and admin order behavior. They do **not** test all 120 route declarations or all negative/concurrency scenarios. The regression order file and the COD/stock-reservation API files were excluded to honor the owner’s no-payment/no-COD instruction.

### Confirmed current failure

**AUD-01 — stale admin routing test expectation (P2, CI reliability).** The browser test `NAV-08 mock admin routes are disabled and real wholesale enquiries remain available` expects `/admin/wholesale/customers` to show an unavailable screen. The current router maps it to the new persisted wholesale workspace page. The page is now available, so the expectation is stale relative to the current implementation; test run: expected unavailable text, observed false, at `client/test/admin-routing.e2e.test.js:110`. This leaves the E2E suite red. No test or product code was changed during this audit.

**AUD-02 — public catalog exposes exact stock counts (P2, business-sensitive data exposure).** Reproduced against the isolated local test database with a synthetic product whose stock was 10: `GET /api/wholesale/catalog/public` returned HTTP 200 and included `stock: 10` without authentication. The response did not include the synthetic SKU. The selected product fields in `server/src/routes/wholesale.js:255` explicitly include `stock`, and the handler spreads the populated product into the public response at lines 257–260. Expected for this audit: public catalog omits internal exact inventory unless the store intentionally chooses to publish it. Actual: exact stock count is public. This is a confirmed response behavior; whether the business intends it is not established. Impact may include disclosing inventory levels to competitors or enabling stock-targeted abuse. Recommended review: publish only an availability indicator unless exact quantities are an intentional storefront feature. This audit did not change the route.

### Current source inventory and coverage

- **120** direct Express route-handler declarations across 13 routers; 14 router mount statements including the nested product-review alias; health endpoints are also registered directly in `server/src/app.js`. The current route list is below. It is a source inventory, not a claim of complete request-matrix coverage.
- **51** admin React route declarations and **76** total React route declarations. Deep-link/routing E2E coverage exercises route loading, but not every page’s controls or backend persistence.
- **25** Mongoose model files. Model schemas were read selectively; exhaustive index/relationship/transaction verification was not completed.
- Four integration families: MongoDB, Cloudinary, Firebase/Google sign-in, and Razorpay. Razorpay workflows are explicitly excluded and remain unverified.

#### Admin functionality snapshot

Focused browser tests exercise dashboard, product/category/inventory management, order list/detail/status actions, banners, contact-message reliability, responsive navigation, and admin session/routing. Not directly verified end to end in this run: Coupons, FAQ/blog/announcement/homepage content editors, Media Library against real storage, Store Settings, Design Images, and the new Wholesale workspace workflows. Public CMS/contact and some admin API contracts do have isolated tests.

Currently unavailable admin routes (10):

- Product variations.
- Customer groups, email marketing, and loyalty.
- General, sales, product, customer, and marketing reports plus report export.

`/admin/products/bulk-upload` resolves to the product list rather than an actual bulk import workflow. The wholesale overview, customers, bulk orders, price lists, catalog, quotations, credit and reports now route to a persisted workspace implementation, unlike the historical report; direct workflow persistence and recovery tests are still needed. The stale NAV-08 assertion should be updated only in a future remediation phase.

### Updated readiness score

| Category | Score | Evidence-based rationale |
|---|---:|---|
| Backend/API functionality | 16/20 | 299 selected isolated API checks passed; route-by-route completeness and the newly added wholesale/CMS endpoints are not fully tested. |
| Customer workflows | 7/15 | Auth, profile, wishlist, tracking and order administration have coverage; customer checkout is intentionally fail-closed without verified online payment. |
| Admin functionality | 12/20 | Several important pages have browser tests; 10 unavailable routes and newly added wholesale/settings/design-image workflows remain incomplete or unverified. One E2E expectation is stale and fails CI. |
| Security | 9/15 | Current-role admin checks, throttling, CORS, validation and error handling pass; exact wholesale stock is publicly returned, and exhaustive XSS/IDOR or live upload review was not done. |
| Database integrity | 7/10 | Isolated replica-set tests verify stock transitions and selected persistence; model-wide indexes/references and new wholesale transactions are not fully verified. |
| Integration reliability | 1/10 | Cloudinary is mocked, Firebase configuration is absent in test, and Razorpay is excluded. |
| Performance | 2/5 | No performance benchmark was repeated in this follow-up; prior local figures are historical evidence only, not production capacity. |
| Deployment readiness | 2/5 | Client build passes; production environment, monitoring, backup/restore and live service config are not verified. |
| **Total** | **56/100** | A score of 100 is not supported by current evidence. |

### Release blockers and next work

1. Verify the supported online payment lifecycle in a separately authorized sandbox; until then do not treat real checkout as production-ready. COD remains disabled.
2. Reconcile the failing NAV-08 test with the now-available wholesale workspace and add API/browser tests for wholesale records, quote conversion, catalog prices, and partial-write recovery.
3. Add integration coverage for the new Store Settings and Design Images endpoints and their storefront reflection after reload.
4. Finish or keep disabled the 10 unavailable admin routes and implement a real product bulk import before labeling it available.
5. Complete full route-level auth/input/ownership checks, verify production configuration and backup/restore, and rerun the build plus all allowed regression/E2E suites.

### Current complete direct-route inventory

The old inventory above had 103 entries and is historical. This source-derived list supersedes it. Access is inferred from route middleware; **Partial** means the corresponding API area has selected suite coverage, not that every scenario passed. **Not directly tested** marks the newly added settings/design image/wholesale operations without focused API tests in this run.

| Method | Endpoint | Source | Access | Test coverage |
|---|---|---|---|---|
| GET | `/api/payments/config` | payments.js:10 | Public | Partial; isolated API tests |
| POST | `/api/payments/razorpay/prepare` | payments.js:17 | User | Partial; isolated API tests |
| POST | `/api/payments/razorpay/verify` | payments.js:72 | User | Partial; isolated API tests |
| GET | `/api/users/profile` | users.js:22 | User | Partial; isolated API tests |
| PATCH | `/api/users/profile` | users.js:28 | User | Partial; isolated API tests |
| PATCH | `/api/users/password` | users.js:39 | User | Partial; isolated API tests |
| PATCH | `/api/users/notifications` | users.js:53 | User | Partial; isolated API tests |
| POST | `/api/users/addresses` | users.js:65 | User | Partial; isolated API tests |
| PUT | `/api/users/addresses/:addressId` | users.js:80 | User | Partial; isolated API tests |
| DELETE | `/api/users/addresses/:addressId` | users.js:96 | User | Partial; isolated API tests |
| GET | `/api/users/wishlist` | users.js:109 | User | Partial; isolated API tests |
| POST | `/api/users/wishlist/:productId` | users.js:118 | User | Partial; isolated API tests |
| DELETE | `/api/users/wishlist/:productId` | users.js:130 | User | Partial; isolated API tests |
| PUT | `/api/users/wishlist/sync` | users.js:137 | User | Partial; isolated API tests |
| GET | `/api/users/` | users.js:154 | Admin | Partial; isolated API tests |
| GET | `/api/users/:id` | users.js:162 | Admin | Partial; isolated API tests |
| PATCH | `/api/users/:id` | users.js:170 | Admin | Partial; isolated API tests |
| POST | `/api/contact/` | contact.js:15 | Public | Partial; isolated API tests |
| GET | `/api/contact/` | contact.js:27 | Admin | Partial; isolated API tests |
| PATCH | `/api/contact/:id` | contact.js:37 | Admin | Partial; isolated API tests |
| DELETE | `/api/contact/:id` | contact.js:54 | Admin | Partial; isolated API tests |
| POST | `/api/returns/` | returns.js:19 | User | Partial; isolated API tests |
| GET | `/api/returns/mine` | returns.js:30 | User | Partial; isolated API tests |
| GET | `/api/returns/` | returns.js:40 | Admin | Partial; isolated API tests |
| PATCH | `/api/returns/:id` | returns.js:63 | Admin | Partial; isolated API tests |
| POST | `/api/wholesale/enquiries` | wholesale.js:105 | Public | Partial; isolated API tests |
| GET | `/api/wholesale/enquiries` | wholesale.js:115 | Admin | Partial; isolated API tests |
| PATCH | `/api/wholesale/enquiries/:id/status` | wholesale.js:120 | Admin | Partial; isolated API tests |
| GET | `/api/wholesale/stats` | wholesale.js:134 | Admin | Not directly tested |
| GET | `/api/wholesale/customers` | wholesale.js:156 | Admin | Not directly tested |
| GET | `/api/wholesale/records` | wholesale.js:181 | Admin | Not directly tested |
| POST | `/api/wholesale/records` | wholesale.js:188 | Admin | Not directly tested |
| PATCH | `/api/wholesale/records/:id/status` | wholesale.js:198 | Admin | Not directly tested |
| DELETE | `/api/wholesale/records/:id` | wholesale.js:234 | Admin | Not directly tested |
| GET | `/api/wholesale/catalog` | wholesale.js:241 | Admin | Not directly tested |
| GET | `/api/wholesale/catalog/public` | wholesale.js:253 | Public | Not directly tested |
| PUT | `/api/wholesale/catalog/:productId` | wholesale.js:264 | Admin | Not directly tested |
| POST | `/api/coupons/validate` | coupons.js:28 | Optional user | Partial; isolated API tests |
| GET | `/api/coupons/` | coupons.js:51 | Admin | Partial; isolated API tests |
| POST | `/api/coupons/` | coupons.js:69 | Admin | Partial; isolated API tests |
| PATCH | `/api/coupons/:id` | coupons.js:81 | Admin | Partial; isolated API tests |
| DELETE | `/api/coupons/:id` | coupons.js:95 | Admin | Partial; isolated API tests |
| GET | `/api/reviews/product/:idOrSlug` | reviews.js:18 | Public | Partial; isolated API tests |
| GET | `/api/reviews/product/:idOrSlug/can-review` | reviews.js:32 | Public | Partial; isolated API tests |
| GET | `/api/reviews/` | reviews.js:47 | Public | Partial; isolated API tests |
| POST | `/api/reviews/product/:idOrSlug` | reviews.js:64 | Optional user | Partial; isolated API tests |
| POST | `/api/reviews/` | reviews.js:94 | Optional user | Partial; isolated API tests |
| GET | `/api/reviews/admin` | reviews.js:127 | Admin | Partial; isolated API tests |
| PATCH | `/api/reviews/admin/:id/status` | reviews.js:140 | Admin | Partial; isolated API tests |
| POST | `/api/reviews/admin/:id/reply` | reviews.js:171 | Admin | Partial; isolated API tests |
| DELETE | `/api/reviews/admin/:id` | reviews.js:204 | Admin | Partial; isolated API tests |
| POST | `/api/orders/` | orders.js:36 | User | Partial; isolated API tests |
| GET | `/api/orders/track` | orders.js:44 | Public | Partial; isolated API tests |
| GET | `/api/orders/my` | orders.js:57 | User | Partial; isolated API tests |
| GET | `/api/orders/my/:id` | orders.js:70 | User | Partial; isolated API tests |
| PATCH | `/api/orders/my/:id/cancel` | orders.js:78 | User | Partial; isolated API tests |
| GET | `/api/orders/` | orders.js:91 | Admin | Partial; isolated API tests |
| GET | `/api/orders/stats` | orders.js:112 | Admin | Partial; isolated API tests |
| GET | `/api/orders/:id` | orders.js:136 | Admin | Partial; isolated API tests |
| POST | `/api/orders/:id/payment/cod` | orders.js:148 | Admin | Partial; isolated API tests |
| PATCH | `/api/orders/:id/status` | orders.js:152 | Admin | Partial; isolated API tests |
| GET | `/api/cms/public/homepage` | cms.js:27 | Public | Partial; isolated API tests |
| GET | `/api/cms/public/announcements` | cms.js:52 | Public | Partial; isolated API tests |
| GET | `/api/cms/public/faqs` | cms.js:57 | Public | Partial; isolated API tests |
| GET | `/api/cms/public/blogs` | cms.js:62 | Public | Partial; isolated API tests |
| GET | `/api/cms/public/blogs/:slug` | cms.js:67 | Public | Partial; isolated API tests |
| GET | `/api/cms/public/settings` | cms.js:73 | Public | Not directly tested |
| GET | `/api/cms/public/design-images` | cms.js:79 | Public | Not directly tested |
| GET | `/api/cms/design-images` | cms.js:97 | Admin | Not directly tested |
| PUT | `/api/cms/design-images` | cms.js:102 | Admin | Not directly tested |
| DELETE | `/api/cms/design-images/:id` | cms.js:115 | Admin | Partial; isolated API tests |
| GET | `/api/cms/settings` | cms.js:151 | Admin | Not directly tested |
| PUT | `/api/cms/settings` | cms.js:157 | Admin | Not directly tested |
| GET | `/api/cms/banners` | cms.js:185 | Admin | Partial; isolated API tests |
| POST | `/api/cms/banners` | cms.js:186 | Admin | Partial; isolated API tests |
| PUT | `/api/cms/banners/:id` | cms.js:199 | Admin | Partial; isolated API tests |
| DELETE | `/api/cms/banners/:id` | cms.js:226 | Admin | Partial; isolated API tests |
| GET | `/api/cms/announcements` | cms.js:233 | Admin | Partial; isolated API tests |
| POST | `/api/cms/announcements` | cms.js:234 | Admin | Partial; isolated API tests |
| PUT | `/api/cms/announcements/:id` | cms.js:245 | Admin | Partial; isolated API tests |
| DELETE | `/api/cms/announcements/:id` | cms.js:258 | Admin | Partial; isolated API tests |
| GET | `/api/cms/faqs` | cms.js:265 | Admin | Partial; isolated API tests |
| POST | `/api/cms/faqs` | cms.js:266 | Admin | Partial; isolated API tests |
| PUT | `/api/cms/faqs/:id` | cms.js:277 | Admin | Partial; isolated API tests |
| DELETE | `/api/cms/faqs/:id` | cms.js:290 | Admin | Partial; isolated API tests |
| GET | `/api/cms/homepage-sections` | cms.js:297 | Admin | Partial; isolated API tests |
| PUT | `/api/cms/homepage-sections/:key` | cms.js:301 | Admin | Partial; isolated API tests |
| GET | `/api/cms/blogs` | cms.js:322 | Admin | Partial; isolated API tests |
| POST | `/api/cms/blogs` | cms.js:323 | Admin | Partial; isolated API tests |
| PUT | `/api/cms/blogs/:id` | cms.js:335 | Admin | Partial; isolated API tests |
| DELETE | `/api/cms/blogs/:id` | cms.js:349 | Admin | Partial; isolated API tests |
| GET | `/api/cms/stats` | cms.js:356 | Admin | Partial; isolated API tests |
| POST | `/api/auth/register` | auth.js:27 | Public | Partial; isolated API tests |
| POST | `/api/auth/login` | auth.js:58 | Public | Partial; isolated API tests |
| POST | `/api/auth/google` | auth.js:105 | Public | Partial; isolated API tests |
| GET | `/api/auth/me` | auth.js:148 | Public | Partial; isolated API tests |
| GET | `/api/categories/` | categories.js:97 | Public | Partial; isolated API tests |
| GET | `/api/categories/manage` | categories.js:106 | Admin | Partial; isolated API tests |
| GET | `/api/categories/manage/:id` | categories.js:156 | Admin | Partial; isolated API tests |
| POST | `/api/categories/` | categories.js:163 | Public | Partial; isolated API tests |
| PATCH | `/api/categories/:id` | categories.js:194 | Admin | Partial; isolated API tests |
| DELETE | `/api/categories/:id` | categories.js:235 | Admin | Partial; isolated API tests |
| GET | `/api/categories/:slug` | categories.js:255 | Public | Partial; isolated API tests |
| GET | `/api/uploads/config` | uploads.js:53 | Admin | Partial; isolated API tests |
| POST | `/api/uploads/sign` | uploads.js:68 | Admin | Partial; isolated API tests |
| GET | `/api/uploads/assets` | uploads.js:95 | Admin | Partial; isolated API tests |
| POST | `/api/uploads/assets` | uploads.js:125 | Admin | Partial; isolated API tests |
| DELETE | `/api/uploads/assets/:id` | uploads.js:199 | Admin | Partial; isolated API tests |
| GET | `/api/products/` | products.js:71 | Public | Partial; isolated API tests |
| GET | `/api/products/slug/:slug` | products.js:115 | Public | Partial; isolated API tests |
| GET | `/api/products/manage` | products.js:189 | Admin | Partial; isolated API tests |
| GET | `/api/products/inventory` | products.js:210 | Admin | Partial; isolated API tests |
| GET | `/api/products/inventory/movements` | products.js:234 | Admin | Partial; isolated API tests |
| GET | `/api/products/manage/:id` | products.js:256 | Admin | Partial; isolated API tests |
| GET | `/api/products/:id` | products.js:264 | Public | Partial; isolated API tests |
| POST | `/api/products/` | products.js:311 | Admin | Partial; isolated API tests |
| PUT | `/api/products/:id` | products.js:359 | Admin | Partial; isolated API tests |
| POST | `/api/products/:id/stock/adjust` | products.js:494 | Admin | Partial; isolated API tests |
| POST | `/api/products/:id/stock/set` | products.js:504 | Admin | Partial; isolated API tests |
| DELETE | `/api/products/:id` | products.js:517 | Admin | Partial; isolated API tests |

The route list includes route shapes, not all request fields, validators, downstream queries, or expected response schemas. Those require a full endpoint-by-endpoint contract audit before claiming exhaustive coverage.
