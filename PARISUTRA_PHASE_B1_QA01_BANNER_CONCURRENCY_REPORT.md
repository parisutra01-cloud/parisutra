# Parisutra Phase B1 — QA-01 Banner Concurrency and Stale-Editor Protection

- **Date:** 2026-11-21
- **Scope:** QA-01 only. QA-02 (banner image never saved) and the rest of Phase B have not been started.
- **Branch / HEAD:** `main` @ `844b76fbc240a62e83ec9485b1bffbd86d144094`. Unchanged; nothing staged, committed, pushed or deployed.
- **Decisions you made during this phase:**
  1. Policy for a missing version: **require it** (428), and update the one stable test that sent no version.
  2. Scope: **versioning plus the audit's root cause** (stale editor state).

## 1. Summary

A banner can no longer be overwritten by an out-of-date edit, whether the edit is out of date because another admin saved first or because the editor held another banner's data.
- `PUT /api/cms/banners/:id` now succeeds only if the banner's `__v` is still the version the client opened. The check and the increment are **one atomic MongoDB update**.
- Stale saves get **409** and change nothing.
- In the editor, the root cause found by the audit is fixed: the form is now keyed by banner id and version, so it always shows the banner being edited. A conflict is shown clearly, and the admin must reload the latest version before saving again.

## 2. Original root cause

**The audit's QA-01**, reproduced in a browser during the audit: *Add banner* → *Edit* an existing banner → *Save* overwrote the live banner with the blank new-banner form, which set it to draft and removed it from the storefront. The variant *Edit A* → *Edit B* showed A's data under B.

| Layer | Cause |
|---|---|
| Client | `CmsEditor` copies `initial` into `useState` once (`CmsEditor.jsx:4`), and `AdminBannersPage` rendered it **without a `key`**. Opening another banner changed `editing` but **not** the form, so Save sent the previous form's data to the newly selected banner's URL. |
| Server | `PUT /cms/banners/:id` was `findByIdAndUpdate(id, req.body, { new: true })`: **no version check, unconditional overwrite**. |

**What the investigation established** (verified on a throwaway local `mongod` before any change):

| Question | Finding |
|---|---|
| Is `__v` available? | Yes. Banners are created with `__v: 0`, and it is returned in every list and update response. |
| Does `__v` change on update? | **No.** After two PUTs, both responses and the database still showed `__v: 0`: `findByIdAndUpdate` never increments it. |
| Which update mechanism is used? | `findByIdAndUpdate` with the raw body. That allowed any field, including `__v`, timestamps and even update operators (`$inc`). |
| Can two concurrent updates both succeed? | **Yes.** Two admins saving the same loaded banner in parallel both got 200, and the last write won silently. |
| Does the frontend keep the loaded version? | Incidentally: `editing` is the list item, `__v` included, and the form posted it back. It was never checked. |
| Who depends on the update response? | Only the Banners page, which ignored it and reloaded the list, plus tests. |
| **A trap** | In the *Edit A → Edit B* variant, both banners were at `__v: 0`. The old save failed only by accident, because A's `_id` in the body made MongoDB reject the update with a 503. A naive version check that strips `_id` turns this into a **silent overwrite of B with A's data**, which I confirmed. A version check alone is therefore not safe; the body's `_id` must also be checked. |

Existing concurrency pattern in the project: products use `expectedStock` compare-and-set with 409 + `currentStock` (Phase 5G.3). The banner fix follows the same style.

## 3. Files inspected

- `PARISUTRA_COMPLETE_ADMIN_QA_AUDIT.md` (QA-01, QA-10, QA-13, QA-18)
- `server/src/models/Banner.js`, `server/src/routes/cms.js`, `server/src/middleware/errorHandler.js`, `server/src/routes/products.js`, `server/src/services/stockAdjustment.js` (existing compare-and-set)
- `client/src/pages/admin/cms/AdminBannersPage.jsx`, `client/src/components/admin/CmsEditor.jsx`, `client/src/api/client.js`, `client/src/components/HeroCarousel.jsx`, `client/src/pages/HomePage.jsx` (storefront rendering; unchanged)
- Every test that touches `/cms/banners`: `server/test/api/cms.test.js`, `authorization.test.js`, `error-responses.test.js`, `admin-token-revocation.test.js`, `server/test/regression/validation.regression.test.js`, `error-handling.regression.test.js`, `security.regression.test.js`

