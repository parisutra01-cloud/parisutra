# Parisutra Phase A.1 — Seed Script Safety (S-01)

- **Date:** 2026-11-21
- **Scope:** audit item **S-01** only. QA-03 and QA-14 have not been started.
- **Branch / HEAD:** `main` @ `844b76fbc240a62e83ec9485b1bffbd86d144094`. Unchanged; nothing staged, committed, pushed or deployed.

## 1. Summary

`npm run seed` used to:
- delete every order, product and category in whatever database `MONGODB_URI` pointed to;
- create an admin with the password `Admin@12345` when `SEED_ADMIN_PASSWORD` was missing.

**This risk was live on this machine:**
- `server/.env` points at an Atlas `mongodb+srv://` cluster.
- It also still contains the old default `SEED_ADMIN_PASSWORD`.
- So a plain `npm run seed` would have wiped that cluster.

**Now the seed runs only when all of these hold:**
- an explicit command-line opt-in;
- a real admin password;
- a verified local development database.

**All checks are in one module** and run before any connection is opened. The npm alias, direct `node server/src/seed.js` and importing the function all go through the same gate. Both the code fallback and the default in `.env.example` are gone.

## 2. Inspection findings (before changes)

| Item | Finding |
|---|---|
| Entry points | Root `npm run seed` → `npm run seed -w server` → `node src/seed.js`. Can also be run directly with `node server/src/seed.js`. Nothing in the app or the tests imports `seed.js`. |
| `.env` loading | `import 'dotenv/config'` at the top of `seed.js`. It read `.env` from the working directory (`server/.env` via npm) and didn't override variables already set in the shell. |
| Connection | `connectDB()` (shared with the app) connected to `process.env.MONGODB_URI` with no target check. |
| **Destructive operations** | `seed.js`: `Order.deleteMany({})`, `Product.deleteMany({})`, `Category.deleteMany({})`, all run in parallel, straight after connecting. **These are the only `deleteMany`/`drop` calls in any seed script.** |
| Other writes in `seed.js` | Admin upsert: a new user is created, or an *existing* user with `SEED_ADMIN_EMAIL` is made an admin (password unchanged). Then categories, products, and `seedCms()`. |
| Password | `process.env.SEED_ADMIN_PASSWORD \|\| 'Admin@12345'`. The tracked `.env.example` also shipped `SEED_ADMIN_PASSWORD=Admin@12345`, and the README says to copy it. The password is hashed by the `User` pre-save hook (bcrypt, cost 12). |
| `seedCms.js` | Called by `seed.js` (after the gate) and by `seedCmsOnly.js`. Inserts only, and only when the database has no banners. Not destructive. |
| `seedCatalog.js` (`npm run seed:catalog`) | A separate script. It doesn't delete anything, but it **overwrites** price, stock, `isActive` and other fields of any product with a matching slug, and reactivates categories. Not part of S-01; see §8. |
| Docs | `docs/DEPLOY-VERCEL.md`, `docs/DEPLOY-VERCEL-SPLIT.md` and `docs/MONGODB-ATLAS.md` told people to **run `npm run seed` against Atlas**. |
| Existing tests | None for any seed script. |

## 3. Files changed

| File | Change |
|---|---|
| `server/src/utils/seedSafety.js` | **New.** The single safety gate. Pure functions, no imports, no database access. |
| `server/src/seed.js` | Exports `runDestructiveSeed()`, whose first statement is the gate. It uses its own connection to the verified target only. It no longer loads `.env` or runs on import. A CLI block runs only when the file is executed. **The sample data is byte-for-byte unchanged** (diffed against HEAD). |
| `.env.example` | `SEED_ADMIN_PASSWORD=` is now empty, with comments explaining the local-only seed and the command-line opt-in. |
| `README.md` | New "Seeding a local database" section. The Setup block no longer runs the seed by default. |
| `docs/MONGODB-ATLAS.md`, `docs/DEPLOY-VERCEL.md`, `docs/DEPLOY-VERCEL-SPLIT.md` | The "seed Atlas" steps are replaced with what is safe on Atlas: `seed:cms`, adding products in the admin, and promoting the first admin by hand. |
| `server/test/unit/seed-safety.test.js` | **New.** 80 tests. |
| `server/test/api/seed-safety.test.js` | **New.** 17 tests: a real CLI process, plus an integration run on a throwaway `mongod`. |
| `PARISUTRA_PHASE_A1_SEED_SAFETY_REPORT.md` | This report. |

