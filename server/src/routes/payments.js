import mongoose from 'mongoose';
import { authRequired, adminRequired } from '../middleware/auth.js';
import { PaymentIntent } from '../models/PaymentIntent.js';
import { Coupon } from '../models/Coupon.js';
import { buildOrderFromItems, finalizePaymentIntent, withCoupon } from '../services/orderService.js';
import { CouponError, reserveCouponUse } from '../services/couponService.js';
import { getRazorpay, isRazorpayEnabled, verifyRazorpaySignature } from '../utils/razorpayClient.js';
import { parseCartItems } from '../utils/orderInput.js';
import { asyncRouter } from '../utils/asyncRouter.js';

const router = asyncRouter();

router.get('/config', (_req, res) => {
  res.json({
    enabled: isRazorpayEnabled(),
    keyId: process.env.RAZORPAY_KEY_ID || '',
  });
});

router.post('/razorpay/prepare', authRequired, async (req, res) => {
  try {
    const razorpay = getRazorpay();
    if (!razorpay) {
      return res.status(503).json({ message: 'Razorpay is not configured on the server' });
    }

    const { items, shippingAddress, customerName, customerEmail, customerPhone, couponCode } = req.body;
    const orderItems = parseCartItems(items);
    let built = await buildOrderFromItems(orderItems);
    try {
      built = await withCoupon(built, { couponCode, userId: req.userId });
    } catch (err) {
      if (err instanceof CouponError) {
        return res.status(err.status).json({ message: err.message });
      }
      throw err;
    }
    const { subtotal, shipping, total, discount, coupon } = built;

    const receipt = `arc_${Date.now()}`;
    const rzOrder = await razorpay.orders.create({
      amount: Math.round(total * 100),
      currency: 'INR',
      receipt,
    });

    const session = await mongoose.startSession();
    let intent;
    try {
      await session.withTransaction(async () => {
        if (built.couponDoc?._id) await reserveCouponUse({ couponId: built.couponDoc._id, session });
        const [created] = await PaymentIntent.create([{
          user: req.userId,
          items: orderItems,
          lineItems: built.lineItems,
          shippingAddress,
          customerName,
          customerEmail,
          customerPhone,
          subtotal,
          shipping,
          discount: discount || 0,
          couponCode: coupon?.code || undefined,
          couponId: built.couponDoc?._id,
          coupon: coupon || undefined,
          couponReservationStatus: built.couponDoc?._id ? 'reserved' : 'none',
          total,
          razorpayOrderId: rzOrder.id,
        }], { session });
        intent = created;
      });
    } finally {
      await session.endSession();
    }

    res.json({
      intentId: intent._id,
      razorpayOrderId: rzOrder.id,
      amount: rzOrder.amount,
      currency: rzOrder.currency,
      keyId: process.env.RAZORPAY_KEY_ID,
    });
  } catch (err) {
    console.error(err);
    if (err instanceof CouponError) return res.status(err.status).json({ message: err.message });
    res.status(500).json({ message: 'Failed to prepare payment' });
  }
});

router.post('/razorpay/verify', authRequired, async (req, res) => {
  try {
    const { intentId, razorpayOrderId, razorpayPaymentId, razorpaySignature } = req.body;
    if (!verifyRazorpaySignature({
      orderId: razorpayOrderId,
      paymentId: razorpayPaymentId,
      signature: razorpaySignature,
    })) {
      return res.status(400).json({ message: 'Invalid payment signature' });
    }

    const intent = await PaymentIntent.findOne({ _id: intentId, user: req.userId });
    if (!intent || intent.razorpayOrderId !== razorpayOrderId) {
      return res.status(404).json({ message: 'Payment session not found' });
    }
    if (intent.status === 'failed') return res.status(409).json({ message: 'Payment session was marked failed; contact support' });
    const order = await finalizePaymentIntent(intent, { razorpayPaymentId });

    res.json({ order });
  } catch (err) {
    console.error(err);
    res.status(err.status || 500).json({ message: err.status ? err.message : 'Payment verification failed; contact support if payment was deducted.' });
  }
});

// Admins attest to a failed payment outside this application. No provider API is queried here.
router.get('/admin/payment-intents/pending', authRequired, adminRequired, async (_req, res) => {
  const intents = await PaymentIntent.find({ status: 'pending' })
    .select('_id user razorpayOrderId couponCode couponReservationStatus total createdAt expiresAt')
    .sort({ createdAt: 1 }).limit(200).lean();
  res.json({ intents, message: 'Confirm failure with the payment provider before releasing any reservation.' });
});

router.post('/admin/payment-intents/:id/confirm-failure', authRequired, adminRequired, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid payment session id' });
  const reference = typeof req.body?.confirmationReference === 'string' ? req.body.confirmationReference.trim() : '';
  if (!reference || reference.length > 160) return res.status(400).json({ message: 'A failure confirmation reference of 1–160 characters is required' });
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const intent = await PaymentIntent.findOne({ _id: req.params.id, status: 'pending' }).session(session);
      if (!intent) throw Object.assign(new Error('Payment session is not pending'), { status: 409 });
      if (intent.couponReservationStatus === 'reserved' && intent.couponId) {
        const coupon = await Coupon.findOneAndUpdate(
          { _id: intent.couponId, reservedUses: { $gt: 0 } },
          { $inc: { reservedUses: -1 } }, { session, new: true },
        );
        if (!coupon) throw Object.assign(new Error('Coupon reservation is inconsistent; manual reconciliation required'), { status: 409 });
      }
      intent.status = 'failed';
      intent.couponReservationStatus = intent.couponReservationStatus === 'reserved' ? 'released' : 'none';
      intent.couponReservationReleasedAt = new Date();
      intent.couponReservationReleasedBy = req.userId;
      intent.couponFailureConfirmationReference = reference;
      await intent.save({ session });
      result = { id: intent._id, status: intent.status, reservation: intent.couponReservationStatus };
    });
  } catch (err) {
    return res.status(err.status || 500).json({ message: err.message || 'Could not confirm failure' });
  } finally {
    await session.endSession();
  }
  res.json({ intent: result });
});

export default router;
