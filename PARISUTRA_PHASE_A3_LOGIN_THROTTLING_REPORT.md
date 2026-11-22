# Parisutra Phase A3 — QA-14 Login Rate Limiting

- **Date:** 2026-11-21
- **Scope:** QA-14 (earlier ADM-009, SEC-C) only. Phase B has not been started.
- **Branch / HEAD:** `main` @ `844b76fbc240a62e83ec9485b1bffbd86d144094`. Unchanged; nothing staged, committed, pushed or deployed.

## 1. Summary

`POST /api/auth/login` now limits failed attempts using **counters stored in the existing MongoDB**, so they are shared across every Vercel serverless instance.
- **Order of operations:** each attempt is reserved atomically *before* the account is looked up or the password checked.
- **Over the limit:** the response is `429` with `Retry-After` and a generic message.
- **Who is protected:** account+IP, IP and account-wide limits. Email case and whitespace variants can't bypass them, unknown and known emails behave identically, and nothing is locked permanently.
- **Storage failure:** if throttle storage fails, login is refused (`503`); it never runs unthrottled.

AUTH-15 now passes, and the regression suite goes from 61/72 to **62/72**.

## 2. Root cause and investigation

| Question | Finding (before) |
|---|---|
| Was login rate-limited? | **No.** No middleware, dependency or counter anywhere. `limiter` and `p-limit` in `node_modules` are unrelated packages pulled in by other dependencies. |
| What was the key: IP, account or both? | None existed. |
| Was email normalisation consistent? | **No.** Login looked up `email.toLowerCase()` with no trim, while the User model stores `trim` + `lowercase`. |
| Was state shared across instances? | No state existed. **Deployment is Vercel serverless** (`vercel.json` → `index.js` / `api/index.js` / `public/index.js`). In-memory counters would be per instance and lost on cold start. |
| Could proxy headers be spoofed? | `trust proxy` is not set, so `req.ip` is the TCP peer address and `X-Forwarded-For` is ignored by Express. On Vercel the peer address is Vercel's infrastructure. According to Vercel's documentation, Vercel overwrites `X-Forwarded-For` with the real client IP and doesn't forward client-supplied values. Off Vercel, the header is client-controlled. |
| Did a successful login reset counters? | Not applicable. |

**Login flow before:**
1. Validate that the fields are strings (400 otherwise).
2. `User.findOne({ email: email.toLowerCase() })`.
3. Not found → 401 "Invalid email or password". Google-only account → 401 with its own message. Wrong password → 401. Correct password → JWT.

Nothing limited how many times this could be repeated: AUTH-15 got 25 × 401.

## 3. Design

### Buckets and limits

All windows are **15 minutes**, starting at the first counted attempt.

| Bucket | Key | Limit | Stops |
|---|---|---|---|
| `acctip` | SHA-256(normalised email) + client IP | **5** | One source guessing one account's password |
| `ip` | client IP | **30** | One source spraying passwords across many accounts |
| `acct` | SHA-256(normalised email) | **20** | Distributed guessing of one account from many IPs |

### How an attempt is handled
1. **Validation first.** Missing or non-string fields still return 400 and are **not counted**.
2. **Normalisation.** `trim` + `lowercase`, exactly as the User model does. The same value is used for the account lookup and for the throttle key. Unicode look-alikes produce a different key, but they also don't match the real account, so they can't be used to guess its password.
3. **Atomic reservation, narrowest bucket first.** Each bucket is incremented with a single MongoDB update pipeline (`findOneAndUpdate` with `upsert`). An ended window restarts at 1. The first bucket that goes over its limit → **429**, and **wider buckets are not counted**. A single source blocked on `acctip` therefore can't push the account-wide counter further and lock the owner out from elsewhere.
4. Only then is the account looked up and the password checked. **The correct password can't bypass an active block**, and **unknown emails are counted exactly like real ones**, so the response never reveals whether an account exists.
5. **On success:** the account's `acctip` and `acct` counters are cleared, and this attempt's `ip` reservation is given back. The IP counter therefore counts **failures only**, and legitimate users signing in repeatedly never accumulate. Other accounts' counters, and failures from the same IP, are not cleared.
6. **The 429 response:**
   - `Retry-After: <seconds left in the window>` (1–900);
   - body `{ "message": "Too many sign-in attempts. Please wait a few minutes and try again." }`.

   It never says which limit was hit or how many attempts remain. The login page already shows this message.
7. **Storage failure:** the reservation throws → **503** "Sign-in is temporarily unavailable…". No account lookup and no password check happen. Login needs MongoDB anyway, so this adds no new outage mode.

### Races
- Each reservation is one atomic `$inc`-style pipeline update, so concurrent attempts receive distinct counts. **Only the first 5 can ever reach the password check**: in the test, 40 parallel requests gave exactly 5 × 401 and 35 × 429.
- Two concurrent *first* inserts of the same key can raise E11000 for one of them. That one is retried (up to 3 times), and its increment is applied to the winner's document. In the test, 12 parallel requests on a fresh bucket were all counted, `count = 12`.

