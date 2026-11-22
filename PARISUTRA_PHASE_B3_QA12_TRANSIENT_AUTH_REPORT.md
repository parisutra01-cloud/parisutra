# Parisutra Phase B3 — QA-12 Preserve Sessions During Transient Authentication Failures

- **Date:** 2026-11-21
- **Scope:** QA-12 only. QA-13 and the rest of Phase B have not been started.
- **Branch / HEAD:** `main` @ `844b76fbc240a62e83ec9485b1bffbd86d144094`. Unchanged; nothing staged, committed, pushed or deployed.

## 1. Summary

A temporary failure while the app checks the stored session no longer signs the admin out. This covers:
- network loss and timeouts;
- 403, 429, 500, 502 and 503 responses.

In each case the token is kept and the admin panel shows **"Couldn't confirm your access… You are still signed in"** with **Try again**. Retry recovers without a new login.

A definite rejection still ends the session exactly as before: an invalid or expired token, a deleted account, or a malformed token. The distinction uses the server's **existing HTTP status codes**; no message text is matched.

No server code, token storage or admin middleware changed, so **QA-03's database role check still guards every admin request**.

## 2. Original root cause

`client/src/context/AuthContext.jsx` (before):

```js
api('/auth/me')
  .then((data) => setUser(data.user))
  .catch(() => logout())          // ← every error: 401, 404, 403, 429, 5xx, network failure…
  .finally(() => setLoading(false));
```

`logout()` removed `arc_token`. `AdminLayout` then saw no user and redirected to `/login`. The audit's PROBE-14 confirmed this: a 503 on `/auth/me` gave `{"tokenRemoved":true,"landedOn":"/login"}`.

**Answers to the investigation questions:**

| # | Question | Finding (before) |
|---|---|---|
| 1 | Which errors cleared the session? | **Every** error from the start-up `/auth/me` check. That was the only automatic place the token was cleared. The other is the user's explicit logout (`LogoutPage`). |
| 2 | Was the token removed on every 401? | Only at start-up. `api/client.js` has no interceptor, so a 401 from any other request never cleared it (audit S-04, separate). |
| 3 | Did 403 trigger logout? | Only at start-up. `/auth/me` never returns 403 itself, but a proxy or edge layer could. Elsewhere, no. |
| 4 | Did network errors or 5xx clear auth? | **Yes, at start-up** (then a redirect to `/login`). Elsewhere, no. |
| 5 | Could the admin continue after a temporary failure? | After start-up, yes. **A failure during start-up ended the session.** |
| 6 | How were invalid and transient failures distinguished? | **They weren't.** |
| 7 | Duplicate logouts? | No global handler existed. However, `main.jsx` uses `<StrictMode>`, so in development the start-up check runs **twice**. Neither check was guarded against arriving late, for example after a newer sign-in. |

## 3. Files inspected

- `PARISUTRA_COMPLETE_ADMIN_QA_AUDIT.md` (QA-12, S-04)
- `client/src/context/AuthContext.jsx`, `client/src/api/client.js`, `client/src/main.jsx`
- `client/src/components/admin/AdminLayout.jsx`, `client/src/components/account/AccountLayout.jsx`
- `client/src/pages/LoginPage.jsx`, `client/src/pages/account/LogoutPage.jsx`, `client/src/pages/account/AccountSettingsPage.jsx` (`refreshUser`)
- Every `localStorage` / `arc_token` / `logout` / `err.status` use in `client/src`
- `server/src/routes/auth.js` (`/me`), `server/src/middleware/auth.js` (QA-03), `server/src/middleware/errorHandler.js`, `server/src/app.js` (database connect middleware → 503)
- Existing tests: `client/test/admin-routing.e2e.test.js`, `server/test/api/auth.test.js`, `admin-token-revocation.test.js`, `server/test/regression/auth.regression.test.js`

## 4. Files changed

| File | Change | Why |
|---|---|---|
| `client/src/utils/sessionCheck.js` | **New.** `isSessionRejected()` (true only for 400, 401 or 404), `describeSessionFailure()`, `SESSION_CHECK_TIMEOUT_MS = 15000`. Pure JavaScript. | One documented, unit-tested rule |
| `client/src/context/AuthContext.jsx` | The start-up check is now `checkSession()`: a 15-second timeout, logout only on a definite rejection and only for the **same token that was checked**, and `sessionError` for temporary failures. A check counter ignores late answers. `persist` and `logout` reset `sessionError` and `loading`. Exposes `sessionError` and `retrySession`. | The fix |
| `client/src/components/admin/AdminLayout.jsx` | Guard only: when there is no user but a `sessionError`, it shows the "Couldn't confirm your access" panel (`data-testid="session-unavailable"`) with **Try again**, instead of redirecting to `/login`. The loading, logged-out and non-admin branches are unchanged. | Visible, retryable state |
| `server/test/unit/session-check.test.js` | **New.** 5 tests | |
| `server/test/api/session-contract.test.js` | **New.** 6 tests | |
| `client/test/admin-session.e2e.test.js` | **New.** 17 browser tests | |
| This report | — | |

