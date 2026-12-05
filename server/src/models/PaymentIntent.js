import mongoose from 'mongoose';

const paymentIntentSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    items: [{ productId: String, variationId: String, quantity: Number }],
    lineItems: { type: [mongoose.Schema.Types.Mixed], default: [] },
    shippingAddress: Object,
    customerName: String,
    customerEmail: String,
    customerPhone: String,
    subtotal: Number,
    shipping: Number,
    discount: { type: Number, default: 0 },
    couponCode: String,
    couponId: { type: mongoose.Schema.Types.ObjectId, ref: 'Coupon' },
    coupon: {
      code: String,
      type: { type: String, enum: ['percent', 'fixed'] },
      value: Number,
      discountAmount: Number,
      description: String,
    },
    total: Number,
    razorpayOrderId: { type: String, required: true },
    status: { type: String, enum: ['pending', 'completed', 'failed'], default: 'pending' },
    couponReservationStatus: { type: String, enum: ['none', 'reserved', 'consumed', 'released'], default: 'none' },
    couponReservationReleasedAt: Date,
    couponReservationReleasedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    couponFailureConfirmationReference: { type: String, maxlength: 160 },
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
    expiresAt: { type: Date, default: () => new Date(Date.now() + 30 * 60 * 1000) },
  },
  { timestamps: true }
);

export const PaymentIntent = mongoose.model('PaymentIntent', paymentIntentSchema);
