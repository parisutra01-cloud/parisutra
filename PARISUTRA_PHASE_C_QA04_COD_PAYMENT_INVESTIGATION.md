# Parisutra QA-04 — COD Payment Recording: Read-Only Investigation

- **Date:** 2026-11-21
- **Scope:** investigation only. **Nothing was implemented.** This report is the only file created.
- **Branch / HEAD:** `main` @ `844b76fbc240a62e83ec9485b1bffbd86d144094`

**Evidence labels used in this report:**
- **[verified]**: observed by running the real API on an isolated, throwaway local MongoDB (a probe script kept outside the repository, §12).
- **[code]**: read from the source.
- **[assumption]**: an inference or business judgement that has not been tested.

---

## 1. Executive summary

- **QA-04 is confirmed [verified].**
  - A COD order goes pending → processing → shipped → delivered with `paymentStatus` stuck at `pending`.
  - No API route can change it: the status endpoint ignores `paymentStatus`, and every plausible payment route returns 404.
  - The dashboard reports **₹0 paid** and the full amount as **unpaid**, even after delivery.
  - For a COD-only store, paid revenue is permanently ₹0.
- **Why it happens [code].** `paymentStatus` is written in exactly **two** places, both at order creation:
  - `createCodOrder` → `pending`;
  - Razorpay verification → `paid`.

  Nothing ever updates it afterwards. The model also has no field for who recorded a payment or when.
- **Security boundaries are sound today [verified].**
  - Customers can't set payment fields: they are ignored at checkout, and customers get 403/404 on everything else.
  - Admins can't set them either, because no route exists.
  - A new payment action is therefore the *only* way payment state would change after creation, so its rules must be strict.
- **Recommended rule:**
  - **admin-only**;
  - **`paymentMethod === 'cod'` only**;
  - **`paymentStatus` exactly `pending` → `paid`**;
  - **order `status === 'delivered'` only**;
  - one atomic, conditional, idempotent update that records who did it and when.

  **Delivered-only is recommended over shipped-and-delivered** (§8): with the current state machine, a shipped order **can never be cancelled or returned**, so a payment recorded at "shipped" for a parcel that is later refused could never be corrected.
- **Revenue would follow automatically [verified/code].** `revenue.paid` already counts `paymentStatus = paid AND status ≠ cancelled`, regardless of method. No dashboard change is needed.
- **A serious related defect found, separate from QA-04 (§11, N-1, P1) [verified]:**
  - **three parallel Razorpay verifications of one payment created three paid orders**;
  - paid revenue tripled (₹1,797 for one ₹599 payment);
  - each would also deduct stock.

  This is in the Razorpay path (audit S-02 / Phase 5H scope). The QA-04 change doesn't touch it, but it shows payment writes must be conditional and idempotent.

## 2. Exact reproduction of the original defect [verified]

This was run on a throwaway `mongod` through the real API (§12). It's a single ₹599 COD order (₹500 + ₹99 shipping).

| Step | Request | HTTP | Stored `status` / `paymentStatus` / `paymentMethod` | `revenue.paid` / `unpaid` |
|---|---|---|---|---|
| 1 | Customer `POST /api/orders`, with **`paymentStatus:"paid", paymentMethod:"razorpay", status:"delivered", total:1` injected in the body** | 201 | `pending` / `pending` / `cod` (injected fields ignored; total computed server-side as 599) | 0 / 599 |
| 2 | Admin `PATCH /orders/:id/status {status:"processing", paymentStatus:"paid", paymentMethod:"razorpay"}` | 200 | `processing` / **`pending`** / `cod` | — |
| 3 | Same with `status:"shipped"` | 200 | `shipped` / **`pending`** / `cod` | — |
| 4 | Same with `status:"delivered"` | 200 | `delivered` / **`pending`** / `cod` | **0 / 599** |
| 5 | Admin tries every plausible route (below) | — | unchanged: `delivered` / `pending` / `cod` | 0 / 599 |

Admin attempts in step 5:

