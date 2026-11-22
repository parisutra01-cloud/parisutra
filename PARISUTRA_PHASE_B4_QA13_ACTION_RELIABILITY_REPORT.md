# Parisutra Phase B4 — QA-13 Banner and Contact Message Reliability

- **Date:** 2026-11-21
- **Scope:** QA-13 only. QA-10 and every other task have not been started.
- **Branch / HEAD:** `main` @ `844b76fbc240a62e83ec9485b1bffbd86d144094`. Unchanged; nothing staged, committed, pushed or deployed.

## 1. Summary

The Banners and Contact messages admin pages now show loading and error states for every real action. Save and delete send one request, however often they are clicked. Success is reported only after the server confirms it, and failures keep the admin's data and leave buttons usable.

**Two confirmed defects with visible effects are fixed:**
- A double-clicked **Add banner** save created **duplicate banners**: four rapid submits gave four POSTs and four banners.
- A double-clicked **Edit** save showed a **false "changed by someone else" conflict** for a save that had succeeded: four submits gave four PUTs, and the extra ones got 409.

The QA-01 conflict handling, QA-02 image handling, QA-03 revocation and QA-12 session handling are preserved and re-tested.

## 2. Original QA-13 finding, and how this brief differs from it

From `PARISUTRA_COMPLETE_ADMIN_QA_AUDIT.md`:
- **Banners list:** when `GET /cms/banners` returns 500, the page shows an empty table and two uncaught promise rejections.
- **Contact messages:** when `GET /contact` fails, the page says **"No messages yet."**
- **Silent failures:** failed banner saves and deletes are uncaught.
- **Duplicates:** there is no duplicate-submit guard on banner save.
- **Suggested fix:** loading skeleton, `role="alert"` error with Retry, Save disabled while saving, **and a confirmation modal instead of `window.confirm`**.

**One difference, reported instead of implemented** (rule 11): the audit also suggests **replacing `window.confirm` with an in-page confirmation modal**. Your brief doesn't ask for this, so it was **not implemented**. Deletes still use the browser's native confirmation, now with a pending-delete guard (§6). Whether to replace it is your decision.

## 3. Investigation findings (before any change)

| # | Question | Banners | Contact messages |
|---|---|---|---|
| 1/2 | Actions that failed with no error shown | **List load** (`load()` had no `catch`: empty table plus an uncaught rejection). **Delete** (no `catch`). **Image-category load** (`.catch(() => {})` silently left the category list empty, which blocks uploads). **"Reload latest version"** after a QA-01 conflict (no `catch`). Save errors were already shown (since B1), and upload errors by the upload field. | **List load** (no `catch`): the false empty state "No messages yet." |
| 3 | Duplicate requests possible | **Save:** nothing disabled `CmsEditor`'s button. **Confirmed in a browser**: 4 rapid submits sent **4 PUTs** on edit (false conflict) and **4 POSTs** on new, which created **4 banners**. **Delete:** nothing blocked a second DELETE while the first was pending (it got a 404, uncaught). **Reload latest:** unguarded. | List load: no retry existed. |
| 4 | Missing loading states | List, save and delete had none. | None. |
| 5 | Success shown before the server confirmed? | No: there was no success feedback at all. | — |
| 6 | Failed requests changing visible data? | No. Nothing was optimistic. | — |
| 7 | Retries creating duplicates? | Yes: rapid *Add* saves created duplicate banners. The server has no duplicate protection (ACT-05). | — |
| 8 | Real backend support | `GET`, `POST`, `PUT` (QA-01 versioned) and `DELETE /api/cms/banners[/:id]`. | **Only `GET /api/contact`** (newest 100, admin only) and the public `POST`. |

**Unsupported contact-message actions** (no backend endpoint; **not built**, as instructed): mark as read or unread, archive, delete, reply, search and pagination (QA-15). The page's only real admin action is listing, plus retrying the list after a failure.

## 4. Root causes

1. **No loading or error handling** on `api()` calls in both pages: promises without `catch`, or with an empty `catch`.
2. **No in-flight state** for save, delete or reload, so every click or submit started a new request.
3. **No success feedback** after save or delete.
4. **The contact page's empty state ignored load errors.** "No messages yet." was shown whenever the list was empty, including after a failure.

