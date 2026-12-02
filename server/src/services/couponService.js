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

/** Reserve a global coupon slot atomically before returning a payable intent. */
export async function reserveCouponUse({ couponId, session }) {
  if (!couponId) return false;
  const filter = {
    _id: couponId,
    $expr: { $or: [
      { $eq: [{ $ifNull: ['$maxUses', null] }, null] },
      { $lt: [{ $add: [{ $ifNull: ['$usageCount', 0] }, { $ifNull: ['$reservedUses', 0] }] }, '$maxUses'] },
    ] },
  };
  const options = { new: true };
  if (session) options.session = session;
  if (!await Coupon.findOneAndUpdate(filter, { $inc: { reservedUses: 1 } }, options)) {
    throw new CouponError(409, 'This coupon has reached its usage limit');
  }
  return true;
}

/** Consume a held slot as part of payment finalization. */
export async function recordCouponRedemption({ couponId, code, userId, orderId, discount, session, reservation = false }) {
  if (!couponId || !userId || !orderId) return;
  const filter = { _id: couponId };
  if (reservation) filter.reservedUses = { $gt: 0 };
  else filter.$expr = { $or: [
    { $eq: [{ $ifNull: ['$maxUses', null] }, null] },
    { $lt: [{ $add: [{ $ifNull: ['$usageCount', 0] }, { $ifNull: ['$reservedUses', 0] }] }, '$maxUses'] },
  ] };
  const options = { new: true };
  if (session) options.session = session;
  const update = reservation ? { $inc: { usageCount: 1, reservedUses: -1 } } : { $inc: { usageCount: 1 } };
  if (!await Coupon.findOneAndUpdate(filter, update, options)) {
    throw new CouponError(409, 'Coupon reservation is unavailable; payment requires admin reconciliation');
  }
  try {
    await CouponRedemption.create([{
      coupon: couponId,
      user: userId,
      order: orderId,
      code,
      discount,
    }], session ? { session } : undefined);
  } catch (err) {
    if (err?.code !== 11000) throw err;
  }
}