| Request | HTTP |
|---|---|
| `PATCH /orders/:id {paymentStatus:"paid"}` | 404 (no such route) |
| `PUT /orders/:id {paymentStatus:"paid"}` | 404 |
| `PATCH /orders/:id/payment` | 404 |
| `POST /orders/:id/payment` | 404 |
| `POST /orders/:id/mark-paid` | 404 |
| `PATCH /orders/:id/status {status:"paid"}` | 400 "Invalid order status" |
| `PATCH /orders/:id/status {paymentStatus:"paid"}` (no status) | 400 "Invalid order status" |

Customer attempts on their own delivered COD order:

| Request | HTTP |
|---|---|
| `PATCH /orders/:id/status` | **403** "Admin access required" |
| `PATCH /orders/my/:id {paymentStatus}` | 404 |
| `PATCH /orders/my/:id/cancel {paymentStatus}` | 400 "A delivered order is final…" (body ignored) |
| `PATCH /orders/:id/payment` | 404 |

Payment status unchanged in every case.

The admin UI says it explicitly (`AdminOrderDetailPage.jsx:178`): *"Refunds, payment capture and marking cash-on-delivery orders as paid are not available here."*

## 3. Current order and payment lifecycle

```
 COD checkout  POST /api/orders                       Razorpay  POST /payments/razorpay/prepare → (browser pays) → POST /payments/razorpay/verify
 routes/orders.js → services/orderService.createCodOrder         routes/payments.js → orderService.createOrder (after HMAC signature check)
   writes: paymentMethod='cod', paymentStatus='pending',           writes: paymentMethod='razorpay', paymentStatus='paid',
           status='pending', totals (server-computed),                     status='pending', razorpayOrderId/PaymentId,
           stockReservation{reservedAt, lines} (atomic $inc),              stock via deductStock (non-atomic), NO stockReservation;
           orderNumber (atomic counter)                                    PaymentIntent.status='completed' (separate, later write)
                │                                                                   │
                └──────────────────────────────┬────────────────────────────────────┘
                                               ▼
                 ORDER STATUS (services/orderStatus.js; PATCH /orders/:id/status admin; PATCH /orders/my/:id/cancel customer)
                    pending ──► processing ──► shipped ──► delivered   (terminal)
                       │            │
                       └──► cancelled ◄┘                               (terminal; pending→shipped also allowed)
                    writes: status only (conditional on current status); cancel also sets cancelledAt, cancelledBy,
                            stockReservation.restoredAt in a transaction. NEVER writes paymentStatus.

                 PAYMENT STATUS after creation:  no writer exists anywhere (pending stays pending; paid stays paid,
                 even when the order is cancelled; 'failed' is in the enum but nothing ever sets it)

                 DASHBOARD  GET /api/orders/stats → services/orderStats.getDashboardStats (aggregation, never cached)
                    paid   = Σ total where paymentStatus='paid' AND status≠'cancelled'
                    unpaid = Σ total where paymentStatus≠'paid' AND status≠'cancelled'
                    cancelledPaid = Σ total where paymentStatus='paid' AND status='cancelled'
```

**Fields written at each step**

| Path | Code | Fields written |
|---|---|---|
| A. COD creation | `routes/orders.js` `POST /` → `orderService.createCodOrder` (lines ≈164–210) | `orderNumber`, `user`, `customerName/Email/Phone` (email from the account), `items`, `subtotal`, `shipping`, `total`, **`paymentMethod:'cod'`**, **`paymentStatus:'pending'`**, `status:'pending'`, `shippingAddress`, `stockReservation`. Body payment fields are never read [verified, step 1]. |
| B. Online creation | `routes/payments.js` `/razorpay/verify` → `orderService.createOrder` (lines 52–91) | As above, but **`paymentMethod:'razorpay'`**, **`paymentStatus:'paid'`**, `razorpayOrderId`, `razorpayPaymentId`. No `stockReservation`. Then `PaymentIntent.status='completed'` [verified: 200, `paid`/`razorpay`, `stockReservation: null`]. A bad signature gets 400 [verified]. |
| C. Status transitions | `orderStatus.moveStatus` (conditional `{_id, status}` update), `cancelOrder` (transaction) | `status`; on cancel also `cancelledAt`, `cancelledBy`, `stockReservation.restoredAt`/`missingProducts`. The route reads only `req.body.status` (`orders.js:166–176`). |
| D. Payment status changes | **none** | — |
| E. Dashboard | `orderStats.getDashboardStats` | read-only aggregation |

