import mongoose from 'mongoose';

/** One redemption of a coupon on a completed order (for per-user limits). */
const couponRedemptionSchema = new mongoose.Schema(
  {
    coupon: { type: mongoose.Schema.Types.ObjectId, ref: 'Coupon', required: true, index: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
    code: { type: String, required: true },
    discount: { type: Number, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

couponRedemptionSchema.index({ coupon: 1, user: 1 });
couponRedemptionSchema.index({ order: 1 }, { unique: true });

export const CouponRedemption = mongoose.model('CouponRedemption', couponRedemptionSchema);
