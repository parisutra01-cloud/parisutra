# Parisutra Phase B2 — QA-02 Banner Image Persistence

- **Date:** 2026-11-21
- **Scope:** QA-02 only. QA-10, QA-12, QA-13 and the rest of Phase B have not been started.
- **Branch / HEAD:** `main` @ `844b76fbc240a62e83ec9485b1bffbd86d144094`. Unchanged; nothing staged, committed, pushed or deployed.

## 1. Summary

Banner images now persist end to end: **upload → editor → save payload → MongoDB → admin list after reload → storefront data**.

The defect was entirely in the client. The server and the storefront were already correct, so **no server code changed**.
- **Root fix:** the banner page now sends the image it actually shows.
- **Small safety additions:**
  - an upload that finishes after switching banners is ignored;
  - uploads that are replaced or abandoned are discarded through the project's existing safe delete;
  - after a QA-01 conflict, the unsaved image is offered back, never re-applied silently.

QA-01's atomic version check is unchanged and is exercised by the new tests.

## 2. Root cause (verified before changing anything)

The new browser test file was written first and run against the **unchanged** code. 6 of its 8 tests failed at exactly one point, the save payload:

```
IMG-E2E-01 (edit, upload):  expected imageUrl …/banner-e2e-1.png   actual '/images/product-2.jpg'   (the old image)
IMG-E2E-02 (new, upload):   expected imageUrl …/banner-e2e-2.png   actual '/images/product-1.jpg'   (the new-banner placeholder)
```

Answers to the brief's diagnostic questions:

| Question | Finding |
|---|---|
| Is the upload never started? | No. Sign → direct upload (mocked) → `POST /uploads/assets` → registered asset. It works. |
| Does the URL reach the form state? | **Partly.** `CloudinaryUploadField` calls `onChange(secureUrl)`, which updates the **parent's** `editing.imageUrl`, so the preview and the URL box show the new image. But `CmsEditor` keeps **its own copy** of the form, made once with `useState(initial)`, and its `imageUrl` field is hidden (`FIELDS.filter(f => f.name !== 'imageUrl')`). Nothing ever updates that copy. |
| Is the URL left out of the update payload? | **Yes; this is the defect.** `save(form)` sent `CmsEditor`'s copy, so the payload carried the old URL (or the placeholder for a new banner) while the admin saw the new image. |
| Does server validation discard the field? | No. `imageUrl` is not server-managed in `bannerUpdate.js` and is `$set` normally. POST stores it too. |
| Does the database save it, but the frontend fail to show it? | No. The admin list and the storefront both render `imageUrl`. |
| Is the field named differently anywhere? | No. It is `imageUrl` in the model, routes, admin page, `HeroCarousel` and `HomePage`. |

QA-01's key (`<id>:<__v>`) doesn't remount the editor when the image changes, so the bug survived Phase B1.

**A related race was found while reading the code.** The upload callback was a closure over the banner open when the upload *started* (`setEditing({ ...editing, imageUrl })`). If the admin switched banners during an upload, its completion set the editor back to the earlier banner, with the new image in it.

## 3. Files inspected

- `PARISUTRA_COMPLETE_ADMIN_QA_AUDIT.md` (QA-02, plus QA-01 for context)
- `client/src/pages/admin/cms/AdminBannersPage.jsx`, `client/src/components/admin/CmsEditor.jsx`, `client/src/components/CloudinaryUploadField.jsx`, `client/src/utils/cloudinaryUpload.js`
- `client/src/pages/admin/AdminProductFormPage.jsx` and `client/src/pages/admin/products/AdminCategoriesPage.jsx` (working image flows and the existing session-upload discard pattern)
- `server/src/models/Banner.js`, `server/src/routes/cms.js`, `server/src/utils/bannerUpdate.js` (QA-01), `server/src/routes/uploads.js` (sign, register, delete with `imageUsage` guard), `server/src/utils/mediaOrganization.js`
- `client/src/components/HeroCarousel.jsx`, `client/src/pages/HomePage.jsx` (storefront rendering)
- `server/test/helpers/cloudinaryMock.js`, `client/test/admin-products.e2e.test.js`, `server/test/api/product-images.test.js` (mocking patterns), and the QA-01 tests