### No permanent lockout
- **Windows are fixed.** A window ends 15 minutes after its first attempt, however many attempts follow. Hammering doesn't extend it.
- **A single source can't lock out the owner.** It can block only its own `acctip` bucket. The owner on another IP still signs in (THR-VER-01).
- **Distributed lockout is bounded.** Locking an account for everyone needs 20 failures from at least 4 distinct IPs (5 each), and lasts at most 15 minutes per window (THR-VER-02).

### Client IP and proxy trust
- **On Vercel** (`VERCEL` env var, set by the platform): the first entry of `X-Forwarded-For`, which Vercel overwrites with the real client address. If that header is missing or junk, the socket address is used.
- **Everywhere else:** the TCP peer address. **`X-Forwarded-For` is ignored** (THR-API-09: spoofed values are never used as buckets).
- **Normalisation:** IPv4-mapped IPv6 → IPv4. **IPv6 is grouped by /64**, so one network can't rotate addresses within its own prefix (THR-VER-03).
- **Express's app-wide `trust proxy` is unchanged**, so nothing else in the app changes how it sees client IPs.

### Storage

New collection `loginthrottles` (model `server/src/models/LoginThrottle.js`):

| Field | Meaning |
|---|---|
| `_id` | Bucket key: `acctip:<sha256>\|<ip>`, `ip:<ip>` or `acct:<sha256>`. Emails are stored **only as hashes**. |
| `count` | Attempts counted in the current window |
| `windowStart` | When the current window began |
| `expiresAt` | Used by a TTL index (`expireAfterSeconds: 0`) |

- **TTL cleanup:** MongoDB deletes ended documents, typically within about a minute. Correctness never depends on the TTL monitor, because the service compares `windowStart` itself.
- **Size:** at most one small document per active bucket. Each counted attempt costs up to 3 indexed point updates; a successful login costs one delete and one update.
- **Why not Redis or an in-memory limiter:** in-memory counters don't work on serverless (per instance, lost on cold start). Redis would add a new external service and dependency. MongoDB is already required by every login.

## 4. Files changed

| File | Change |
|---|---|
| `server/src/services/loginThrottle.js` | **New.** Normalisation, client IP, bucket keys, atomic reservation, success handling. |
| `server/src/models/LoginThrottle.js` | **New.** Counter documents with a TTL index. |
| `server/src/routes/auth.js` | Login only. The email is normalised with `normalizeEmail()` (trim + lowercase, previously lowercase only) for the lookup. The attempt is reserved before the lookup, with 429 + `Retry-After` when over the limit, 503 on storage failure, and `recordLoginSuccess` after a correct password. Registration, Google sign-in and `/me` are unchanged. |
| `server/test/unit/login-throttle.test.js` | **New.** 12 tests. |
| `server/test/api/login-throttle.test.js` | **New.** 15 tests. |
| `server/test/api/login-throttle-vercel.test.js` | **New.** 3 tests (API run with `VERCEL=1`). |
| This report | — |

**Not changed:** `app.js` (no global middleware, no `trust proxy`), the client, other routes, existing tests and expectations, `package.json`, dependencies, `vercel.json`. No new packages.

**Small behaviour change:** a correct login whose email has surrounding spaces or capitals (for example `" Admin@X.com "`) now succeeds, consistent with how emails are stored. Before, it got 401.

## 5. Test results

### New tests

| Suite | File | Result |
|---|---|---|
| Unit | `server/test/unit/login-throttle.test.js` | **12/12** |
| API | `server/test/api/login-throttle.test.js` | **15/15** |
| API (Vercel mode) | `server/test/api/login-throttle-vercel.test.js` | **3/3** |

| # | Requirement | Tests |
|---|---|---|
| 1 | Normal login succeeds | THR-API-01 (35 consecutive successful logins, never throttled), THR-API-05, THR-API-14 |
| 2 | Wrong credentials → 401 before the limit | THR-API-02 (exact generic body) |
| 3 | Repeated failures → 429 | **AUTH-15**, THR-API-02, THR-API-09, THR-VER-02 |
| 4 | The correct password can't bypass an active limit | THR-API-03, THR-API-09, THR-VER-01, THR-VER-02 |
| 5 | Case and whitespace variants can't bypass | THR-API-04 (5 variants share one bucket), THR-01, THR-02 |
| 6 | Different accounts handled correctly | THR-API-06, THR-API-09 (IP limit across accounts), THR-VER-01 |
| 7 | `Retry-After` | Every 429 assertion checks it (an integer from 1 to 900); THR-08 checks the exact arithmetic |
| 8 | Counter-reset policy | THR-API-08 (a success clears the account counter, and the limit applies afresh), THR-API-01 (IP reservation given back), THR-11 |
| 9 | No account disclosure | THR-API-07 (known vs unknown email: identical status, body and headers on every attempt, including the 429), THR-API-02 |
| 10 | Registration and other routes unaffected | THR-API-14 (from an IP already blocked for login: register 201, Google 503 as before, public API, existing sessions, admin API), THR-API-15 (400s not counted) |
| 11 | Storage failure fails safely | THR-09 (errors are thrown, never treated as allowed), **THR-12** (the real login router with broken storage → 503, and the account is **never looked up**) |
| 12 | Parallel requests can't exceed the limit | **THR-API-12** (40 parallel → exactly 5 × 401 + 35 × 429), THR-API-13 (concurrent first insert, all 12 counted), THR-10 (E11000 retry) |
| — | Spoofed `X-Forwarded-For` ignored off Vercel | THR-API-09, THR-04 |
| — | Trusted IP behaviour (Vercel) | THR-VER-01…03, run through an API started with `VERCEL=1`. The header stands in for the platform-set client IP; spoofing isn't trusted in normal mode. |
| — | Temporary, not permanent | THR-API-10 (window moved into the past in the database → the correct password works again), THR-API-11 (50 hammering attempts raise the account-wide counter by only 5) |