## 4. Files changed

| File | Change | Why |
|---|---|---|
| `server/src/utils/bannerUpdate.js` | **New.** `parseBannerUpdate()` (version required and validated; body `_id` must match the URL; `_id`, `__v`, `createdAt` and `updatedAt` are never written; `$`-prefixed keys refused) and `versionFilter()`. | Concurrency rules in one small, pure, unit-tested place |
| `server/src/routes/cms.js` | `PUT /banners/:id` only: id check, parse, then one atomic `findOneAndUpdate(versionFilter, { $set, $inc: { __v: 1 } })`. If nothing matched: 404 when the banner is gone, 409 otherwise. Two imports added. | Compare-and-increment |
| `client/src/pages/admin/cms/AdminBannersPage.jsx` | `CmsEditor` keyed by `id:__v` (or `new`). The PUT sends the form's own `_id` and `__v`, and the client refuses a form that doesn't belong to the banner being edited. The conflict panel (`data-testid="banner-conflict"`) has a **Reload latest version** button. Other save errors are shown (`data-testid="banner-save-error"`), and save errors are no longer uncaught. | Root cause, plus visible conflict handling |
| `server/test/api/cms.test.js` | CMS-10 now sends `__v: created.body.item.__v` on its update and also asserts the version increments. **Approved change to a stable test** (§6). | The API contract changed: updates must carry a version. The test's intent (create → list → update → delete) is unchanged. |
| `server/test/unit/banner-update.test.js` | **New.** 8 tests. | |
| `server/test/api/banner-concurrency.test.js` | **New.** 13 tests. | |
| `client/test/admin-banners.e2e.test.js` | **New.** 4 browser tests. | |
| This report | — | |

**Not changed:**
- The Banner model and schema: no new field, since the existing `__v` is reused.
- Banner create and delete, and every other CMS route (announcements, FAQs, blogs, homepage sections).
- Validation: there are still no `runValidators` (QA-10 is separate).
- Authorisation middleware.
- `CmsEditor.jsx`, storefront rendering, seed and throttling code, `server/.env`, `package.json`, deployment configuration.
- The image-saving bug (QA-02) is **still present**. It isn't part of this phase.

## 5. Concurrency strategy

1. **The version is the existing Mongoose `__v`.** New banners start at 0, and only the server increments it, on each successful update.
2. **Request:** the client sends the `__v` it loaded, together with the fields. The server validates the id, then:
   - no `__v` in the body → **428** `VERSION_REQUIRED`;
   - `__v` not a non-negative safe integer (strings, negatives, fractions, `null`…) → **400** `VERSION_INVALID`;
   - body `_id` present and not equal to the URL id → **409** `BANNER_MISMATCH` (a stale form holding another banner);
   - any `$`-prefixed key → **400** `INVALID_FIELD`, because operators like `$inc` could change `__v` directly;
   - `_id`, `__v`, `createdAt` and `updatedAt` are removed from the fields to write. A client can never set the version.
3. **Atomic compare-and-increment.** One `findOneAndUpdate`:
   - filter: `{ _id, __v: expected }`;
   - update: `{ $set: fields, $inc: { __v: 1 } }`, returning the new document.

   MongoDB applies it as a single-document atomic operation. Of any number of concurrent saves from the same version, **exactly one** matches.
4. **When nothing matched,** one read decides the response: the banner no longer exists → **404** `{ message: 'Not found' }` (unchanged); it exists → **409** `BANNER_CONFLICT`.
5. **Legacy banners without `__v`** (for example, inserted directly into the database) are treated as **version 0**. The filter for version 0 also matches a missing `__v`. The client sends 0, the first save sets the version to 1, and normal rules apply from then on. This is an explicit, tested policy (BANC-09), not a bypass.

## 6. API request and response behaviour

