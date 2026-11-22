/**
 * How the start-up session check (GET /api/auth/me) is interpreted (audit QA-12).
 *
 * Only a definite answer from the server that THIS token is no good ends the session:
 *   401  missing, invalid, expired or forged token     (middleware/auth.js authRequired)
 *   404  the account no longer exists (deleted)         (routes/auth.js /me)
 *   400  validly signed token with a malformed user id  (central error handler, CastError)
 * These are client errors about the credentials themselves, so retrying can't succeed.
 *
 * Everything else means "couldn't verify right now", and the stored token is KEPT:
 * network failure, timeout, 403, 408, 429, 5xx (503 when the database is down) and any other status.
 * Status codes are used, never message text. Server-side authorisation (QA-03) is unaffected: a kept
 * token still has to pass the database role check on every admin request.
 */

export const SESSION_CHECK_TIMEOUT_MS = 15000;

const SESSION_REJECTED = new Set([400, 401, 404]);

/** True when the server definitely rejected this session (clear the token). */
export function isSessionRejected(err) {
  return SESSION_REJECTED.has(err?.status);
}

/** User-facing explanation for a session check that couldn't be completed. Never says the user was signed out. */
export function describeSessionFailure(err) {
  const status = err?.status;
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return 'The server took too long to respond.';
  if (status === undefined) return 'The server could not be reached. Check your connection.';
  if (status === 429) return 'The server is busy right now (too many requests).';
  if (status === 403) return 'The server refused to confirm your access right now.';
  if (status >= 500) return 'The server is temporarily unavailable.';
  return 'Your sign-in could not be checked right now.';
}