**Not changed:**
- Application code, `connectDB()` and other models/routes.
- The test harness and its safeguards (`assertSafeTestMongoUri` is untouched).
- `package.json` scripts, dependencies, `vercel.json` and deployment configuration.
- `seedCms.js`, `seedCmsOnly.js`, `seedCatalog.js`.
- `server/test/README.md`: it already had uncommitted 5G.4 edits, so it was left as it was. The new suites are picked up by the existing `test:unit` and `test:api` globs.

## 4. Safeguards implemented

### A. Explicit destructive authorisation
- **The value must be exact.** `ALLOW_DESTRUCTIVE_SEED` must be exactly `"true"`. Missing, `false`, empty, `TRUE`, `True`, `" true"`, `1`, `yes` and `on` are all refused.
- **It must come from the invoking shell.** The CLI reads the value *before* loading `.env`, and passes only that value to the gate. A line `ALLOW_DESTRUCTIVE_SEED=true` in `server/.env` therefore can't authorise a run (SEED-CLI-11). Everything else still loads from `.env` as before (SEED-CLI-12).
- **Every refusal explains itself.** It prints the reason and a copy-paste opt-in example with placeholder values. It then exits with **code 2**, distinct from 1 for a runtime failure.

### B. Remote database protection (fail closed)

**Accepted** only when the URI is:
- a plain `mongodb://` URI with **exactly one host**;
- on a host that is exactly `localhost`, a strict dotted-quad in `127.0.0.0/8`, or `[::1]`;
- for an **explicit database name** that contains `dev`, `development`, `test`, `testing`, `local` or `seed` as a whole word (split on `_`/`-`);
- with options limited to a short allowlist of options that can't change which server is reached.

**Refused (tested):**
- **Atlas:** `mongodb+srv://` (any case), and Atlas hostnames without SRV.
- **Remote hosts:** remote hostnames and IPs, `0.0.0.0`.
- **Look-alike hosts:** `localhost.evil.com`, `127.0.0.1.nip.io`, a trailing dot, `127.1`, octal or hex loopback, IPv4-mapped IPv6.
- **Other host forms:** userinfo tricks (`localhost@remote`), multiple hosts (even all local), unix sockets.
- **Options:** `proxyHost`, which would make "localhost" resolve on a remote proxy, and `loadBalanced`.
- **Database name:** a bad port; a missing or empty name; production-looking names (`parisutra`, `parisutra_prod`); substring-only matches (`devopsdata`); the system databases `admin`, `local` and `config`.
- **Malformed input:** other schemes, whitespace, `#`, garbage, a missing URI.

**Not a substring check.** The whole URI must match one anchored grammar. `@`, `:` and `/` are allowed only where the MongoDB driver's own parser reads them the same way.

During self-review I found and closed a real bypass in my first draft: `mongodb://localhost/parisutra_test?appName=:x@remote`. My first parser saw host `localhost`, but the driver reads it as user `localhost/parisutra_test?appName=` on host **`remote`**. This case and the similar path variant are now regression tests.

**Defence in depth after connecting:**
- The seed connects with `directConnection: true`, so replica-set discovery can't move it to other, possibly remote, members.
- It uses the exact URI it validated, so the value checked is the value used.
- Before deleting anything, it checks again that the connected database name and host are the verified local ones.

### C. Administrator password
- The `Admin@12345` fallback is removed from the code, and the `.env.example` default is removed.
- `SEED_ADMIN_PASSWORD` is required. Missing, empty or whitespace-only values are refused.
- It must be at least 8 characters, the same minimum as `/api/auth/register`.
- The old published default is refused in any letter case. Without this, existing `.env` files copied from the old template, including this machine's `server/.env`, would keep using it.
- The password and the connection string are never printed. Refusal reasons are built without them, and runtime errors pass through `redactConnectionStrings()`.
- Hashing is unchanged: the `User` pre-save hook (bcrypt, cost 12). Verified in the database by SEED-INT-04.

### D. Execution order and centralisation
- `runDestructiveSeed()` calls `assertDestructiveSeedAllowed()` as its **first statement**, before the connection, any deletion and any write. This holds for every caller.
- `seed.js` has no side effects on import: no `.env` loading, no connection, no run (SEED-05d).
- Order of checks: opt-in → password → target. All of them come before `mongoose.connect()`.

