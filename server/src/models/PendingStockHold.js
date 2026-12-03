import mongoose from 'mongoose';

/**
 * Durable record of stock reserved before an order document exists (CI-3 fallback when
 * the database cannot run a transaction). A hold is completed once the order is saved.
 * Lines stay unreleased until their stock $inc succeeds, so a crash can be retried
 * without restoring a line twice.
 */
const holdLineSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    variationId: { type: mongoose.Schema.Types.ObjectId, default: null },
    quantity: { type: Number, required: true, min: 1 },
    held: { type: Boolean, default: true },
    released: { type: Boolean, default: false },
  },
  { _id: false }
);

const pendingStockHoldSchema = new mongoose.Schema(
  {
    lines: { type: [holdLineSchema], default: [] },
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
    completedAt: Date,
  },
  { timestamps: true }
);

export const PendingStockHold = mongoose.model('PendingStockHold', pendingStockHoldSchema);
