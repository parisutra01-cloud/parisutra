// Unit tests for the client's session-check rules (QA-12): which /auth/me failures end a session and
// which keep it. The helper is plain JavaScript with no React or browser dependency.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { isSessionRejected, describeSessionFailure, SESSION_CHECK_TIMEOUT_MS } from '../../../client/src/utils/sessionCheck.js';

const httpError = (status) => Object.assign(new Error('x'), { status });

describe('SESS isSessionRejected (clear the token only for a definite rejection)', () => {
  test('SESS-01 400, 401 and 404 from /auth/me end the session', () => {
    for (const status of [400, 401, 404]) assert.equal(isSessionRejected(httpError(status)), true, String(status));
  });

  test('SESS-02 403, 408, 429 and every 5xx keep the session', () => {
    for (const status of [403, 408, 429, 500, 502, 503, 504]) assert.equal(isSessionRejected(httpError(status)), false, String(status));
  });

  test('SESS-03 network failures, timeouts and odd values keep the session', () => {
    const network = new TypeError('Failed to fetch');
    const timeout = Object.assign(new Error('signal timed out'), { name: 'TimeoutError' });
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    for (const err of [network, timeout, abort, undefined, null, {}, { status: '401' }, httpError(0)]) {
      assert.equal(isSessionRejected(err), false, String(err?.name ?? err));
    }
  });
});

describe('SESS describeSessionFailure (message for the retry screen)', () => {
  test('SESS-04 messages describe the cause and never claim the user was signed out', () => {
    const cases = [
      [Object.assign(new Error(), { name: 'TimeoutError' }), /too long/],
      [new TypeError('Failed to fetch'), /could not be reached/],
      [httpError(429), /busy/],
      [httpError(403), /refused/],
      [httpError(500), /temporarily unavailable/],
      [httpError(503), /temporarily unavailable/],
      [httpError(418), /could not be checked/],
    ];
    for (const [err, re] of cases) {
      const msg = describeSessionFailure(err);
      assert.match(msg, re);
      assert.doesNotMatch(msg, /signed out|log(ged)? out|sign in again/i);
    }
  });

  test('SESS-05 the session check has a finite timeout', () => {
    assert.ok(Number.isInteger(SESSION_CHECK_TIMEOUT_MS) && SESSION_CHECK_TIMEOUT_MS > 0 && SESSION_CHECK_TIMEOUT_MS <= 30000);
  });
});