## 5. Test results

### New tests

| Suite | File | Result |
|---|---|---|
| Unit | `server/test/unit/seed-safety.test.js` | **80/80** |
| CLI + integration | `server/test/api/seed-safety.test.js` | **17/17** |

**What the new tests cover**

| # | Requirement | Covered by |
|---|---|---|
| 1 | Missing `ALLOW_DESTRUCTIVE_SEED` refused | SEED-01a, SEED-05, SEED-CLI-01 |
| 2 | `ALLOW_DESTRUCTIVE_SEED=false` (and 8 other non-`true` values) refused | SEED-01b, SEED-05, SEED-CLI-02 |
| 3 | Missing `SEED_ADMIN_PASSWORD` refused | SEED-02a, SEED-05, SEED-CLI-03 |
| 4 | Empty or blank `SEED_ADMIN_PASSWORD` refused | SEED-02b, SEED-05, SEED-CLI-04 |
| 5 | `mongodb+srv://` refused | SEED-03, SEED-05, SEED-CLI-07 |
| 6 | Atlas and remote hosts refused | SEED-03 (part of 37 refused URIs), SEED-05, SEED-CLI-08 |
| 7 | Unknown or malformed targets refused | SEED-03 (part of 37 refused URIs, plus missing and non-string URIs), SEED-05, SEED-CLI-09/10 |
| 8 | A safe local configuration passes | SEED-04 (6 URIs), SEED-04a |
| 9 | Refusal before connection | SEED-05 (spies: `connect` never called); **SEED-CLI-01…11, a real process with 0 TCP connections** to a counting listener |
| 10 | Refusal before deletion or writes | SEED-05 (spies: no `deleteMany`, `create`, `findOne` or `seedCms` call) |
| 11 | No default admin password anywhere | SEED-02d, SEED-06a/b, SEED-INT-04 (`Admin@12345` does not match the stored hash) |
| 12 | Legitimate seed still works | SEED-INT-01…05 (real CLI against a throwaway `mongod`) |

### Existing suites

Run after the change, compared with the baseline:

| Suite | Before (baseline) | After | Note |
|---|---|---|---|
| Unit (`npm run test:unit`) | 46/46 | **126/126** (46 existing + 80 new) | +80 new seed tests |
| Stable API (`npm run test:api`) | 235/235 | **252/252** (235 existing + 17 new) | +17 new seed tests |
| Regression (`npm run test:regression`) | 59/72 | **59/72**: the same 13 known failures by name, unchanged | |
| Browser (`npm run test:e2e`) | 86/86 | **86/86** | Run for completeness; no client or app code changed |
| Client build | passing | **passing** (built in 1.98 s) | Output to a scratch directory; `client/dist` untouched |

No existing test or expectation was changed.

## 6. Proof that refusal happens before connection and deletion

1. **In-process, with spies (SEED-05).** For 8 refusal scenarios, `runDestructiveSeed()` rejects with `SeedSafetyError`. The injected `connect`, `deleteMany`, `create`, `findOne` and `seedCms` record **zero calls**. In the allowed scenario, `connect` is the first call, before all three deletions (SEED-05b).
2. **A real process at the network level (SEED-CLI-01…11).**
   - `node server/src/seed.js` is run with `MONGODB_URI` pointing at a local TCP listener that counts incoming connections.
   - This includes cases where the host *is* local but another check fails: no opt-in, `false`, no or empty password, a non-dev database name, `proxyHost`, and an opt-in that only exists in `.env`.
   - Every run exits **2** with an explanation, and the listener records **0 connections**.
3. **The npm alias** was checked the same way. `npm run seed` from the repo root, with `MONGODB_URI` overridden on the command line to the counting listener (so the Atlas URI in `server/.env` could not be used), gave:
   - no opt-in: exit 2, 0 connections, "ALLOW_DESTRUCTIVE_SEED is not set on the command line";
   - `ALLOW_DESTRUCTIVE_SEED=yes`: exit 2, 0 connections, "must be exactly "true"".
4. **This machine's real configuration.** I didn't run the CLI against `server/.env`, because a bug in the gate would then have reached Atlas. Instead, the pure gate module was evaluated in-process on the parsed `server/.env` with the opt-in forced to `true`. That module has no imports, so it can't open a connection. Only the reason line was printed:
   - As-is: refused, because `SEED_ADMIN_PASSWORD` is the old published default.
   - With a dummy strong password substituted: refused, because `MONGODB_URI` uses `mongodb+srv://`.
   - Both layers refuse independently.