## 5. Files inspected and changed

**Inspected:**
- `PARISUTRA_COMPLETE_ADMIN_QA_AUDIT.md` (QA-13, QA-15)
- `client/src/pages/admin/cms/AdminBannersPage.jsx` (including its B1/B2 logic), `client/src/components/admin/CmsEditor.jsx` (used only by Banners)
- `client/src/pages/admin/cms/AdminContactMessagesPage.jsx`
- `server/src/routes/cms.js`, `server/src/routes/contact.js`
- The Products, Orders and Inventory pages, for the existing loading, error and duplicate-guard patterns
- The B1, B2 and B3 tests

**Changed:**

| File | Change | Why |
|---|---|---|
| `client/src/pages/admin/cms/AdminBannersPage.jsx` | List loading and error with **Try again**. Image-category load error. Save guard (one request; success notice after confirmation). Delete guard with "Deleting…"; the row is removed only after the server confirms; errors shown. Guarded "Reload latest version" with its error shown inside the conflict notice. Add, Edit and Delete disabled while a save is pending. Late list responses ignored. | QA-13 banner defects |
| `client/src/components/admin/CmsEditor.jsx` | New optional `saving` prop. While true, Save is disabled and reads "Saving…", and Cancel is disabled. It defaults to `false`, so behaviour is unchanged otherwise; the Banners page is the only user. | Visible pending state; also blocks Cancel mid-save (§6) |
| `client/src/pages/admin/cms/AdminContactMessagesPage.jsx` | Loading state, error with **Try again** (one request at a time), and "No messages yet." only after a successful load | QA-13 contact defects |
| `client/test/admin-cms-reliability.e2e.test.js` | **New.** 17 browser tests | |
| `server/test/api/cms-admin-actions.test.js` | **New.** 5 API tests | |
| This report | — | |

**Not changed:**
- Server code.
- The QA-01 save body, version handling, editor key and conflict flow. The QA-01/QA-02 save logic itself is unchanged; it is now wrapped by the in-flight guard as `saveBanner()`.
- QA-02 upload, session and cleanup logic.
- `AuthContext` and `AdminLayout` (QA-12), `middleware/auth.js` (QA-03), login throttling (QA-14).
- Other admin pages, styling patterns, `server/.env`, dependencies, existing tests.

## 6. Behaviour of each action after the fix

| Action | While pending | Success | Failure | Duplicate protection |
|---|---|---|---|---|
| **Banner list load** (on open, after save or delete, **Try again**) | "Loading banners…" (`banners-loading`); table `aria-busy` | The list is shown; any list error is cleared | `role="alert"` (`banners-error`) with the server's message and **Try again**. The previous list stays (no false empty state). No uncaught errors. | Only the latest response is applied (a stale response is ignored); Try again is disabled while loading |
| **Image categories** (needed to upload) | — | The dropdown is filled | Inline `role="alert"` (`banner-categories-error`): "Could not load image categories (…)". Previously silent. | — |
| **Banner save** (new or edit) | Save disabled, reading **"Saving…"**. Cancel, Add banner, Edit and Delete disabled. | "Banner saved." / "Banner created." (`banners-success`) **only after** the server responds; the editor closes and the list reloads | The error is shown above the form (`banner-save-error`). **Editor contents (typed fields and image) kept**; Save and Cancel re-enabled; no success message. A QA-01 409/428 still opens the conflict notice (unchanged). | A synchronous `ref` guard: repeated clicks or submits while a save is pending are ignored. **Exactly one** PUT or POST. |
| **Banner delete** | The native confirmation first (cancel sends nothing). Then that row's button reads **"Deleting…"** and all Delete buttons are disabled. The row **stays** until the server answers. | The row is removed, "Banner deleted." is shown, and the list reloads. If the deleted banner was open in the editor, the editor closes. | `banners-error` with the server's message. **The banner stays listed**; Delete re-enabled; no success message. | A synchronous `ref` guard: **exactly one** DELETE. Delete is also blocked while a save is pending. |
| **Reload latest version** (QA-01 conflict) | The button reads "Reloading…" and is disabled | The editor reopens on the latest version (QA-01/QA-02 behaviour unchanged) | The **conflict notice stays**, with "Could not reload: …". No stale editor is reopened. Retrying works. | `ref` guard |
| **Contact messages list** (on open, **Try again**) | "Loading messages…" (`messages-loading`); list `aria-busy` | The real messages; "No messages yet." **only** after a successful empty load | `role="alert"` (`messages-error`): "Could not load messages: …" with **Try again**. "No messages yet." is **not** shown. Loading clears; Try again re-enabled. | A `ref` guard: one request at a time; Try again disabled while loading |

