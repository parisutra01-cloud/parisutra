/**
 * Login throttling (QA-14 / ADM-009). Counters live in MongoDB (models/LoginThrottle.js), so every API
 * instance, including Vercel serverless invocations, shares them.
 *
 * Buckets, each a fixed 15-minute window from its first counted attempt:
 *
 *   acctip  account + client IP    5 attempts  stops one source guessing one account's password
 *   ip      client IP             30 attempts  stops one source spraying many accounts
 *   acct    account, any IP       20 attempts  caps distributed guessing of one account
 *
 * An attempt is RESERVED atomically ($inc) before the password is checked, and it is refused (429) when
 * the reservation exceeds the limit. So parallel requests can't overshoot the limit, and a correct
 * password can't bypass an active block. Buckets are reserved narrowest-first, and a refused attempt
 * isn't counted in the wider buckets: a single source blocked on acctip can't push the account-wide
 * counter on, so it can't lock the account for everyone else.
 *
 * Nothing is permanent: a window ends 15 minutes after its first attempt, however many attempts follow.
 * A successful login clears that account's buckets (acct, acctip) and gives back its IP reservation.
 *
 * Unknown emails are counted exactly like known ones, before any account lookup, so throttling reveals
 * nothing about which accounts exist. Storage errors are thrown to the caller, which must fail closed.
 */
import { createHash } from 'node:crypto';
import net from 'node:net';
import { LoginThrottle } from '../models/LoginThrottle.js';

export const LOGIN_THROTTLE = Object.freeze({
  windowMs: 15 * 60 * 1000,
  limits: Object.freeze({ acctip: 5, ip: 30, acct: 20 }),
});

/** Same normalisation as the User model's email field (trim + lowercase). */
export function normalizeEmail(email) {
  return String(email).trim().toLowerCase();
}

const hash = (value) => createHash('sha256').update(value).digest('hex');

/** Expands an IPv6 address and returns its /64 prefix, so one network can't rotate addresses within it. */
function ipv6Prefix64(address) {
  const [head, tail = ''] = address.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = address.includes('::') ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h;
  return `${groups.slice(0, 4).map((g) => g.toLowerCase().replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

/** Canonical form of an address for bucketing: IPv4 as-is, IPv4-mapped IPv6 as IPv4, IPv6 as its /64. */
export function canonicalIp(address) {
  if (typeof address !== 'string' || address === '') return 'unknown';
  const a = address.trim().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(a);
  if (mapped && net.isIPv4(mapped[1])) return mapped[1];
  if (net.isIPv4(a)) return a;
  if (net.isIPv6(a)) return ipv6Prefix64(a);
  return 'unknown';
}

/**
 * The client address used for throttling.
 *
 * - On Vercel (VERCEL is set by the platform), the socket address is Vercel's own infrastructure, and
 *   Vercel overwrites X-Forwarded-For with the real client IP (client-supplied values are not forwarded),
 *   so its first entry is used.
 * - Everywhere else the TCP peer address is used and X-Forwarded-For is IGNORED, because any client can
 *   set it. Express's app-wide `trust proxy` setting is deliberately left unchanged.
 */
export function clientIp(req, env = process.env) {
  if (env.VERCEL) {
    const forwarded = req.headers?.['x-forwarded-for'];
    const first = typeof forwarded === 'string' ? canonicalIp(forwarded.split(',')[0]) : 'unknown';
    if (first !== 'unknown') return first;
  }
  return canonicalIp(req.socket?.remoteAddress);
}

/** Bucket keys for one attempt, narrowest first. */
export function bucketKeys(email, ip) {
  const account = hash(normalizeEmail(email));
  return [
    { kind: 'acctip', key: `acctip:${account}|${ip}` },
    { kind: 'ip', key: `ip:${ip}` },
    { kind: 'acct', key: `acct:${account}` },
  ];
}

/**
 * Atomically counts one attempt in a bucket and returns { count, windowStart }. If the bucket's window
 * has ended (or it doesn't exist), a new window starts with count 1. Uses one update pipeline, so
 * concurrent attempts each get a distinct count. A concurrent first insert of the same key can raise
 * E11000 for the loser; retrying applies its increment to the winner's document.
 */
async function reserve(key, now, windowMs) {
  const cutoff = new Date(now.getTime() - windowMs);
  const expired = { $or: [{ $eq: [{ $type: '$windowStart' }, 'missing'] }, { $lte: ['$windowStart', cutoff] }] };
  for (let attempt = 1; ; attempt += 1) {
    try {
      const doc = await LoginThrottle.findOneAndUpdate(
        { _id: key },
        [{
          $set: {
            count: { $cond: [expired, 1, { $add: ['$count', 1] }] },
            windowStart: { $cond: [expired, now, '$windowStart'] },
            expiresAt: { $cond: [expired, new Date(now.getTime() + windowMs), '$expiresAt'] },
          },
        }],
        { upsert: true, new: true, lean: true }
      );
      return { count: doc.count, windowStart: doc.windowStart };
    } catch (err) {
      if (err?.code === 11000 && attempt < 3) continue;
      throw err;
    }
  }
}

/**
 * Reserves one login attempt. Returns { allowed: true, keys } or { allowed: false, retryAfterSeconds }.
 * Throws on storage errors: the caller must then refuse the login (fail closed).
 */
export async function reserveLoginAttempt({ email, ip, now = new Date() }) {
  const { windowMs, limits } = LOGIN_THROTTLE;
  const keys = bucketKeys(email, ip);
  for (const { kind, key } of keys) {
    const { count, windowStart } = await reserve(key, now, windowMs);
    if (count > limits[kind]) {
      const retryAfterMs = new Date(windowStart).getTime() + windowMs - now.getTime();
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)) };
    }
  }
  return { allowed: true, keys };
}

/**
 * After a successful login: clears the account's buckets and gives back this attempt's IP reservation,
 * so the IP bucket counts only failures. Errors are logged, not thrown, because the login itself was valid.
 */
export async function recordLoginSuccess({ email, ip }) {
  const [acctip, ipKey, acct] = bucketKeys(email, ip);
  try {
    await Promise.all([
      LoginThrottle.deleteMany({ _id: { $in: [acctip.key, acct.key] } }),
      LoginThrottle.updateOne({ _id: ipKey.key, count: { $gt: 0 } }, { $inc: { count: -1 } }),
    ]);
  } catch (err) {
    console.error('[login-throttle] could not record a successful login:', err?.message);
  }
}