## 7. Normal local seeding still works

SEED-INT ran the real CLI against a separate database (`parisutra_seed_test_<pid>`) on the harness's throwaway `mongod`, with the opt-in, a supplied password and `SEED_ADMIN_EMAIL`. The run used an empty working directory, so no `.env` file was read. Results:
- Exit 0. The output named the local database and host, and never printed the password or URI.
- Existing orders, products and categories were deleted, which is the intended destructive behaviour. An existing customer was kept.
- All 6 sample categories were inserted, and every sample product is active in a seeded category. CMS banners were inserted.
- The admin was created with role `admin`, and the password is stored as a bcrypt cost-12 hash that matches the supplied password.
- **A product in the harness's own database on the same server was left untouched,** so the seed affects only the verified target.

**Workflow changes for developers**, all intended and documented in the README:
- **Opt-in.** Prefix the command with `ALLOW_DESTRUCTIVE_SEED=true`.
- **Password.** Set `SEED_ADMIN_PASSWORD` to a password you choose (8+ characters, not the old default).
- **Local URI.** Use a local URI whose database name says it is a dev database (for example `mongodb://127.0.0.1:27017/parisutra_dev`). A local database called just `parisutra` is now refused, so rename it or pass a `_dev` name.
- **Shell overrides `.env`.** Values given on the command line override `server/.env`. A developer whose `server/.env` points at Atlas can seed locally by passing `MONGODB_URI` on the command line.

## 8. Remaining risks and decisions for you

| # | Item | Notes |
|---|---|---|
| R-1 | **There is no longer a documented way to create the first admin on Atlas.** | The previous docs did it with the destructive seed. The docs now say: register on the storefront, then set `role: "admin"` in Atlas Data Explorer. A small, non-destructive, guarded `create-admin` script would be cleaner. I didn't build it, because it's outside S-01. |
| R-2 | **`seedCatalog.js` (`npm run seed:catalog`) has no guard.** | It deletes nothing, but on a live database it would overwrite the price, stock and active status of any product whose slug matches the sample catalog, and reactivate the six categories. The docs now warn that it is for a new, empty database only. I recommend a follow-up to put it behind the same gate, or behind a separate "allow overwrite" opt-in. |
| R-3 | `seedCmsOnly.js` (`npm run seed:cms`) has no guard. | Low risk: it inserts only when no banners exist. On a live site with all banners deleted, it would publish demo CMS content. |
| R-4 | **This machine's `server/.env` still contains the old default `SEED_ADMIN_PASSWORD`.** | Not changed, since it's outside the repo's tracked files and holds your secrets. Consider removing it. If that password was ever used for a real admin account, rotate it. |
| R-5 | An existing user whose email equals `SEED_ADMIN_EMAIL` is promoted to admin. | This was the existing behaviour, and it is now limited to local dev databases. Documented. |
| R-6 | `localhost` relies on the machine's hosts file. | Acceptable for a developer's own machine. Use `127.0.0.1` to avoid it. |
| R-7 | The after-connection identity check is not exercised by a test. | It is defence in depth behind the pre-connection gate. Triggering it would need a server that reports a different name or host. |
| R-8 | Someone can still write their own `deleteMany` script. | Out of scope. The gate protects the provided seed implementation and every way of invoking it. |

## 9. Working-tree integrity

| Check | Result |
|---|---|
| Pre-existing uncommitted work: `client/test/admin-responsive.e2e.test.js`, `server/test/README.md`, `PARISUTRA_COMPLETE_ADMIN_QA_AUDIT.md`, `PARISUTRA_INVENTORY_5G4_REPORT.md`, `client/test/admin-inventory.e2e.test.js`, `server/test/api/inventory-admin.test.js`, `server/test/unit/inventory-status.test.js` | **Byte-identical** (SHA-1 compared before and after; the diff of the two modified files is identical) |
| HEAD | `844b76fbc240a62e83ec9485b1bffbd86d144094`, branch `main` |
| Staged / committed / pushed / deployed | Nothing |
| Stash, reset, clean, revert, deletions | None |
| External services contacted | None. Only throwaway local `mongod` instances and local TCP listeners were used. |