## 4. Relevant files, routes, functions and fields

| Area | Location |
|---|---|
| Model | `server/src/models/Order.js`. `paymentMethod` enum `['paid','cod','razorpay']` (default `'cod'`). `paymentStatus` enum `['pending','paid','failed']` (default `'pending'`). `status` enum. **No `paidAt`, `paymentRecordedBy` or `paymentNote` fields.** |
| Admin status route | `server/src/routes/orders.js:166` `PATCH /:id/status` (`authRequired, adminRequired`). It validates only `status`. |
| Customer cancel | `orders.js:111` `PATCH /my/:id/cancel` → `cancelOrder({ actor:'customer', ownerId })` |
| State machine | `server/src/services/orderStatus.js` `ORDER_TRANSITIONS`, `moveStatus`, `cancelOrder`, `changeOrderStatus` |
| Creation | `server/src/services/orderService.js` `createCodOrder`, `createOrder`, `insertOrder`, `deductStock`, `reserveLine` |
| Online payment | `server/src/routes/payments.js` (`prepare`, `verify`), `server/src/utils/razorpayClient.js` (`verifyRazorpaySignature`, a local HMAC), `server/src/models/PaymentIntent.js` |
| Stats | `server/src/services/orderStats.js`, `GET /api/orders/stats` (`orders.js:145`) |
| Projections | `server/src/utils/orderInput.js` `toOrderSummary` (`paymentStatus`, `paymentMethod`), `toOrderDetail` (`payment{method,status,razorpay*}`), `toTrackingView` (no payment data), `PAYMENT_STATUSES` |
| Admin identity | `server/src/middleware/auth.js` `adminRequired` sets `req.authUser = { _id, role }` from the **database** (QA-03), so it is available for recording who recorded a payment |
| Admin UI | `client/src/pages/admin/AdminOrderDetailPage.jsx` (payment card, status actions, line 178 notice), `client/src/pages/admin/AdminDashboard.jsx` (revenue cards), `client/src/utils/adminOrders.js` (`PAYMENT_LABELS` with pending = "Unpaid", `METHOD_LABELS` with `paid` = "Prepaid") |
| Customer UI | The account order pages don't show payment status (searched). Public tracking excludes payment data [code]. `GET /orders/my` returns the full order document, including `paymentStatus` [code]. |

## 5. API behaviour and authorisation findings