### Full suites, after the change

| Suite | Baseline after QA-03 | After A3 | Change |
|---|---|---|---|
| Unit (`npm run test:unit`) | 181/181 | **193/193** | +12 new tests |
| Stable API (`npm run test:api`) | 288/288 | **306/306** | +18 new tests |
| Regression (`npm run test:regression`) | 61/72 | **62/72** (10 failing) | **+1 passing: AUTH-15.** The remaining 10 are the same known failures (CUST-01…03, WHS-01/02, SEC-I, SEC-J, SEC-M, CMS-03, CMS-07). No new failures. |
| Browser (`npm run test:e2e`) | 86/86 | **86/86** | none |
| Client build | passing | **passing** (1.58 s) | No client code changed |

No existing test or expectation was modified.

### Proof that AUTH-15 passes for the right reason

AUTH-15 sends 25 wrong passwords for the same account from one client, and expects a 429 among the responses.
- **Before:** 25 × 401.
- **After:** attempts 1–5 get 401 (they reach the password check), and attempts 6–25 get **429** from the account+IP bucket.

The test itself is unchanged. THR-API-02 asserts the same sequence exactly.

## 6. Known limitations and deployment notes

| # | Item | Notes |
|---|---|---|
| L-1 | **The Vercel IP source relies on Vercel's documented header behaviour.** | Vercel's documentation says it overwrites `X-Forwarded-For` with the real client IP. This was not verified against a live deployment, because no external service could be contacted. Before relying on per-IP limits in production, check on a preview deployment that a request sent with a fake `X-Forwarded-For` is bucketed by its real IP. The account limits don't depend on this. |
| L-2 | **Running behind another proxy without `VERCEL` set.** | All clients would share the proxy's address. The account+IP limit would then behave like account-only, and the IP limit (30 failures in 15 minutes) would be shared by every user. That is still safe (it fails toward throttling), but it could slow legitimate users during an attack. Such a deployment needs its own trusted-proxy setting; none was added, because the actual topology is Vercel. |
| L-3 | Distributed lockout of one account is possible but bounded. | 20 failures from at least 4 IPs within a window blocks that account for everyone for up to 15 minutes. That is the trade-off for capping distributed guessing. There is no permanent lockout. |
| L-4 | Attackers with many IPv4 addresses (botnets) get 5 guesses per account per IP. | The account-wide limit (20 per 15 minutes) caps the total. |
| L-5 | Existing account-existence signals at login are unchanged. | A Google-only account still returns a distinct 401 message ("This account uses Google sign-in…"). Unknown emails return faster than wrong passwords, which run bcrypt. Both were already there, and the throttle makes neither worse. Fixing them would change login messages and timing, which is outside QA-14. |
| L-6 | No CAPTCHA, email notification or admin view of lockouts. | Out of scope. |
| L-7 | Only `POST /auth/login` is throttled. | Registration isn't (no credential guessing there). Google sign-in isn't (it verifies a Firebase ID token, not a password). There is no password-reset endpoint. |
| L-8 | Each counted attempt makes up to 3 extra MongoDB writes. | Negligible at login volumes. The TTL index keeps the collection small. |

## 7. Working-tree integrity and safety

| Check | Result |
|---|---|
| All 26 entries uncommitted before this phase (5G.4 work, the audit, the A1, A1.1 and A2 changes and reports) | **All 26 byte-identical** (SHA-1 compared before and after). The only changes are `server/src/routes/auth.js` (modified) and six new files: the service, the model, three test files and this report. |
| HEAD | `844b76fbc240a62e83ec9485b1bffbd86d144094`, branch `main` |
| Staged / committed / pushed / deployed | Nothing |
| Stash, reset, clean, revert, deletions | None |
| Production services | **None contacted.** All tests used throwaway local `mongod` instances started by the harness, and API processes with a synthetic environment (`server/.env` never read). The unit test that uses an in-process router stubs the model methods and makes no database connection. |
