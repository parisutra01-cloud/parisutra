# Parisutra Phase A1.1 — Catalog Seed Safety

- **Date:** 2026-11-21
- **Scope:** `npm run seed:catalog` only. QA-03 and QA-14 have not been started.
- **Branch / HEAD:** `main` @ `844b76fbc240a62e83ec9485b1bffbd86d144094`. Unchanged; nothing staged, committed, pushed or deployed.
- **Builds on:** `PARISUTRA_PHASE_A1_SEED_SAFETY_REPORT.md` (S-01). This closes its remaining risk R-2.

## 1. Summary

`server/src/seedCatalog.js` previously had no safeguards:
- it connected to whatever `MONGODB_URI` held, via the app's `connectDB()`;
- it upserted the sample catalog by slug, overwriting live products.

It now goes through the **same gate and the same target policy as the S-01 seed**:
- the opt-in must be exactly `ALLOW_DESTRUCTIVE_SEED=true` on the command line;
- the database must be a verified local development database;
- the connected server is re-checked before any write.

The S-01 validator is **reused, not copied**. The only change to it is which help text a refusal shows. The safety-critical runtime steps (connect and recheck, the shell-only opt-in read before `.env`, exit codes, redaction) were moved out of `seed.js` into one shared module, so both seed scripts run identical code.

## 2. Inspection findings

| Item | Finding |
|---|---|
| Entry points | `npm run seed:catalog -w server` → `node src/seedCatalog.js` (`server/package.json`). Direct `node server/src/seedCatalog.js`. **No root alias, and no module imports it.** |
| `.env` loading | `import 'dotenv/config'` at the top. It ran on import and loaded `.env` from the working directory (`server/.env` via npm). |
| Connection | `connectDB()`: the shared app connection, with no target check. |
| **Database writes** | `Category.findOneAndUpdate({slug}, {$set: {...category, isActive: true}}, {upsert: true})` × 6: creates or overwrites, and re-activates. `Product.findOneAndUpdate({slug}, {$set: {title, sku, category, descriptions, images, price, comparePrice, unit, stock, material, colors, styles, rating, reviewCount, isFeatured, isNewArrival, isActive: true}}, {upsert: true})` × 24: **overwrites price, stock and status of matching products**. Then two read-only `countDocuments`. **No deletes, no drops, no user writes.** |
| Admin accounts | None created or modified, so **no admin-password requirement was added** (spec C). |
| Docs | `docs/MONGODB-ATLAS.md`, as edited in S-01, still said `seed:catalog` could be used on a brand-new Atlas database. Corrected. |
| Reusing `seedSafety.js` | `verifyLocalMongoUri()` and the opt-in check could be reused unchanged. Only their refusal text was hard-wired to the main seed's help ("npm run seed", password). Connect and recheck, and the `.env`-safe CLI, lived inside `seed.js`. |

## 3. Files changed