**Not changed:**
- **Server:** no code at all. QA-03 `adminRequired`, QA-14 throttling, the `/auth/me` handler and the login API contract are as before.
- **Client auth plumbing:** `api/client.js`, token storage (`localStorage.arc_token`), and the login, register and Google flows.
- **Other screens:** `AccountLayout`, the banner code from QA-01 and QA-02, and every other page.
- **Project:** dependencies, existing tests and `server/.env`.

## 5. Error-handling rules after the fix

**Start-up session check, `GET /api/auth/me`** (runs on every full page load when a token is stored):

| Result | Meaning | Token | What the admin sees |
|---|---|---|---|
| **200** | Valid session | kept | The admin panel (or a redirect to `/` if the role is no longer admin, as before) |
| **401** | Missing, invalid, expired or forged token | **cleared** | Redirect to `/login`, which then returns them to the admin page they wanted (unchanged) |
| **404** | The account was deleted | **cleared** | Redirect to `/login` |
| **400** | A validly signed token with a malformed user ID | **cleared** | Redirect to `/login` |
| 403 | The check was refused, e.g. by an edge or proxy layer (the API never sends this for `/auth/me`) | **kept** | "Couldn't confirm your access. The server refused to confirm your access right now. You are still signed in." + **Try again** |
| 429 | Rate limited | **kept** | "…The server is busy right now (too many requests)…" + Try again |
| 500 / 502 / 503 / other 5xx | Server or database temporarily unavailable | **kept** | "…The server is temporarily unavailable…" + Try again |
| Network failure | Offline, DNS failure, connection refused | **kept** | "…The server could not be reached. Check your connection…" + Try again |
| No answer within 15 s | Timeout | **kept** | "…The server took too long to respond…" + Try again |
| Any other status | Unexpected | **kept** | "…Your sign-in could not be checked right now…" + Try again |

- **Try again** re-runs the check once. There is **no automatic retry**.
- **While the check is unresolved, the admin has no access to admin screens.** The token is kept, but nothing is shown until the server confirms the session. Admin data is never shown on an unverified session.

**Other admin API requests** (unchanged; no global interceptor was added): a 401, 403, 429 or 5xx from a page's own request is shown by that page's error handling, and **never** clears the token or navigates. The banner, orders and products pages already show their errors. Pages without error states are QA-13.

**Explicit logout** (unchanged): `/account/logout` → **Logout** clears the token and Google session, then goes to `/login`.

## 6. How genuine expiry is told apart from a temporary failure

The rule is **HTTP status only**, from the single endpoint that decides whether a session exists:
- **400, 401 and 404 are definite.** The server received the request, examined the credentials and rejected them. Retrying the same token can't succeed. These are exactly the statuses `/auth/me` produces for bad credentials:
  - `authRequired` → 401;
  - deleted account → 404;
  - CastError from a malformed subject → 400.

  SCON-01…04 pin this contract.
- **Everything else is temporary or unknown.** Network errors and timeouts have no status at all (`TypeError` / `TimeoutError`). 403, 408, 429 and 5xx are about the server's condition, not the token. Database outages already come back as 503 through the central error handler.
- **No message text is matched**, and no backend change was needed.

**Two guards stop stale or duplicate answers from ending a newer session:**
1. **A check counter.** Each check, sign-in and sign-out increments it, and only the newest check may act. This covers StrictMode's double start-up check and repeated **Try again** clicks.
2. **Same-token check.** A rejection clears the token **only if the stored token is still the one that was checked**. For example, a slow 401 for an old token can't sign out a session the user started meanwhile in another tab (SES-11).

## 7. QA-03 compatibility evidence

The client change only affects whether a token is **kept in the browser**. Every admin request is still authorised by the server from the database, so a kept token gives a demoted or deleted admin nothing.

| Check | Result |
|---|---|
| Demoted admin | `/auth/me` returns role `customer`, so the client sends them to `/` (as before). The server refuses admin APIs with 403. **SCON-05, SES-08** |
| Deleted admin | `/auth/me` returns 404, so the client signs them out. The server refuses admin APIs with 401. **SCON-03, SCON-06, SES-06** |
| Existing QA-03 suites | `admin-token-revocation` (REV-01…14), `admin-required` unit tests (ADMREQ-01…08) and regression AUTH-13/14 all run in the full suites (§8) |
| Server code | Not modified |

## 8. Tests and results

