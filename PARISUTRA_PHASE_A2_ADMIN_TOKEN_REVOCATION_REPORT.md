# Parisutra Phase A2 — QA-03 Administrator Token Revocation

- **Date:** 2026-11-21
- **Scope:** QA-03 (earlier ADM-008, SEC-B) only. QA-14 (login throttling) has not been started.
- **Branch / HEAD:** `main` @ `844b76fbc240a62e83ec9485b1bffbd86d144094`. Unchanged; nothing staged, committed, pushed or deployed.

## 1. Summary

Admin authorisation now uses the account's **current state in MongoDB** on every admin request. A JWT's frozen `role` claim no longer grants anything:
- **Demoted** admins are refused with 403 on their next request.
- **Deleted** admins are refused with 401 on their next request.
- **Database failure:** if the account can't be checked, the request fails closed with 503.

The fix is one middleware change. There is no new schema, no new token system, no cache, and no change to login, registration or customer routes. AUTH-13 and AUTH-14 now pass; the regression suite goes from 59/72 to **61/72**.

## 2. Root cause

| Step | Code (before) | Problem |
|---|---|---|
| Token issue | `routes/auth.js` `signToken()`: `jwt.sign({ sub, role: user.role }, JWT_SECRET, { expiresIn: '7d' })`, used by `/login`, `/register` and `/google` | The role is **frozen into the token** at login time, for 7 days. |
| Authentication | `middleware/auth.js` `authRequired`: `jwt.verify()`, then `req.userId = payload.sub; req.userRole = payload.role` | Checks only the signature and expiry. **No database access.** |
| Authorisation | `middleware/auth.js` `adminRequired`: `if (req.userRole !== 'admin') → 403` | Trusts the frozen claim. The account's current role, or whether it still exists, was never checked. |
| Logout | `AuthContext.logout()` removes the token from `localStorage` | Client-side only; the server can't tell. |

So any validly signed admin token kept full admin read and write access until it expired. The probe in the complete audit showed a demoted admin still creating a published announcement (201).

**Other investigation findings**
- **No disabled-account state exists.** The `User` model has `role: 'customer' | 'admin'` and no status, disabled or token-version field. There is no admin API that deletes, demotes or disables users; such changes are made in the database. "Disabled" therefore isn't a state that exists, so no schema was added for it (spec: only add one if necessary). Demotion to `customer` is how access is removed.
- **`req.userRole` was read only by `adminRequired`.** `attachUser` is defined but never used.
- **Every admin route is covered.** All 26 uses of `adminRequired` are directly preceded by `authRequired`, and every admin router is an `asyncRouter`. `payments.js` uses a plain `Router` but has no admin routes.
- **The client already uses the database role.** On load it calls `/auth/me`, which reads the account from the database; this is why the UI already redirected a demoted admin while the API still accepted them.

## 3. Files changed

| File | Change |
|---|---|
| `server/src/middleware/auth.js` | `authRequired` no longer copies the token's `role` claim onto the request (it still sets `req.userId`). `adminRequired` is now async. It loads the account (`User.findById(sub).select('role').lean()`) and decides from the current role, failing closed on database errors. `attachUser` is unchanged. |
| `server/test/unit/admin-required.test.js` | **New.** 10 tests (stubbed lookup). |
| `server/test/api/admin-token-revocation.test.js` | **New.** 14 tests (real API, isolated database). |
| This report | — |

**Not changed:**
- Routes, the token format, login, registration, Google sign-in, `/auth/me`.
- The client, the User model, the harness, existing tests and expectations, `package.json`, dependencies and deployment configuration.
- `server/test/regression/auth.regression.test.js`. AUTH-13 and AUTH-14 now pass without any edit. AUTH-15 (QA-14) still fails, so per `server/test/README.md` the file stays in the regression suite until it is fully green.

## 4. Authentication flow, before and after

**Before:**
1. `authRequired` checks signature and expiry, then sets `req.userId` and `req.userRole` from the token's claim.
2. `adminRequired` checks the token's claim: `'admin'` → allow.

