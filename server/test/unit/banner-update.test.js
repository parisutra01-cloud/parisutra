// Unit tests for banner update parsing (QA-01 optimistic concurrency). No database.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { BannerUpdateError, parseBannerUpdate, versionFilter } from '../../src/utils/bannerUpdate.js';

const ID = '64b7f0c2a1b2c3d4e5f60718';
const OTHER = '64b7f0c2a1b2c3d4e5f60719';

function assertRejected(body, status, code) {
  assert.throws(() => parseBannerUpdate(ID, body), (err) => {
    assert.ok(err instanceof BannerUpdateError);
    assert.equal(err.status, status);
    assert.equal(err.code, code);
    return true;
  });
}

describe('BANU parseBannerUpdate', () => {
  test('BANU-01 a versioned update returns the expected version and the fields to set', () => {
    assert.deepEqual(parseBannerUpdate(ID, { title: 'T', status: 'published', __v: 3 }), {
      expectedVersion: 3, update: { title: 'T', status: 'published' },
    });
  });

  test('BANU-02 identity, version and timestamps from the body are never written', () => {
    const { update } = parseBannerUpdate(ID, { _id: ID, __v: 0, createdAt: '2000-01-01', updatedAt: '2000-01-01', title: 'T' });
    assert.deepEqual(update, { title: 'T' });
  });

  test('BANU-03 missing version → 428 (no implicit overwrite)', () => {
    for (const body of [{ title: 'T' }, {}, null, undefined, [], 'text']) assertRejected(body, 428, 'VERSION_REQUIRED');
  });

  test('BANU-04 invalid version values → 400', () => {
    for (const v of [null, '1', -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, true, {}, [0]]) {
      assertRejected({ title: 'T', __v: v }, 400, 'VERSION_INVALID');
    }
  });

  test('BANU-05 a body _id for a different banner → 409 BANNER_MISMATCH', () => {
    assertRejected({ _id: OTHER, __v: 0, title: 'T' }, 409, 'BANNER_MISMATCH');
    assert.doesNotThrow(() => parseBannerUpdate(ID, { _id: ID, __v: 0 }));
  });

  test('BANU-06 update operators in the body are refused (they could change __v directly)', () => {
    for (const key of ['$inc', '$set', '$unset', '$where']) assertRejected({ __v: 0, [key]: { __v: 99 } }, 400, 'INVALID_FIELD');
  });
});

describe('BANU versionFilter', () => {
  test('BANU-07 version 0 also matches documents saved before versioning (no __v)', () => {
    const f = versionFilter(ID, 0);
    assert.equal(String(f._id), ID);
    assert.deepEqual(f.$or, [{ __v: 0 }, { __v: { $exists: false } }]);
  });
  test('BANU-08 any other version matches exactly', () => {
    const f = versionFilter(ID, 4);
    assert.equal(f.__v, 4);
    assert.equal(f.$or, undefined);
  });
});
