import mongoose from 'mongoose';

/**
 * Failed-login counters (QA-14). One document per throttle bucket, shared by every API instance
 * (Vercel runs the API as serverless functions, so in-memory counters would not be shared or durable).
 *
 * _id        bucket key, e.g. "acct:<sha256>", "ip:<address>", "acctip:<sha256>|<address>".
 *            Emails are stored only as SHA-256 hashes.
 * count      attempts counted in the current window
 * windowStart when the current window began; the window length is enforced by services/loginThrottle.js
 * expiresAt  TTL cleanup only (MongoDB deletes the document some time after this). Correctness never
 *            depends on the TTL monitor, because the service compares windowStart itself.
 */
const loginThrottleSchema = new mongoose.Schema(
  {
    _id: { type: String },
    count: { type: Number, required: true },
    windowStart: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false, collection: 'loginthrottles' }
);

loginThrottleSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const LoginThrottle = mongoose.model('LoginThrottle', loginThrottleSchema);