**After:**
1. `authRequired` checks signature and expiry, then sets `req.userId` only. Customer routes are unchanged.
2. `adminRequired`:
   - a `sub` that is not a valid ObjectId → **401**, with no database query;
   - otherwise one lookup, `User.findById(sub).select('role').lean()` (primary-key point lookup):
     - lookup throws (database down, timeout…) → `next(err)` → central handler → **503** "Service temporarily unavailable". **Never `next()`.**
     - no such account → **401** "Your session is no longer valid. Please sign in again."
     - role ≠ `'admin'` → **403** "Admin access required";
     - role = `'admin'` → `req.userRole` and `req.authUser` are set from the database, then `next()`.

### Exact behaviour per account state

| Account state at request time | Admin API | Customer API (`authRequired` only) |
|---|---|---|
| Current admin | ✅ allowed | ✅ allowed |
| Customer (never an admin) | 403 | ✅ allowed |
| **Demoted** (admin → customer), old admin token | **403** from the next request on, reads and writes alike | ✅ allowed (still a valid customer) |
| **Deleted**, old token | **401**, reads and writes alike | Unchanged from before. For example, `/auth/me` and `/users/profile` return 404 and checkout returns 401, because those handlers already look the account up. See R-3. |
| Promoted (customer → admin), old customer token | ✅ allowed straight away (the database is the source of truth; no re-login needed) | ✅ allowed |
| **Disabled** | Not a state in the current model (§2) | — |
| Validly signed token with `role: 'admin'` for a customer account | 403 (the claim is ignored) | ✅ allowed |
| Role claim forged without the secret | 401 (signature) | 401 |
| Expired, malformed or missing token | 401 | 401 |
| Signed token with a missing, malformed or unknown `sub` | 401 | Varies by route (unchanged) |
| Database unavailable during the check | **503, no access** | Unchanged |

## 5. Tests and results

### New tests

| Suite | File | Result |
|---|---|---|
| Unit | `server/test/unit/admin-required.test.js` | **10/10** |
| API | `server/test/api/admin-token-revocation.test.js` | **14/14** |

**Covered by the new tests:**
- REV-01 to REV-04 run **18 admin endpoints** for each account state: 12 reads across orders, statistics, order detail, products, inventory, categories, contact messages, wholesale enquiries, uploads and CMS, plus 6 writes (create category, create announcement, order status change, stock adjustment, product edit, product delete). REV-02, REV-03 and REV-04 also check in the database that no rejected write changed anything.

| Requirement | Tests |
|---|---|
| A current admin can use admin APIs | REV-01, REV-13 (fresh login), ADMREQ-01 |
| A customer token can't use admin APIs | REV-02 (all 18 endpoints; no data changed) |
| A demoted admin's old token is rejected | **AUTH-13**, REV-03 (all 18; no data changed), REV-14, ADMREQ-02 |
| A deleted admin's old token is rejected | **AUTH-14**, REV-04 (all 18; no data changed), REV-14, ADMREQ-03 |
| Disabled accounts | Not supported by the model (§2). ADMREQ-04 shows that anything other than exactly `role: "admin"` is refused, including `"Admin"`, `"superadmin"`, null, arrays and operator objects. |
| A modified or forged role claim can't grant access | REV-05 (validly signed `role: admin` for a customer → 403), REV-06 (forged without the secret → 401), ADMREQ-08 (the claim isn't copied onto the request), plus the existing AUTH-11b |
| Expired and invalid JWTs stay rejected | REV-08, REV-07 (bad `sub`), ADMREQ-05, plus the existing AUTH-08, AUTH-09, AUTH-10 and AUTH-11 |
| Normal customer access still works | REV-12 (`/auth/me`, profile, own orders, own order detail, checkout), REV-13 |
| Login and registration still work | REV-13 (admin login; registration with `role: "admin"` in the body still creates a customer), plus the existing AUTH-01…16 |
| Correct 401/403 without leaked details | REV-01…08 (every body scanned for Mongo, Cast, ObjectId, stack, E11000, jwt, secret), REV-14 (exact bodies), ADMREQ-06 (database errors become a generic 5xx; no host, IP or message is exposed) |
| Consistent across routes | REV-01…05 cover all 18 endpoints across 8 routers |
| Race and failure cases | REV-10 (a demotion during a burst of 10 parallel requests: afterwards, 20 parallel requests all get 403), REV-11 (deletion, then 10 parallel writes: all 401, nothing persisted), REV-09 (promote, demote, re-demote), ADMREQ-06/07 (database errors and synchronous throws fail closed) |

### Full suites, after the change

