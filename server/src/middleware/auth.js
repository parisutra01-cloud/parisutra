import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { User } from '../models/User.js';

/**
 * Verifies the bearer token's signature and expiry and sets req.userId.
 *
 * The token's `role` claim is deliberately NOT copied onto the request: it reflects the role at login
 * time and can be up to 7 days old. Admin checks use the account's current role from the database
 * (adminRequired below). Audit QA-03 / ADM-008.
 */
export function authRequired(req, res, next) {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) {
    return res.status(401).json({ message: 'Authentication required' });
  }
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    req.userId = payload.sub;
    next();
  } catch {
    return res.status(401).json({ message: 'Invalid or expired token' });
  }
}

const SESSION_INVALID = { message: 'Your session is no longer valid. Please sign in again.' };

/**
 * Admin authorisation from the CURRENT account state. Must run after authRequired.
 *
 * - The account must still exist (deleted → 401, so the client signs in again).
 * - Its current role in MongoDB must be "admin" (demoted, or never an admin → 403).
 * - If the account can't be loaded (database error), the request fails closed: the error goes to the
 *   central handler (503 "Service temporarily unavailable", no details) and access is never granted.
 *
 * One indexed _id lookup per admin request, projecting only `role`. No caching, so a demotion or
 * deletion takes effect on the very next request. On success req.userRole and req.authUser come from
 * the database, so downstream code never sees the token's claim.
 */
export async function adminRequired(req, res, next) {
  const userId = req.userId;
  if (typeof userId !== 'string' || !mongoose.isValidObjectId(userId)) {
    return res.status(401).json(SESSION_INVALID);
  }
  let account;
  try {
    account = await User.findById(userId).select('role').lean();
  } catch (err) {
    return next(err); // fail closed: no admin access without a verified account
  }
  if (!account) {
    return res.status(401).json(SESSION_INVALID);
  }
  if (account.role !== 'admin') {
    return res.status(403).json({ message: 'Admin access required' });
  }
  req.userRole = account.role;
  req.authUser = { _id: account._id, role: account.role };
  return next();
}

export function authOptional(req, res, next) {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return next();
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    req.userId = payload.sub;
  } catch {
    // ignore invalid token for optional auth
  }
  next();
}

export async function attachUser(req, res, next) {
  if (!req.userId) return next();
  try {
    req.user = await User.findById(req.userId);
  } catch {
    /* ignore */
  }
  next();
}
