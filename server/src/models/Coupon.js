import mongoose from 'mongoose';

const couponSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true, maxlength: 32 },
    type: { type: String, enum: ['percent', 'fixed'], required: true },
    value: { type: Number, required: true, min: 0 },
    minSubtotal: { type: Number, default: 0, min: 0 },
    // Cap for percent coupons only; null = no cap.
    maxDiscount: { type: Number, default: null, min: 0 },
    startsAt: { type: Date, default: null },
    endsAt: { type: Date, default: null },
    // null = unlimited
    maxUses: { type: Number, default: null, min: 0 },
    maxUsesPerUser: { type: Number, default: 1, min: 0 },
    usageCount: { type: Number, default: 0, min: 0 },
    reservedUses: { type: Number, default: 0, min: 0 },
    isActive: { type: Boolean, default: true },
    description: { type: String, default: '', maxlength: 200 },
  },
  { timestamps: true }
);

couponSchema.index({ isActive: 1, code: 1 });

export const Coupon = mongoose.model('Coupon', couponSchema);