**Why Cancel, Add and Edit are disabled during a save:** cancelling or switching banners runs QA-02's upload cleanup. If that ran while a save was still in flight, it could delete the very image the save was about to reference. Disabling them while saving closes that window. No QA-02 logic was changed.

**No optimistic updates.** The list changes only after the server has confirmed: a row is removed after a successful DELETE; saves reload the list.

## 7. Tests and results

### Browser: `client/test/admin-cms-reliability.e2e.test.js` (17)

The file was written first and run against the unchanged code: **12 of 16 failed**, which confirmed the defects. B13-06 and B13-07 showed **4 requests where 1 was expected**.

| Brief requirement | Test |
|---|---|
| **Banner 1:** success only after the server responds | **B13-04** (response held: Save disabled and reading "Saving…", no success message until it answers, then "Banner saved.") |
| **Banner 2:** failed save shows an error and keeps the editor contents | **B13-05**, plus the existing BAN-E2E-04 and IMG-E2E-05 |
| **Banner 3:** repeated saves → one in-flight request | **B13-06** (edit: 1 PUT, no false conflict, `__v` = 1), **B13-07** (new: 1 POST, exactly one banner) |
| **Banner 4:** failed delete → error, banner stays | **B13-08** |
| **Banner 5:** repeated deletes → one in-flight request | **B13-09** (3 clicks in one event-loop turn plus one after re-render: 1 DELETE) |
| **Banner 6:** deleted from the list only after confirmation | **B13-09** (the row stays, reading "Deleting…", while the response is held; then removed with "Banner deleted.") |
| — confirmation cancelled | B13-10 (no request) |
| — list loading and error | B13-01, **B13-02** (error with Try again instead of an empty list; no uncaught errors; retry recovers) |
| — image-category load error | B13-03 |
| **Banner 7:** upload failure still shows its error | Existing **IMG-E2E-03** (passes) |
| **Banner 8:** QA-01 conflict recovery | Existing **BAN-E2E-03** and IMG-E2E-06 (pass), plus **B13-11** (a failed reload is shown, the notice stays, and a retry works) |
| **Banner 9:** QA-02 unsaved-image recovery and cleanup | Existing **IMG-E2E-06** and **IMG-E2E-08** (pass) |
| **Contact 1:** successful action shown after confirmation | C13-01 (loading while held, then the real messages), C13-02 (retry succeeds) |
| **Contact 2:** failed action shows an error | **C13-02** (error instead of "No messages yet"), C13-03b |
| **Contact 3:** failure keeps the existing state | **C13-03b** (a failed retry keeps the error state; never a false empty list) |
| **Contact 4:** repeated clicks → no duplicates | **C13-03** (4 clicks in one turn while the request is held: 1 request) |
| **Contact 5:** loading clears after success and failure | C13-01, C13-02, C13-03, C13-03b |
| **Contact 6:** listing still works | C13-01, C13-04 ("No messages yet" for a really empty inbox) |
| QA-12 on these pages | C13-05 (a transient session-check failure keeps the token) |

During development, C13-03 first failed **because of the test design**: the browser helper answers mocked requests instantly and doesn't apply holds to them, so the clicks were sequential retries, not an in-flight race. The test was corrected to hold a real request and fire the clicks in one event-loop turn. The application code was unchanged by this correction.

### API: `server/test/api/cms-admin-actions.test.js` (5)

