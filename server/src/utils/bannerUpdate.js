/**
 * Input rules for PUT /api/cms/banners/:id with optimistic concurrency (audit QA-01, Phase B1).
 *
 * The client sends the banner's `__v` exactly as it loaded it. The route updates the banner only if
 * its `__v` is still that value, and increments it in the same atomic update. Then:
 *   - a stale form or a second admin's save made in the meantime → 409, nothing changed;
 *   - a missing version → 428 (no "overwrite anyway" mode);
 *   - a body `_id` that differs from the URL (a form showing another banner) → 409, nothing changed.
 *
 * Banners created before versioning was enforced may have no `__v` at all. They are treated as
 * version 0: the client sends 0, and the first save sets them to 1.
 *
 * Content-field allow-listing and value validation live in cmsInput.js (QA-10). This module only
 * handles concurrency / identity: version, body `_id` match, and refusing `$` operators.
 */
import mongoose from 'mongoose';
import { BANNER_WRITE_KEYS } from './cmsInput.js';

export class BannerUpdateError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Fields the client can't set through an update: identity, version and timestamps. */
const SERVER_MANAGED = new Set(['_id', '__v', 'createdAt', 'updatedAt']);

export const MESSAGES = Object.freeze({
  versionRequired: 'This banner can only be saved together with the version you opened. Reload the banners and try again.',
  versionInvalid: '__v must be the whole-number version of the banner you opened',
  conflict: 'This banner was changed after you opened it, so your changes were not saved. Reload it to see the latest version, then make your changes again.',
  mismatch: 'The form contains a different banner from the one being saved, so nothing was saved. Reload the banners and open the banner again.',
  operator: 'Field names may not start with "$"',
});

/**
 * Parses an update request. Returns { expectedVersion, update }, where update is the `$set` content,
 * or throws BannerUpdateError. Must be called after the id in the URL has been validated.
 */
export function parseBannerUpdate(id, body) {
  const input = body !== null && typeof body === 'object' && !Array.isArray(body) ? body : {};

  if (!Object.prototype.hasOwnProperty.call(input, '__v')) {
    throw new BannerUpdateError(428, MESSAGES.versionRequired, 'VERSION_REQUIRED');
  }
  const expectedVersion = input.__v;
  if (typeof expectedVersion !== 'number' || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
    throw new BannerUpdateError(400, MESSAGES.versionInvalid, 'VERSION_INVALID');
  }
  // A form that still holds another banner (stale editor state) must never be applied to this one.
  if (input._id !== undefined && String(input._id) !== String(id)) {
    throw new BannerUpdateError(409, MESSAGES.mismatch, 'BANNER_MISMATCH');
  }

  const update = {};
  for (const [key, value] of Object.entries(input)) {
    // Update operators ($inc, $set, …) would bypass the version check; field names can't start with "$".
    if (key.startsWith('$')) throw new BannerUpdateError(400, MESSAGES.operator, 'INVALID_FIELD');
    if (SERVER_MANAGED.has(key)) continue;
    // QA-10: only known banner fields reach $set (unknown / mass-assigned keys are dropped).
    if (BANNER_WRITE_KEYS.has(key)) update[key] = value;
  }
  return { expectedVersion, update };
}

/** Matches the banner only at the expected version. Version 0 also matches documents without __v. */
export function versionFilter(id, expectedVersion) {
  const _id = new mongoose.Types.ObjectId(String(id));
  return expectedVersion === 0
    ? { _id, $or: [{ __v: 0 }, { __v: { $exists: false } }] }
    : { _id, __v: expectedVersion };
}