## 4. Files changed

| File | Change | Why |
|---|---|---|
| `client/src/pages/admin/cms/AdminBannersPage.jsx` | (1) PUT and POST payloads take `imageUrl` from `editing` (the single source of truth for the image), alongside the form's `_id`/`__v` from QA-01. (2) Upload results apply only to the editor session they started in. (3) Session uploads are tracked, and on save the replaced ones are discarded through the existing `discardUploadedAsset`; on cancel or switching banners, all unsaved ones are discarded. (4) On a QA-01 conflict, an unsaved new image is mentioned in the alert and, after **Reload latest version**, offered with **Use my unsaved image**. (5) The upload field is keyed per editor, so its success and error messages don't carry over to another banner. | The fix itself, plus the safety requirements of the brief |
| `client/test/admin-banner-image.e2e.test.js` | **New.** 9 browser tests (Cloudinary fully mocked) | |
| `server/test/api/banner-image.test.js` | **New.** 7 API tests (Cloudinary mock) | |
| This report | — | |

**Not changed:**
- Server code: `cms.js`, `bannerUpdate.js`, `uploads.js`, the models.
- `CmsEditor.jsx`, `CloudinaryUploadField.jsx`, `cloudinaryUpload.js`.
- Storefront components.
- Product, category and media upload behaviour.
- Seed and throttling code, existing tests, `package.json`, `server/.env`.

**The QA-01 flow was touched in one place only:** the conflict branch in `save()` now also records the unsaved image, and `reloadLatest()` offers it back. This was strictly necessary because of requirement 10: a failed save must not silently discard the image URL, and a 409 *is* a failed save. The version payload, the editor key, the mismatch guard and the server-side atomic check are unchanged.

## 5. The complete upload-to-persistence flow (after the fix)

1. **Open.** The admin opens a banner (or *Add banner*). The editor session gets a new id, the loaded image is remembered, and unsaved uploads from any previous editor are discarded.
2. **Upload.** The admin picks an image category (existing requirement), then a file:
   1. the client checks type and size (`CloudinaryUploadField`, unchanged);
   2. `POST /api/uploads/sign` (admin only) returns a signature for the category folder;
   3. the browser uploads directly to Cloudinary (**mocked inside Chrome in tests**);
   4. `POST /api/uploads/assets` (admin only) makes the server verify the stored file (format, size, folder, tag, cloud) through the Cloudinary API (**a local mock in tests**) and register a `MediaAsset`;
   5. `onChange(secureUrl)` puts the URL into `editing.imageUrl`, **only if the same editor session is still open**, and `onUploaded(asset)` records the asset as a session upload;
   6. the preview and the URL box show the new image, with "Image uploaded to this category."

   The admin can also type an image URL, which is the existing alternative and also reaches `editing.imageUrl`.
3. **Save.** `PUT /api/cms/banners/:id` with `{ ...form, imageUrl: editing.imageUrl, _id, __v }` (QA-01 atomic check), or `POST` for a new banner.
4. **Server.** It `$set`s `imageUrl` together with `$inc: { __v: 1 }` in one conditional update (QA-01) and returns `{ item }`.
5. **Cleanup.** Session uploads other than the saved image are discarded with `DELETE /api/uploads/assets/:id`. The server refuses to delete any image still used by a product, banner, category, blog post or homepage section (409), so cleanup can never break a live image.
6. **Reload.** `GET /api/cms/banners` lists the banner with its new `imageUrl`, and reopening it shows the image.
7. **Storefront.** `GET /api/cms/public/homepage` returns the banner (if published) with that `imageUrl`, and `HeroCarousel` / `HomePage` render it (unchanged).

## 6. Upload and save failure behaviour