| Test | Proves |
|---|---|
| ACT-01 | `GET /contact`: admin 200 `{ messages }` (contract unchanged); anonymous 401, customer 403, **demoted admin 403, deleted admin 401 (QA-03)** |
| ACT-02 | `DELETE /cms/banners/:id`: anonymous 401, customer 403, demoted 403, deleted 401; the banner is kept |
| ACT-03 | Delete contract: 200 `{ ok: true }`, then 404 `{ message: "Not found" }` (unchanged) |
| ACT-04 | Two simultaneous deletes → `[200, 404]` (why the UI sends one) |
| ACT-05 | Two simultaneous creates → **two banners**: the server has no duplicate protection, so the client guard is what prevents it |

## 8. Baseline comparison

| Suite | Baseline after QA-12 | After B4 | Change |
|---|---|---|---|
| Unit (`npm run test:unit`) | 206/206 | **206/206** | none (no server or helper logic changed; 0 skipped) |
| Stable API (`npm run test:api`) | 332/332 | **337/337** | +5 new; 0 skipped |
| Regression (`npm run test:regression`) | 62/72 (10 failing) | **62/72** (10 failing) | None: the same 10 known failures by name |
| Browser (`npm run test:e2e`) | 116/116 | **133/133** | +17 new; 0 skipped |
| Client build | passing | **passing** (1.55 s) | |

No existing test or expectation was modified.

## 9. Preservation checks

All of these passed in the full run (suite names as reported):

| Item | Suites |
|---|---|
| QA-01 banner concurrency | `Banner optimistic concurrency (QA-01)` (API), `Banners editor (QA-01)` (browser), `banner-update` (unit) |
| QA-02 banner image persistence | `Banner images (QA-02)` (API and browser) |
| QA-03 token revocation | `Admin token revocation (QA-03)` (API), `admin-required` (unit), ACT-01/02 |
| QA-12 transient session handling | `Admin session handling (QA-12)` (browser), `session-check` (unit), C13-05 |
| QA-14 login throttling | `Login throttling (QA-14)` and `Login throttling behind Vercel` (API), `login-throttle` (unit) |

No test was flaky, skipped or cancelled.

## 10. Remaining limitations

| # | Item | Notes |
|---|---|---|
| L-1 | **Native `window.confirm` for delete** | Kept (§2). Replacing it with an in-page modal was in the audit's suggestion, not in this brief; it's your decision. |
| L-2 | **The server has no duplicate-create protection** (ACT-05). | Only the UI guard prevents double-created banners. Another client (a script, or two tabs) could still create duplicates. An idempotency key would be a server change, out of scope. |
| L-3 | **Contact messages are read-only.** | No mark-read, archive, delete or reply endpoints exist, and none were built. The list is still capped at 100 with no pagination (QA-15). |
| L-4 | **Success notices stay until the next action.** | Simple inline text, not a toast system (a global notification redesign was excluded). |
| L-5 | **Announcements, FAQs, blogs and homepage pages were not changed.** | Not part of QA-13. The Announcements page already shows errors, but has no loading or duplicate guard. |
| L-6 | **Validation on update is still QA-10.** | — |

## 11. Git, safety and preservation

| Check | Result |
|---|---|
| Branch / HEAD | `main` / `844b76fbc240a62e83ec9485b1bffbd86d144094` |
| Pre-existing uncommitted entries (51) | **50 of 51 byte-identical** (SHA-1 compared before and after). The 51st, `client/src/pages/admin/cms/AdminBannersPage.jsx`, is the file this fix belongs in (already modified in B1/B2; its QA-01/QA-02 behaviour is preserved and re-tested). Changed in B4: `CmsEditor.jsx`, `AdminContactMessagesPage.jsx`. New: two test files and this report. |
| Staged / committed / pushed / deployed | Nothing |
| Stash, reset, clean, revert, branch switch, history changes | None |
| `server/.env` | Not read and not modified |
| External services | **None contacted.** Throwaway local `mongod` instances and a local Vite server only. Failures and delays were simulated inside headless Chrome, which blocks all non-local requests. No uploads were made in this phase; the existing upload tests use the full Cloudinary mock. |