| File | Change |
|---|---|
| `server/src/utils/seedSafety.js` | **Additions:** `CATALOG_OPT_IN_HELP`, the `DESTRUCTIVE_SEED`/`CATALOG_SEED` message kinds, `assertCommandLineOptIn()` (the existing opt-in check, extracted), and `assertCatalogSeedAllowed()`. **Existing functions:** `verifyLocalMongoUri()` gained an optional `kind` that only selects the message, and its default is the destructive seed. The 10 refusals inside it now pass `kind`. **No check, grammar, allowlist or order changed** (§4.3). |
| `server/src/utils/seedRuntime.js` | **New.** `connectToVerifiedTarget()` (moved from `seed.js`, plus a message kind), `isMainModule()` and `runSeedCli()` (moved from `seed.js`'s CLI block). |
| `server/src/seedCatalog.js` | Exports `runCatalogSeed({ env, deps })`, whose first statement is the gate. It connects through `connectToVerifiedTarget`. It no longer loads `.env` or runs on import, and the CLI goes through `runSeedCli`. **The sample data and the write logic are identical to HEAD** (both diffed; the only difference is the injected model names). |
| `server/src/seed.js` | **Only** the duplicated runtime was replaced: three imports, the removed local `connectToVerifiedTarget`/`isMainModule`/CLI block, and `await runSeedCli(import.meta.url, runDestructiveSeed)`. `runDestructiveSeed()` and all data are unchanged. This is the "shared utility genuinely requires it" case: otherwise the `.env`-safe opt-in capture and the post-connect recheck would exist twice. |
| `server/test/unit/catalog-seed-safety.test.js` | **New.** 45 tests. |
| `server/test/api/catalog-seed-safety.test.js` | **New.** 22 tests: direct CLI, npm alias, integration. |
| `README.md` | New section "Loading the sample catalog into a local database". |
| `docs/MONGODB-ATLAS.md` | The catalog bullet now says the catalog seed is local-only. |
| This report | — |

**Not changed:**
- Product management, models, routes and sample data.
- The test harness and its safeguards.
- Existing tests and expectations, including all S-01 tests.
- `package.json` scripts, dependencies and deployment configuration.
- `seedCms.js`, `seedCmsOnly.js`, `.env.example`, `server/test/README.md`.

## 4. Safety behaviour

### 4.1 Protected entry points

| Entry point | Path to the gate | Evidence |
|---|---|---|
| `npm run seed:catalog -w server` (and `npm run seed:catalog` from `server/`) | `node src/seedCatalog.js` → `runSeedCli` → `runCatalogSeed` → `assertCatalogSeedAllowed` (first statement) | CAT-CLI-14 (script string), CAT-CLI-15…17 (real npm runs) |
| `node server/src/seedCatalog.js` | Same | CAT-CLI-01…13 |
| `import { runCatalogSeed }` | The gate is the first statement. Importing runs nothing, opens no connection and loads no `.env`. | CAT-04, CAT-04c, CAT-05a |
| `npm run seed`, `node server/src/seed.js` | Unchanged gate (`assertDestructiveSeedAllowed`); now uses the same shared runtime | S-01 suites: 80/80 and 17/17 after the refactor |

### 4.2 Validation (all before connecting)
1. **Opt-in.** `ALLOW_DESTRUCTIVE_SEED` must be exactly `"true"`, and it must come from the shell. `runSeedCli` captures it *before* loading `.env` and passes only that value. Missing, `false`, `TRUE`, `True`, ` true`, `true `, `1` and `yes` are all refused. An opt-in that exists only in `.env` is refused (CAT-CLI-12). `.env` still supplies the other settings (CAT-CLI-13).
2. **Target.** This is the S-01 `verifyLocalMongoUri()` itself:
   - a single-host `mongodb://` URI;
   - on `localhost`, `127.x.x.x` or `[::1]`;
   - for a database name with a `dev`, `test`, `local` or `seed` token;
   - with options from the allowlist only.

   Refused: Atlas/SRV, remote hosts, look-alike hosts, multiple hosts, `proxyHost`, unix sockets, parser-ambiguous URIs, production-looking and system database names, and malformed or missing URIs. It fails closed.
3. **No password dependency**, because the catalog seed creates no users (CAT-03a passes without `SEED_ADMIN_PASSWORD`; CAT-05c).
4. **Output.** Refusals print the reason and the catalog-specific opt-in help, and exit with **code 2**. Neither the connection string nor credentials are printed. Runtime errors pass through `redactConnectionStrings()`.

### 4.3 The validator was not weakened
- **The diff of the existing functions** is message plumbing only. Each `throw refuse('…')` became `throw refuse('…', kind)`, and `assertDestructiveSeedAllowed` now calls the extracted `assertCommandLineOptIn` with the same two checks in the same order (opt-in → password → target).
- **CAT-02 "never the verdict":** for 20 URIs, including both S-01 parser-confusion bypass cases, `verifyLocalMongoUri(uri, CATALOG_SEED)` and `verifyLocalMongoUri(uri)` return the same result or the same refusal reason.
- **All S-01 tests are unchanged and pass** (80/80, 17/17).

### 4.4 Re-check of the connected target (spec D)

`connectToVerifiedTarget()` is now shared by both seeds. It:
- connects with the exact verified URI and `directConnection: true`, so replica-set discovery can't move it to other members;
- checks that the connected database name and host are the verified local ones;
- only then lets the caller proceed. If the check fails, it disconnects and refuses before any upsert.

CAT-04b shows the first write comes directly after this connection step.

## 5. Tests and results

### New tests

| Suite | File | Result |
|---|---|---|
| Unit | `server/test/unit/catalog-seed-safety.test.js` | **45/45** |
| CLI + npm alias + integration | `server/test/api/catalog-seed-safety.test.js` | **22/22** |

| # | Requirement | Covered by |
|---|---|---|
| 1 | Missing command-line opt-in refused | CAT-01a, CAT-04, CAT-CLI-01, CAT-CLI-15 |
| 2 | Opt-in only in `.env` refused | **CAT-CLI-12** (real process, `.env` with opt-in + local URI; 0 connections) |
| 3 | Incorrect opt-in refused | CAT-01b (8 values), CAT-04, CAT-CLI-02/03, CAT-CLI-16 |
| 4 | Atlas/SRV and remote hosts refused | CAT-02, CAT-04, CAT-CLI-08/09 |
| 5 | Malformed, ambiguous and production-looking targets refused | CAT-02, CAT-04, CAT-CLI-04…07, 10, 11, 17 |
| 6 | A safe local target with opt-in passes | CAT-03a/b, CAT-INT |
| 7 | Refusal before connection | CAT-04 (spy `connect` never called); **CAT-CLI-01…17: a real process with 0 TCP connections to a counting listener** |
| 8 | Refusal before inserts or updates | CAT-04 (spy `findOneAndUpdate` never called) |
| 9 | Direct and npm execution can't bypass the gate | CAT-CLI-01…13 (direct), CAT-CLI-14…17 (npm), CAT-05a/b (one gate, one runtime, nothing else connects or loads `.env`) |
| 10 | Catalog seeding still works on a throwaway database | CAT-INT-01…05 |
| 11 | S-01 tests still pass | 80/80 and 17/17, run separately straight after the refactor and again in the full suites |

### Full suites, after the change

| Suite | Baseline after S-01 | After A1.1 | Note |
|---|---|---|---|
| Unit (`npm run test:unit`) | 126/126 | **171/171** (126 + 45 new) | +45 new |
| Stable API (`npm run test:api`) | 252/252 | **274/274** (252 + 22 new) | +22 new |
| Regression (`npm run test:regression`) | 59/72 | **59/72**: the same 13 known failures by name | |
| Browser (`npm run test:e2e`) | 86/86 | **86/86** | No client code changed; run for completeness |
| Client build | passing | **passing** (1.95 s) | Output to a scratch directory |

No existing test or expectation was modified.

## 6. Evidence that refusals happen before connection and writes

1. **Spies (CAT-04).** In 9 refusal scenarios (no, `false` or `yes` opt-in; SRV; remote; ambiguous; malformed; production name; no URI), `runCatalogSeed()` rejects with `SeedSafetyError`, and the injected `connect`, `findOneAndUpdate` and `countDocuments` record **zero calls**. The mock models have no `deleteMany`, so any delete would have thrown.
2. **A real process at the network level (CAT-CLI).** Every refusal ran the real script against `MONGODB_URI` values aimed at a local TCP listener that counts incoming connections. All exited **2** with **0 connections**. This includes:
   - **CAT-CLI-06**, `mongodb://localhost/parisutra_test?appName=:x@127.0.0.1:<listener>`: the driver would actually connect to the listener if the gate let it through;
   - **CAT-CLI-12**, an opt-in placed only in `.env`.
3. **The npm alias (CAT-CLI-15…17).** `npm run seed:catalog` ran in `server/`, as a developer would. `MONGODB_URI` was always overridden on the command line with the counting listener, so `server/.env`'s URI could not be used. Exit 2, 0 connections.
4. **This machine's real configuration** was evaluated with the pure gate module only, in-process. That module has no imports, so no connection is possible, and only the reason line was printed:
   - As-is: refused, "ALLOW_DESTRUCTIVE_SEED is not set on the command line" (`server/.env` has no opt-in).
   - With the opt-in forced to `true`: refused, "MONGODB_URI uses mongodb+srv://".

## 7. Legitimate local catalog seeding still works (CAT-INT)

The real CLI ran with `ALLOW_DESTRUCTIVE_SEED=true` against a separate database (`parisutra_catalog_test_<pid>`) on the harness's throwaway `mongod`, from an empty working directory. Results:
- Exit 0. The output names the local database and host and never prints the URI. It reports "Catalog ready: N products upserted".
- All six sample categories are active. A pre-existing **inactive** `laces` category was re-activated and not duplicated.
- A pre-existing product with a sample slug was **overwritten** with the sample values (price 320, active, new stock), which is the existing, intended behaviour.
- An unrelated product, an order and a user were left **untouched**. The product count is exactly the sample products plus the custom one.
- A marker in the harness's own database on the same server was untouched, and no products were written there.

**Safe local command** (also in the README, with placeholder values):

```bash
ALLOW_DESTRUCTIVE_SEED=true \
MONGODB_URI="mongodb://127.0.0.1:27017/parisutra_dev" \
npm run seed:catalog -w server
```

## 8. Remaining risks

| # | Item | Notes |
|---|---|---|
| R-1 | `seedCmsOnly.js` (`npm run seed:cms`) is still unguarded. | Low risk: it inserts only when the database has no banners, and writes nothing else. The deploy docs still use it for a new Atlas database, which is why it was deliberately not gated here. If you want it gated, a decision is needed on how new Atlas databases get initial CMS content. |
| R-2 | The opt-in name `ALLOW_DESTRUCTIVE_SEED` is shared by both seeds. | As specified. One opt-in authorises whichever seed command is typed. A separate `ALLOW_CATALOG_OVERWRITE` would be stricter, if wanted. |
| R-3 | The catalog seed still overwrites matching products on an allowed local database. | That is its purpose; it is now confined to verified local dev databases. |
| R-4 | No way to create the first admin on Atlas (carried over from S-01 R-1). | The docs describe promoting a registered user by hand. |
| R-5 | The post-connect recheck has no dedicated test. | Same as S-01 R-7: it's defence in depth behind the pre-connection gate, and the code is now shared by both seeds. |
| R-6 | `server/.env` still contains the old default `SEED_ADMIN_PASSWORD` (S-01 R-4). | Not relevant to the catalog seed, which uses no password. Still recommended to remove it. |

## 9. Working-tree integrity

| Check | Result |
|---|---|
| All 17 entries present before this phase (S-01 changes, the 5G.4 work, earlier reports) | **13 byte-identical** (SHA-1 compared): `.env.example`, `client/test/admin-responsive.e2e.test.js`, `docs/DEPLOY-VERCEL.md`, `docs/DEPLOY-VERCEL-SPLIT.md`, `server/test/README.md`, the 5G.4 tests and report, the audit and A1 reports, and both S-01 test files. **4 intentionally edited** (S-01 content kept, extended as described in §3; all S-01 tests still pass): `README.md` (section added), `docs/MONGODB-ATLAS.md` (one bullet), `server/src/seed.js` (shared runtime), `server/src/utils/seedSafety.js` (additions and message kind). New in A1.1: `seedCatalog.js` (modified), `seedRuntime.js`, two test files, this report. |
| HEAD | `844b76fbc240a62e83ec9485b1bffbd86d144094`, branch `main` |
| Staged / committed / pushed / deployed | Nothing |
| Stash, reset, clean, revert, deletions | None |
| External services contacted | None. Only throwaway local `mongod` instances and local TCP listeners were used. |