| # | Requirement | Tests |
|---|---|---|
| 1 | Invalid or expired auth still ends the session | **SES-05** (real expired token → `/login`, token cleared), SES-07 (real malformed token, 400), SESS-01, SCON-02/04 |
| 2 | A demoted admin is denied by the server | SES-08, SCON-05, plus the existing REV-03 and AUTH-13 |
| 3 | A deleted admin is denied by the server | SES-06, SCON-03/06, plus the existing REV-04 and AUTH-14 |
| 4 | 403 doesn't clear a valid session | SES-02 (403 from the session check), **SES-09** (403 from another admin API: error shown, token kept, still in the panel) |
| 5 | 429 doesn't clear | SES-02 (429) |
| 6 | 500 doesn't clear | SES-02 (500) |
| 7 | 502/503 don't clear | SES-02 (502, 503) |
| 8 | Network failure doesn't clear | **SES-03** (fetch rejected with `TypeError` before the app loads) |
| 9 | Timeout doesn't clear | **SES-04** (the session request hangs; the timeout is shortened in the browser for the test → "took too long", token kept) |
| 10 | A later request works without logging in again | SES-02 ×5 (after **Try again**: the admin panel opens, a later page (`/admin/orders`) loads, same token) |
| 11 | Explicit logout still clears the session | **SES-12** (token cleared, `/admin` then requires sign-in) |
| 12 | Simultaneous unauthorised responses don't cause repeated logouts | **SES-10** (StrictMode's duplicate checks with 401: exactly one redirect to `/login`, no uncaught errors), **SES-11** (a late 401 for an old token doesn't clear a newer sign-in) |
| 13 | Customer login and protected routes unchanged | **SES-13** (customer signs in through the real form → `/account`; customer kept out of `/admin`), plus the existing `admin-routing` suite |
| 14 | QA-03 tests stay green | Full suites |
| — | Rules unit-tested | SESS-01…05 (every status class, network and timeout errors, odd values; messages never claim the user was signed out) |

| Suite | File | Result |
|---|---|---|
| Unit | `server/test/unit/session-check.test.js` | **5/5** |
| API | `server/test/api/session-contract.test.js` | **6/6** |
| Browser | `client/test/admin-session.e2e.test.js` | **17/17** |

Two failures during development were mistakes in the **tests**, and both were corrected before the final runs:
- SES-10 counted `/login` history entries from earlier tests on the shared browser tab.
- SES-13's selector clicked the header search form's submit button.

The application code was unchanged by those corrections.

## 9. Baseline comparison

| Suite | Baseline after QA-02 | After B3 | Change |
|---|---|---|---|
| Unit (`npm run test:unit`) | 201/201 | **206/206** | +5 new; 0 skipped |
| Stable API (`npm run test:api`) | 326/326 | **332/332** | +6 new; 0 skipped |
| Regression (`npm run test:regression`) | 62/72 (10 failing) | **62/72** (10 failing) | None: the same 10 known failures by name |
| Browser (`npm run test:e2e`) | 99/99 | **116/116** | +17 new; 0 skipped |
| Client build | passing | **passing** (1.61 s) | |

No existing test or expectation was modified.

## 10. Preservation checks

| Item | Evidence |
|---|---|
| QA-01 banner concurrency | `banner-concurrency` (API), `banner-update` (unit) and `admin-banners` (browser) in the full suites; files untouched |
| QA-02 banner image persistence | `banner-image` (API) and `admin-banner-image` (browser) in the full suites; files untouched |
| QA-03 token revocation | §7; `middleware/auth.js` untouched |
| QA-14 login throttling | `login-throttle`, `login-throttle-vercel` (API) and `login-throttle` (unit) in the full suites; files untouched |
| Pre-existing uncommitted work | §11 |

## 11. Remaining limitations

| # | Item | Notes |
|---|---|---|
| L-1 | **A 401 from a page request mid-session is still not handled globally** (audit S-04). | If a session expires *while* the admin uses the panel, that page shows the error ("Invalid or expired token" / "Your session is no longer valid…") but doesn't sign out. The next full page load signs out correctly (401/404 → login). Adding a global handler would be the "global error-handling redesign" this brief excluded. |
| L-2 | **No automatic retry.** | Deliberate, per the brief. The admin clicks **Try again**. |
| L-3 | **During an outage the storefront treats the visitor as signed out** (the header shows sign-in links), but the token is kept, and the next successful page load restores the session. | Account pages get no retry panel: customer screens weren't changed, beyond no longer losing the token, which is the same rule and a strict improvement. |
| L-4 | **A real 401 from a misconfigured proxy would sign the user out.** | It is indistinguishable from an expired token at the HTTP level. The API itself never returns 401 for temporary problems. |
| L-5 | **The 15-second timeout applies only to the session check.** | Other requests have no client timeout (unchanged). |
| L-6 | **Many admin pages still lack error states.** | That is QA-13, not started. |

## 12. Git, safety and preservation

| Check | Result |
|---|---|
| Branch / HEAD | `main` / `844b76fbc240a62e83ec9485b1bffbd86d144094` |
| Pre-existing uncommitted entries (44) | **All 44 byte-identical** (SHA-1 compared before and after). Changed in B3: `client/src/context/AuthContext.jsx` and `client/src/components/admin/AdminLayout.jsx`. New: `client/src/utils/sessionCheck.js`, three test files and this report. In the full run, the QA-01 (Banner optimistic concurrency, Banners editor), QA-02 (Banner images: API and browser), QA-03 (Admin token revocation) and QA-14 (Login throttling, including the Vercel mode) suites all passed. |
| Staged / committed / pushed / deployed | Nothing |
| Stash, reset, clean, revert, branch switch, history changes | None |
| `server/.env` | Not read and not modified |
| External or production services | **None contacted.** All tests used throwaway local `mongod` instances and a local Vite server. Transient failures were simulated inside headless Chrome, which blocks all non-local requests. |