| Situation | Behaviour | Test |
|---|---|---|
| Upload fails (Cloudinary error, file refused, network) | The error appears under the field (for example "Invalid image file"). **No** success message. `editing.imageUrl` is unchanged, so saving keeps the existing image. | IMG-E2E-03 |
| No image category selected | The file picker is disabled, with "Select a category before uploading." (unchanged) | — |
| Save fails (500, network, …) | The error appears above the form, which **stays open with the new image in it**. Nothing is reported as saved. A retry saves the image. | IMG-E2E-05 |
| Save refused by QA-01 (409/428) | The editor closes, and the alert says the changes **and the new image** were not saved. The newer banner is untouched. After **Reload latest version**, the latest image is shown, and **Use my unsaved image** offers the earlier upload. It is never re-applied automatically. | IMG-E2E-06, BIMG-02 |
| An upload finishes after switching banners | Ignored: the other banner's image is untouched. The orphaned upload is discarded later. | IMG-E2E-09 |

## 7. Persistence evidence

- **MongoDB:** after the upload and Save, `Banner.imageUrl` equals the uploaded `secure_url`, and `__v` is 1 (IMG-E2E-01, BIMG-01).
- **Payload:** the recorded browser PUT body contains `imageUrl` (the uploaded URL), `_id` (the banner) and `__v: 0` (IMG-E2E-01). The new-banner POST carries the upload rather than the placeholder (IMG-E2E-02).
- **Admin reload:** after a full page reload, the list row's preview `<img src>` is the uploaded URL, and reopening the banner shows it in the image field (IMG-E2E-01, BIMG-01).
- **Storefront:** the public homepage data's `heroBanners[].imageUrl` is the uploaded URL (IMG-E2E-01, BIMG-01).
- **A typed URL** persists the same way (IMG-E2E-04).
- **Unchanged images stay:** an update that doesn't touch the image keeps it (BIMG-03, and BAN-E2E-01 from QA-01). A legacy banner with **no** image can be edited, and no image is invented (IMG-E2E-07, BIMG-05).

## 8. QA-01 compatibility evidence

- **Version kept:** the image save carries the loaded `__v`, and the version increments: 0 → 1 (IMG-E2E-01, BIMG-01), 1 → 2 after a conflict and reload (IMG-E2E-06).
- **Stale image updates refused:** they get **409 `BANNER_CONFLICT`**, and the newer image and subtitle are kept (BIMG-02, IMG-E2E-06).
- **All four QA-01 browser tests pass unchanged** (BAN-E2E-01…04), as do all QA-01 API tests (BANC-01…13) and unit tests (BANU-01…08).

## 9. Tests and results