| Question | Finding |
|---|---|
| Are payment fields protected from customers? | **Yes [verified].** Checkout ignores body `paymentStatus`/`paymentMethod`/`status`/`total`. Customers get 403 on the admin status route, and no customer route updates payment. |
| Can an admin set payment today? | **No [verified]:** no route. |
| Could a COD payment action affect online verification? | Not if it is scoped to `paymentMethod: 'cod'`. Online orders are created already `paid`, and verification never reads or writes COD orders [code]. A COD action that *didn't* check the method could act on `razorpay` orders, but they are already `paid`, so a `pending` → `paid` condition would not match them anyway. |
| Could an admin action mark an online order paid without a verified payment? | Only if the action ignored the method. **Online orders only exist after signature verification**, already `paid` [code/verified], so no `pending` online order exists through the normal flow [code]. **But** the legacy enum value `paymentMethod: 'paid'` ("Prepaid") and documents with **no** `paymentMethod` (old or imported data) also exist as possibilities [verified: a raw-inserted order without a method shows `payment.method: null` and counts as **unpaid**]. The action must require **exactly** `paymentMethod === 'cod'` in the database filter, not "not razorpay", and must not rely on the Mongoose default. |
| Could cancelled orders be marked paid? | Not under the recommended rule (`status: 'delivered'` in the filter). Today a cancelled order keeps whatever payment status it had: a cancelled Razorpay order stays `paid` and is reported as `cancelledPaid` [verified]. |
| Could repeated requests duplicate payment state or audit entries? | With a conditional update `{ _id, paymentMethod:'cod', paymentStatus:'pending', status:'delivered' } → $set { paymentStatus:'paid', paidAt, paymentRecordedBy }`, a repeat matches nothing. It should then answer "already recorded" (200, `changed: false`) without writing again, the same idempotent pattern as status changes [code: `moveStatus` returns `changed: false`]. Any audit line must be written **only** when the update changed a document. |
| Simultaneous admin requests? | One atomic `findOneAndUpdate` on one document: exactly one wins, and the others see `paymentStatus: 'paid'` and become no-ops. With delivered-only there is **no race with status changes**: `delivered` is terminal and can't be cancelled [verified: delivered → cancelled 400, delivered → shipped 400]. |
| Is the admin identity available? | **Yes [code]:** `req.authUser._id` from the database (QA-03). No schema field exists to store it yet. |
| Do demoted or deleted admins get blocked? | Yes, by the QA-03 `adminRequired` on any new admin route (REV tests). |

## 6. Dashboard revenue findings

| Question | Finding |
|---|---|
| How are `paid` and `unpaid` calculated? | **[code/verified]** Over orders whose **`createdAt`** is in the optional range: `paid` = Σ`total` where `paymentStatus='paid'` AND `status≠'cancelled'`; `unpaid` = Σ`total` where `paymentStatus≠'paid'` (pending, failed or missing) AND `status≠'cancelled'`. |
| Would a COD order marked paid be included automatically? | **Yes [code].** The rule ignores `paymentMethod`. The order would move from `unpaid` to `paid` with no dashboard change. |
| Cancelled orders? | Excluded from both `paid` and `unpaid`. Cancelled-but-paid orders are reported separately as `cancelledPaid` [verified: a cancelled Razorpay order → `cancelledPaid 599`]. |
| Are online and COD treated the same way? | **Yes [code].** Same predicate. The difference is only that online orders start `paid`. |
| Does any frontend calculation disagree with the backend? | **No [code].** `AdminDashboard.jsx` only formats `stats.revenue.*`. The Orders page shows per-order `paymentStatus`. No client-side revenue maths exists. |

**Related accounting notes** (not defects in QA-04; listed for awareness):
- **R-1 · Revenue is attributed by order *creation* date, not payment date [verified].** With `?from=&to=`, a COD order placed on day 1 and paid on day 9 counts as day-1 revenue. That's acceptable if documented, but "paid revenue this week" would include cash collected later. There is no `paidAt` field to do otherwise; the proposed `paidAt` would enable it later.
- **R-2 · "Unpaid order value" mixes everything not yet paid [verified].** It includes pending, processing and shipped COD orders, plus documents with odd or missing payment data (the legacy method-less test order counted as unpaid). It means "not yet collected", not "overdue".

## 7. Risks: online payments, cancellations, duplicates, concurrency