| Request `PUT /api/cms/banners/:id` | Response |
|---|---|
| Current version, valid fields | **200** `{ item }`. The shape is unchanged; `item.__v` is the old version + 1. |
| Stale version (someone saved in between) | **409** `{ message: "This banner was changed after you opened it, so your changes were not saved. Reload it to see the latest version, then make your changes again.", code: "BANNER_CONFLICT", currentVersion }`. **Nothing is modified**, not even `updatedAt`. |
| Body `_id` ≠ URL id | **409** `{ message, code: "BANNER_MISMATCH" }`. Nothing modified. |
| No `__v` | **428** `{ message, code: "VERSION_REQUIRED" }`. Nothing modified. |
| Invalid `__v` | **400** `{ message, code: "VERSION_INVALID" }` |
| `$` operator key in the body | **400** `{ message, code: "INVALID_FIELD" }` |
| Banner deleted / never existed | **404** `{ message: "Not found" }` (unchanged) |
| Malformed id | **400** `{ message: "Invalid id" }` (same message as before, now returned before any parsing) |
| Bad field type (e.g. `sortOrder: "abc"`) | **400** (unchanged; Mongoose cast error) |
| No token / customer / demoted admin | 401 / 403 / 403 (unchanged) |

**Compatibility, documented:** any client that sent banner updates without `__v` now gets **428**. The only such client in the repository was the stable test CMS-10, which you approved updating. The admin UI always sends the version. Create (`POST`), delete, list and the public endpoints are unchanged.

**Side effect, also documented:** a PUT whose body contained another banner's `_id` used to fail as a misleading **503** (audit QA-18). For banners it is now a clear 409 and nothing is written.

## 7. Frontend behaviour

- **The editor always shows the banner being edited.** `CmsEditor` is keyed by `<id>:<__v>` (or `new`). Opening another banner, a newer version, or switching between *Add* and *Edit* mounts a fresh form from that banner's data.
- **Save** sends the form's own `_id` and `__v`. If the form's `_id` doesn't match the banner being edited, the client refuses without sending anything, and the server would refuse it too.
- **On 409 or 428:**
  - the editor **closes**, so the stale form can't be saved again;
  - an alert appears: **"Not saved: "<title>" has changed"**, the server's explanation, and a **Reload latest version** button;
  - Reload fetches the list and reopens the editor with the latest saved version. Only then can the admin save again.

  The admin's unsaved typing is not kept. The alert says the changes were not saved.
- **Any other save error** (for example a 500) is shown above the form, which stays open. Before, save failures were uncaught promise rejections with no message. This overlaps slightly with audit QA-13, but only for banner *save*; list loading and delete are unchanged.

## 8. Test cases and results

### New and updated tests