| # | Requirement | Tests |
|---|---|---|
| 1 | Successful mocked upload | IMG-E2E-01, 02, 05, 06, 08, 09 |
| 2 | An upload failure shows an error | IMG-E2E-03 |
| 3 | An upload updates the editor's image | IMG-E2E-01 (URL box and preview), and every upload in the file (`uploadImage()` waits for the URL in the editor) |
| 4 | Save persists the image in MongoDB | IMG-E2E-01, 02, 04, 05, 06, BIMG-01, BIMG-04 |
| 5 | Reloading returns the saved image | IMG-E2E-01 (page reload, list and reopened editor), BIMG-01 |
| 6 | Storefront data includes the image | IMG-E2E-01, BIMG-01 |
| 7 | A banner without an image still works | IMG-E2E-07, BIMG-05 |
| 8 | A failed save is not reported as success | IMG-E2E-05 (and the conflict case in IMG-E2E-06) |
| 9 | The image is not left out of the payload | IMG-E2E-01, 02, 06 (recorded request bodies) |
| 10 | QA-01 version check with image updates | IMG-E2E-01, 06, BIMG-01, BIMG-02 |
| 11 | A stale image update gets 409 and doesn't overwrite | **IMG-E2E-06, BIMG-02** |
| 12 | Unauthorised upload and update rejected | BIMG-06 (sign, register, delete and banner PUT: anonymous 401, customer 403; nothing changed) |
| 13 | Existing banner API and browser tests stay green | Full suites (§10) |
| — | Orphan uploads | IMG-E2E-08 (replaced upload discarded, removed from the media library and destroyed in the mock Cloudinary; cancelled upload discarded; saved image kept), BIMG-07 (an image in use can't be deleted) |
| — | Late-upload race | IMG-E2E-09 |

| Suite | File | Result |
|---|---|---|
| Browser | `client/test/admin-banner-image.e2e.test.js` | **9/9** (6/8 failed before the fix; IMG-E2E-09 was added after) |
| API | `server/test/api/banner-image.test.js` | **7/7** |
| QA-01 browser | `client/test/admin-banners.e2e.test.js` | **4/4** (unchanged) |

## 10. Baseline comparison

| Suite | Baseline after QA-01 | After B2 | Change |
|---|---|---|---|
| Unit (`npm run test:unit`) | 201/201 | **201/201** | none (no server logic changed; 0 skipped) |
| Stable API (`npm run test:api`) | 319/319 | **326/326** | +7 new; 0 skipped |
| Regression (`npm run test:regression`) | 62/72 (10 failing) | **62/72** (10 failing) | None: the same 10 known failures by name, with the same reasons |
| Browser (`npm run test:e2e`) | 90/90 | **99/99** | +9 new; 0 skipped |
| Client build | passing | **passing** (1.86 s) | |

No existing test or expectation was modified.

## 11. Remaining limitations and orphan uploads

| # | Item | Notes |
|---|---|---|
| L-1 | **Orphans aren't cleaned up if the tab is closed.** | Uploads are discarded on save (if replaced), cancel, switching banners, or opening *Add banner*. If the admin closes the tab, navigates away, or ignores a conflict without reloading, the registered upload stays in the media library and in Cloudinary. Cleanup is best-effort (errors are ignored), and the server refuses to delete images in use. A periodic "unused media" sweep would be the complete fix; it is general media management and out of scope. |
| L-2 | **An image *replaced* on a saved banner isn't deleted.** | The banner's previous image (uploaded in an earlier session) is never deleted automatically, as the brief asked. It stays in the media library, where it can be reused. |
| L-3 | **Any URL can still be typed.** | The image field accepts free text, exactly as before. The server doesn't validate image URLs (no rule exists for banners); that belongs with QA-10 validation, not here. Uploads always produce a verified `https://res.cloudinary.com/<cloud>/…` URL, never a temporary local path. |
| L-4 | **New banners still start with the placeholder `/images/product-1.jpg`.** | Saving without choosing an image stores it, as before. Unchanged, to avoid altering create behaviour. |
| L-5 | **One storefront special case.** | `HeroCarousel` intentionally replaces the image of a hero banner titled "…finishing touch to your creations…" and skips banners whose image equals the built-in lead slide. Existing storefront design, unchanged as instructed. Every other published hero or promo banner renders its saved image. |
| L-6 | **Uploading still needs an image category** to be picked first. | The existing Cloudinary folder policy. |

## 12. Git, safety and preservation

| Check | Result |
|---|---|
| Branch / HEAD | `main` / `844b76fbc240a62e83ec9485b1bffbd86d144094` |
| Pre-existing uncommitted entries (41) | **40 of 41 byte-identical** (SHA-1 compared before and after). The 41st, `client/src/pages/admin/cms/AdminBannersPage.jsx`, is the file this fix belongs in (it was already modified in B1; its QA-01 behaviour is preserved and re-tested). New in B2: two test files and this report. |
| Staged / committed / pushed / deployed | Nothing |
| Stash, reset, clean, revert, branch switch, history changes | None |
| `server/.env` | Not read and not modified |
| External services | **None contacted.** Cloudinary was mocked on both sides (in-browser responses and a local HTTP mock); the browser blocks all non-local requests. All databases were throwaway local `mongod` instances. |