| Suite | Baseline after A1.1 | After A2 | Change |
|---|---|---|---|
| Unit (`npm run test:unit`) | 171/171 | **181/181** | +10 new tests |
| Stable API (`npm run test:api`) | 274/274 | **274 + 14 = 288/288** | +14 new tests |
| Regression (`npm run test:regression`) | 59/72 (13 failing) | **61/72** (11 failing) | **+2 passing: AUTH-13 and AUTH-14.** The remaining 11 are the same known failures (AUTH-15, CUST-01…03, WHS-01/02, SEC-I, SEC-J, SEC-M, CMS-03, CMS-07). No new failures. |
| Browser (`npm run test:e2e`) | 86/86 | **86/86** | none |
| Client build | passing | **passing** (1.62 s) | No client code changed |

No existing test or expectation was modified.

## 6. Performance and failure behaviour

**Cost:** one extra MongoDB query per **admin** request: `findById` on `_id` with a `role`-only projection, `lean()`. Customer and public requests make no extra query.

**Measured** on a throwaway local `mongod` with 20,002 users (scratchpad script, not in the repo):

| Measure | Result |
|---|---|
| Query plan | `IDHACK` (a direct `_id` point lookup; cost doesn't grow with collection size) |
| Lookup cost | **0.13 ms** each (average of 2,000) |
| Full admin request (`GET /categories/manage`, including the lookup) | p50 **1.09 ms**, p95 **2.21 ms** |

**On Atlas:** the lookup costs one network round trip to the database, typically a few milliseconds in the same region. Admin pages make a handful of requests, and admin traffic is small, so this is negligible.

**No duplicate lookups:** within one admin request the account is loaded once. No admin route loads the user again (`attachUser` is unused). The result is exposed as `req.authUser` so future code can reuse it instead of querying again.

**No cache, on purpose:** a cache would reopen a window in which a demoted or deleted admin keeps access. Correctness was chosen over saving about a millisecond.

**Failing closed:**
- Every lookup error goes to `next(err)`, including synchronous throws; it never calls `next()`.
- The central handler maps Mongo/Mongoose errors to 503 "Service temporarily unavailable" and other errors to 500 "Server error", without details.
- The admin role is set only after a successful lookup that returns `role === 'admin'`.

## 7. Remaining risks

| # | Item | Notes |
|---|---|---|
| R-1 | Requests already in flight when a demotion commits may still finish. | Inherent: the check is made at the start of each request. REV-10 shows every request *started* after the change is refused. |
| R-2 | No "disabled" state, and no way to log out everywhere. | Removing access means demoting or deleting the account. A password reset doesn't revoke existing admin tokens unless the role changes, because tokens carry no version. If you want that, it needs a `tokenVersion` or `passwordChangedAt` field checked in the same lookup. That is a schema change, deliberately not made (spec: only if necessary). |
| R-3 | Customer routes still trust a valid token for a deleted customer. | Out of scope (QA-03 is about admins). Effects are limited: such a token can only reach that user's own (now orphaned) data, and the handlers that need the account already return 401/404. |
| R-4 | The admin UI doesn't react specifically to a 401 from an admin API. | A deleted admin sees the error message ("Your session is no longer valid…") on the page, and is signed out on the next page load, when `/auth/me` returns 404. A global 401 handler is audit item S-04, not done here. |
| R-5 | The token still contains a `role` claim. | Harmless now, since it is ignored for authorisation. It was left in to avoid changing the token format. |
| R-6 | The client sends a deleted admin to `/login`, but a demoted admin to `/`. | Existing `AdminLayout` behaviour, unchanged. |

## 8. Working-tree integrity and safety

| Check | Result |
|---|---|
| All 22 entries uncommitted before this phase (5G.4 work, the audit, the A1 and A1.1 changes and reports) | **All 22 byte-identical** (SHA-1 compared before and after). The only changes are `server/src/middleware/auth.js` (modified) and three new files: two test files and this report. |
| HEAD | `844b76fbc240a62e83ec9485b1bffbd86d144094`, branch `main` |
| Staged / committed / pushed / deployed | Nothing |
| Stash, reset, clean, revert, deletions | None |
| Production services | **None contacted.** All tests and the benchmark used throwaway local `mongod` instances started by the harness. The API child process gets a synthetic environment, so `server/.env` is never read. |