| # | Requirement | Tests |
|---|---|---|
| 1 | A normal update with the correct version succeeds | BANC-01, BAN-E2E-01/02, CMS-10 |
| 2 | The returned version increments | BANC-01 (0 → 1 → 2, response and database), BANC-08, CMS-10, BAN-E2E-03 (→ 2) |
| 3 | A stale version gets 409 | BANC-02 (exact body), BAN-E2E-03 |
| 4 | A stale request modifies nothing | BANC-02 (the full stored document, including `updatedAt` and `__v`, compared before and after), BANC-06, BANC-07, BANC-08 |
| 5 | Two simultaneous updates from one version: exactly one wins | **BANC-03** (2 in parallel: `[200, 409]`, the stored data is the winner's), **BANC-04** (10 in parallel: 1 × 200, 9 × 409, version 1) |
| 6 | Updating a deleted banner → 404 | BANC-05 (with versions 0 and 5; not re-created) |
| 7 | Invalid banner data still fails | BANC-10 (create without required fields → 400, malformed id → 400, cast error → 400 with nothing changed). Regression CRASH-6 still passes. |
| 8 | Unauthorised users can't update | BANC-11 (no token 401, customer 403, demoted admin 403; nothing changed) |
| 9 | Create still works | BANC-12, CMS-10 |
| 10 | Delete still works | BANC-12 (200, then 404), CMS-10, BANC-05 |
| 11 | Existing banner API and browser tests stay green | Full suites (§9) |
| 12 | Frontend conflict is visible and doesn't overwrite | **BAN-E2E-03.** Another admin saves while the editor is open → Save → conflict alert shown, the editor closed, the database still holds the other admin's data → Reload → the editor shows the latest data → Save succeeds at version 2. |
| — | Audit QA-01 repro (*Add* → *Edit* → *Save*) | **BAN-E2E-01.** The form shows the existing banner; after Save, only the title changed, and subtitle, image, link, status (published) and storefront visibility are all kept. |
| — | Audit variant (*Edit A* → *Edit B*) | **BAN-E2E-02** (the form shows B; only B changes), **BANC-07** (server: A's body sent to B → 409, neither changes), BANU-05 |
| — | Clients can't set the version or use operators | BANC-08, BANU-02, BANU-06 |
| — | Missing or invalid version policy | BANC-06, BANU-03, BANU-04 |
| — | Legacy banners without `__v` | BANC-09, BANU-07 |
| — | Other save errors are visible | BAN-E2E-04 |
| — | Storefront unchanged | BANC-13, BAN-E2E-01 |

| Suite | File | Result |
|---|---|---|
| Unit | `server/test/unit/banner-update.test.js` | **8/8** |
| API | `server/test/api/banner-concurrency.test.js` | **13/13** |
| API (updated) | `server/test/api/cms.test.js` | **7/7** (CMS-10 updated) |
| Browser | `client/test/admin-banners.e2e.test.js` | **4/4** |

## 9. Before and after: full suites

| Suite | Baseline after QA-14 | After B1 | Change |
|---|---|---|---|
| Unit (`npm run test:unit`) | 193/193 | **201/201** | +8 new; 0 skipped |
| Stable API (`npm run test:api`) | 306/306 | **319/319** | +13 new; CMS-10 updated (approved); 0 skipped |
| Regression (`npm run test:regression`) | 62/72 (10 failing) | **62/72** (10 failing) | No change in which tests pass or fail: the same 10 known failures by name. One failure reason changed: see below. |
| Browser (`npm run test:e2e`) | 86/86 | **90/90** | +4 new; 0 skipped |
| Client build | passing | **passing** (1.80 s) | |

**The changed failure reason: regression CMS-03** sends a banner update with an invalid `placement` and `status` and **no version**, and expects 400.
- Before: **200**, and the bogus values were stored.
- Now: **428** `VERSION_REQUIRED`, and nothing is stored.

The test still fails, because it expects 400 and QA-10 (enum validation on update) remains open. A versioned request with bad enum values would still be stored. The test was not modified.

No test was flaky, skipped or cancelled in any suite.

## 10. Remaining limitations

| # | Item | Notes |
|---|---|---|
| L-1 | **QA-02 is not fixed.** | A banner image that is uploaded or typed is still not saved: the editor keeps its own copy of the form, and the image field updates the parent. It's a separate phase. The keyed editor doesn't make it worse: the key changes only with banner or version, not with the image. |
| L-2 | Unsaved changes are discarded on a conflict. | The admin re-applies them after reloading, as the message says. A side-by-side merge would be a feature change. |
| L-3 | Only banners are versioned. | Announcements, FAQs, blogs and homepage sections are still last-write-wins. Their admin screens are either separate items (QA-08 wires the sample screens) or not part of QA-01. |
| L-4 | Field validation on update is still missing (QA-10). | For example `status: "bogus"` with a correct version is stored. Regression CMS-03 still fails; with this change it now fails at the version check (428), because the test sends no version. |
| L-5 | `CmsEditor` still has no saving state. | A double-click on Save sends two requests. The second now gets 409 instead of saving twice, and the UI shows the conflict. A disabled-while-saving button belongs to QA-13. |
| L-6 | An API client that omits `__v` gets 428. | Intended (your decision). Any external script that updates banners must read the banner first and send its `__v`. |
| L-7 | Deleting a banner while another admin edits it. | Their save gets 404 and the generic save-error message. They see why but get no reload prompt; it's an edge case. |

## 11. Working tree, Git and safety

| Check | Result |
|---|---|
| Branch / HEAD | `main` / `844b76fbc240a62e83ec9485b1bffbd86d144094` |
| Pre-existing uncommitted entries (33) | **All 33 byte-identical** (SHA-1 compared before and after). Changed in B1: `server/src/routes/cms.js`, `client/src/pages/admin/cms/AdminBannersPage.jsx`, `server/test/api/cms.test.js` (approved). New: `server/src/utils/bannerUpdate.js`, three test files and this report. |
| Staged / committed / pushed / deployed | Nothing |
| Stash, reset, clean, revert, branch switch, history changes | None |
| `server/.env` | Not read and not modified |
| Seed protections and login throttling | Not modified |
| External or production services | **None contacted.** Investigation scripts and all tests used throwaway local `mongod` instances started by the test harness. The browser blocks all non-local requests. |
