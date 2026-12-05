import Razorpay from 'razorpay';
import crypto from 'crypto';

export function getRazorpay() {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) return null;
  return new Razorpay({ key_id: keyId, key_secret: keySecret });
}

export function isRazorpayEnabled() {
  return Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
}

export function verifyRazorpaySignature({ orderId, paymentId, signature }) {
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!secret || typeof orderId !== 'string' || !/^order_[a-zA-Z0-9]+$/.test(orderId)
    || typeof paymentId !== 'string' || !/^pay_[a-zA-Z0-9]+$/.test(paymentId)
    || typeof signature !== 'string' || !/^[a-fA-F0-9]{64}$/.test(signature)) return false;
  const expected = crypto.createHmac('sha256', secret).update(orderId + '|' + paymentId).digest();
  return crypto.timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}