| Risk | Assessment |
|---|---|
| Marking a Razorpay or "Prepaid" order paid | Prevented by the filter requiring `paymentMethod: 'cod'` exactly (documents without a method don't match). Needs a test. |
| Marking a cancelled order paid | Prevented by requiring `status: 'delivered'`. Needs a test. |
| Marking an undelivered order paid | Prevented by `status: 'delivered'` (§8). |
| A double-click or retry | An idempotent conditional update; the second request is a no-op (`changed: false`). The UI should also have an in-flight guard (the QA-13 pattern). |
| Two admins at once | One atomic write; the rest are no-ops. Same `{ _id, …current state }` filter technique as `moveStatus`. |
| Payment recorded, then order cancelled | **Impossible** with delivered-only: `delivered` is terminal. With shipped allowed it is also impossible (shipped can't be cancelled), but that's exactly the problem (§8). |
| Reversing a mistaken recording | No reversal path exists in the recommendation. **Decision needed:** either none (keep it simple and auditable) or an admin "undo within N minutes" / "mark unpaid" with its own audit fields. Not proposed for the minimal scope. |
| Auditability | No audit collection exists. Stock audit is stdout-only (QA-17). The minimal option is fields on the order (`paidAt`, `paymentRecordedBy`), plus an optional free-text reference such as a courier remittance id. |
| Customer visibility | `GET /orders/my` would expose `paymentStatus: 'paid'` and any new fields to the customer [code]. `paymentRecordedBy` (an admin user id) **should not** be in customer responses. Needs a projection check and a test. |

## 8. Recommended business rule: delivered only, or shipped and delivered?

**Recommendation: delivered only.**

| Option | Consequences |
|---|---|
| **Delivered only** (recommended) | Matches how COD works: cash changes hands when the parcel is handed over. **No correction problem:** delivered is terminal, so a recorded payment can never end up on a cancelled or returned order. **No race** with status changes. The admin must mark the order *Delivered* first, then *Record cash received*: two deliberate steps, so a single mis-click can't jump an order to paid. Downside: if the courier confirms delivery and cash together, the admin does two clicks. |
| **Shipped and delivered** | Lets the admin record payment before marking delivery, for example when a courier remittance report arrives first. **But** [verified] the state machine allows **shipped → delivered only**: there is no shipped → cancelled or shipped → returned. If a parcel recorded as paid at "shipped" is then refused or returned to origin (RTO, common with COD), the order can never be cancelled and **would stay counted as paid revenue for money never received**, with no path to fix it. It also allows recording cash for a parcel nobody has received, which contradicts the COD meaning. |

**The full proposed rule** [proposal, not implemented]:
- **Who:** admin only, via the QA-03 database role check.
- **Which orders:** exactly `paymentMethod === 'cod'`, `paymentStatus === 'pending'` and `status === 'delivered'`. All three are checked **in the database update filter**, not only in application code.
- **Effect:** `paymentStatus` → `paid`, `paidAt = now`, `paymentRecordedBy = req.authUser._id`. An optional short `paymentReference`/note is up to you.
- **Repeats:** idempotent. An already-paid COD order → 200 `changed: false`, with no second write and no second audit line.
- **Refusals:** 409 with a clear reason for not delivered, not COD, cancelled, or failed; 404 for an unknown order; 400 for a malformed id.
- **Explicitly not included:** automatic "paid on delivery" (not approved), refunds, partial payments, and reversals (separate decisions).

## 9. Proposed minimal implementation scope (proposal only; not implemented)

1. **Model** (`Order.js`): add optional `paidAt: Date` and `paymentRecordedBy: ObjectId (ref User)`. No migration needed; existing documents simply lack them.
2. **Service** (`orderStatus.js` or a new `orderPayment.js`): a `recordCodPayment({ orderId, adminId })` that runs one `findOneAndUpdate` with the full condition filter. If nothing matched, one read decides the response: 404 for a missing order, `changed: false` if already paid, 409 with the reason otherwise.
3. **Route** (`orders.js`): `POST /api/orders/:id/payment/cod` (`authRequired, adminRequired`), with **no request body fields used**. No status, amount or method is taken from the client. Response `{ order, changed }`, using the existing detail projection.
4. **Projection** (`orderInput.js`): add `payment.paidAt` and `payment.recordedBy` (name or id) to the **admin** detail only. Make sure customer responses don't carry `paymentRecordedBy`. This needs a check of `/orders/my`, which currently returns the raw document.
5. **Admin UI** (`AdminOrderDetailPage.jsx`):
   - a **Record cash received** button, shown only for delivered + COD + pending;
   - a confirmation dialog stating the amount;
   - an in-flight guard and success only after the server confirms (QA-13 pattern);
   - the card then shows "Paid · recorded by X at T";
   - replace the line 178 notice.
6. **Dashboard:** no change (it already counts it).
7. **Not in scope:** Razorpay (N-1 and S-02, Phase 5H), refunds and returns (QA-06), reversals, auto-pay on delivery.

**Expected size:** about 6 files changed and 3 new test files. No new dependency and no change to existing contracts, apart from additive fields.

## 10. Regression tests needed

**API (new):**
- **P-01:** a delivered COD pending order → 200, `paymentStatus: 'paid'`, `paidAt` set, `paymentRecordedBy` = the admin's id; the stored document matches.
- **P-02:** dashboard before and after: `revenue.paid` + the total, `revenue.unpaid` − the total, `paidOrders` + 1.
- **P-03:** refused with 409 and unchanged for each of: pending, processing, **shipped**, cancelled COD orders.
- **P-04:** refused for `paymentMethod: 'razorpay'`, the legacy `'paid'`, and a missing method (raw-inserted).
- **P-05:** refused for `paymentStatus: 'failed'`; a repeat on an already `paid` order → 200 `changed: false` with **no** field changes (`paidAt` keeps the first value).
- **P-06:** 10 parallel requests → exactly one write. `paidAt` and `paymentRecordedBy` are those of the single winner, and the rest are `changed: false`.
- **P-07:** authorisation. Anonymous 401, customer 403, **demoted admin 403, deleted admin 401** (QA-03), and the customer's own order via any customer route → no change.
- **P-08:** request-body payment fields are ignored (for example `{ paymentStatus:'failed', amount:1 }` changes nothing beyond the fixed transition).
- **P-09:** malformed id → 400, unknown id → 404.
- **P-10:** `PATCH /orders/:id/status` still ignores `paymentStatus` (a regression guard for the step-2 behaviour).
- **P-11:** customer responses (`/orders/my`, `/orders/my/:id`, `/orders/track`) don't expose `paymentRecordedBy`; tracking still has no payment data.

**Browser (new):**
- **PB-01:** a delivered COD order shows **Record cash received**; confirm → "Paid" after the server responds; the dashboard shows the new paid revenue.
- **PB-02:** the button is hidden for shipped, cancelled, Razorpay and already-paid orders.
- **PB-03:** a double-click sends one request.
- **PB-04:** a server error → a visible error, the status stays "Unpaid", the button is usable again.
- **PB-05:** a 409 (for example another admin recorded it first) → a clear message and the latest state after reload.

**Existing suites that must stay green:** `orders`, `order-status` (OS-01 transition matrix), `order-admin` (OA-04, ST-02 revenue rules), `dashboard`, `stock-reservation` (including its Razorpay prepare case), `authorization`, `admin-token-revocation`, `admin-orders` browser (AO-01/02).

**Current coverage of the related areas** [code, and run in §12]:

| Area | Existing coverage | Gap for QA-04 |
|---|---|---|
| COD creation | `orders.test` ORD-01/01b/01c/01d, `stock-reservation`, `order-status` OS-13 | — |
| Payment verification (Razorpay) | **None** for `/payments/razorpay/verify`. `stock-reservation` only calls `prepare` (503 without config). | Not QA-04, but N-1 shows it is needed |
| Status transitions | `order-status` OS-01…13 (matrix, races, cancellation), `orders` ORD-07/08/09/14/20/21 | Payment-status invariance through transitions (P-10) |
| Dashboard revenue | `order-admin` ST-02 (cancelled and unpaid never counted as paid), OA-04 (payment-status filter), `dashboard` DASH-06, browser AO-01/02 | Unpaid → paid movement (P-02) |
| Authorisation | `authorization` AUTHZ, `admin-token-revocation` REV | The new route (P-07) |
| Concurrency | Status races (OS-05/06/07) | Payment race (P-06) |

## 11. Newly discovered related defects (separate from QA-04)

| ID | Severity | Finding | Evidence |
|---|---|---|---|
| **N-1** | **P1** | **Duplicate paid orders from one Razorpay payment.** Three parallel `POST /payments/razorpay/verify` calls with the same valid intent and signature all returned 200 and **created three paid orders**; paid revenue tripled (₹1,797 for one ₹599 payment). Cause [code]: `PaymentIntent.findOne({ status:'pending' })`, then `createOrder`, then `intent.status='completed'`, three separate steps with no atomic claim. Each order also runs `deductStock` [code], so stock would be deducted three times. This is the same family as audit S-02 (Phase 5H). A double-tap on "Pay" or a client retry could trigger it in production. | [verified] probe, `payments.js:59–94`, `orderService.js:52–91` |
| N-2 | P2 | **A cancelled online order stays `paid`, with no refund tracking.** It is reported as `cancelledPaid` (by design), but there's no way to record a refund (QA-06). | [verified] |
| N-3 | P2 | **Online orders have no stock reservation record**, so cancelling one doesn't restore stock (known S-02). | [verified] `stockReservation: null` |
| N-4 | P3 | **The legacy `paymentMethod: 'paid'` enum value** ("Prepaid") is undefined business-wise. Nothing writes it [code], but the enum and UI label exist. Orders with this or a missing method count as unpaid when `paymentStatus` isn't `paid`. | [code] / [verified] |
| N-5 | P3 | **`paymentStatus: 'failed'` is never set** by any code path [code]. Failed online payments never create an order, so the value is unused but filterable in the admin list. | [code] |
| N-6 | P2 | **No shipped → cancelled/returned transition** [verified: 400]. A COD parcel refused at the door (RTO) can't be represented; it stays "shipped" (and "unpaid") forever. This is the reason for the delivered-only recommendation. | [verified] |
| N-7 | P3 | **Revenue is attributed by creation date** (R-1), and "unpaid" includes undelivered orders (R-2). Documentation and labelling only. | [verified] |

## 12. Test execution, safety and confirmation

**Isolated probe [verified data in this report]:**
- **Where:** a script in the session scratchpad (**outside the repository**) using the repository's own test harness. Throwaway `mongod` on `127.0.0.1` with a random port and a temporary database (deleted afterwards), and an API child process with a synthetic environment (`server/.env` never read).
- **Razorpay was exercised offline:** fake local key values in the API's environment, a `PaymentIntent` inserted directly into the throwaway database, and the HMAC signature computed locally. `verifyRazorpaySignature` is a local computation; **no request reached Razorpay** (the `prepare` endpoint, which would call Razorpay, was not used).

**Existing tests run (read-only, isolated):**
- `orders`, `order-status`, `order-admin`, `dashboard`, `stock-reservation` and `authorization` (`server/test/api/`): **63/63 pass, 0 skipped**.
- The full suites weren't re-run, because no code changed. The baseline from QA-13 stands: unit 206/206, API 337/337, regression 62/72 (the same 10 known failures), browser 133/133, build passing.

**Confirmation:**
- **No application code, tests, configuration, dependencies or documentation were changed.** The only file created is this report.
- **The existing uncommitted working tree is unchanged** (SHA-1 compared before and after; §13).
- **Nothing was staged, committed, pushed or deployed.**
- **No external service was contacted:** Atlas, Razorpay, Cloudinary, Firebase and production APIs were not touched. Probe data existed only in throwaway local databases, which were deleted.

## 13. Git state

| Check | Result |
|---|---|
| Branch / HEAD | `main` / `844b76fbc240a62e83ec9485b1bffbd86d144094` (unchanged) |
| Pre-existing uncommitted entries (56 tracked and untracked) | **All byte-identical** (SHA-1 compared before and after) |
| New files | **Only this report** (`PARISUTRA_PHASE_C_QA04_COD_PAYMENT_INVESTIGATION.md`) |
| Tracked files modified by this investigation | None |
| Staged / committed / pushed / deployed | Nothing |
| Leftover processes | None (throwaway `mongod` instances stopped, temporary databases removed) |
| External services contacted | None |
