import { Coupon } from '../models/Coupon.js';
import { CouponRedemption } from '../models/CouponRedemption.js';
import {
  applyDiscountToTotals,
  assessCouponEligibility,
  normalizeCouponCode,
  toPublicCouponPreview,
} from '../utils/couponInput.js';

export class CouponError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function userRedemptionCount(couponId, userId) {
  if (!userId) return 0;
  return CouponRedemption.countDocuments({ coupon: couponId, user: userId });
}

/**
 * Resolve a code against a merchandise subtotal and return discount + preview.
 * `locked` skips live usage/expiry checks and reuses a prepare-time snapshot
 * (needed after payment when the charge already used that discount).
 */
export async function resolveCouponDiscount({
  code,
  subtotal,
  shipping = 0,
  userId = null,
  now = new Date(),
  locked = null,
}) {
  if (locked?.code && locked.discount != null) {
    const totals = applyDiscountToTotals({
      subtotal,
      shipping,
      discount: locked.discount,
    });
    const couponDoc = await Coupon.findOne({ code: normalizeCouponCode(locked.code) });
    return {
      ...totals,
      couponDoc: couponDoc || null,
      coupon: {
        code: locked.code,
        type: locked.type,
        value: locked.value,
        discountAmount: totals.discount,
        description: locked.description || '',
      },
      preview: toPublicCouponPreview(
        { code: locked.code, type: locked.type, value: locked.value, description: locked.description || '' },
        totals.discount
      ),
    };
  }

  const normalized = normalizeCouponCode(code);
  if (!normalized) throw new CouponError(400, 'A coupon code is required');

  const coupon = await Coupon.findOne({ code: normalized });
  if (!coupon) throw new CouponError(404, 'Coupon not found');

  const userUsageCount = await userRedemptionCount(coupon._id, userId);
  const decision = assessCouponEligibility(coupon, { subtotal, now, userUsageCount });
  if (!decision.ok) throw new CouponError(400, decision.message);

  const totals = applyDiscountToTotals({ subtotal, shipping, discount: decision.discount });
  return {
    ...totals,
    couponDoc: coupon,
    coupon: {
      code: coupon.code,
      type: coupon.type,
      value: coupon.value,
      discountAmount: totals.discount,
      description: coupon.description || '',
    },
    preview: toPublicCouponPreview(coupon, totals.discount),
  };
}

/** Atomically bump usage after an order is placed. Safe if maxUses is null. */
export async function recordCouponRedemption({ couponId, code, userId, orderId, discount }) {
  if (!couponId || !userId || !orderId) return;
  const filter = { _id: couponId };
  // Keep under maxUses when a cap exists.
  const coupon = await Coupon.findById(couponId).select('maxUses');
  if (coupon && typeof coupon.maxUses === 'number') {
    filter.usageCount = { $lt: coupon.maxUses };
  }
  const updated = await Coupon.findOneAndUpdate(filter, { $inc: { usageCount: 1 } }, { new: true });
  if (!updated && typeof coupon?.maxUses === 'number') {
    // Order already charged; still record redemption for audit without failing the order.
    await Coupon.updateOne({ _id: couponId }, { $inc: { usageCount: 1 } });
  }
  try {
    await CouponRedemption.create({
      coupon: couponId,
      user: userId,
      order: orderId,
      code,
      discount,
    });
  } catch (err) {
    if (err?.code !== 11000) throw err;
  }
}
