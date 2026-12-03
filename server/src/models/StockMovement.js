import mongoose from 'mongoose';

/** Who caused a stock change. Order reserve/restore/release use the system sources. */
export const STOCK_MOVEMENT_SOURCES = Object.freeze([
  'adjust',
  'product_edit',
  'reserve',
  'restore',
  'release',
]);

/**
 * Durable stock ledger. One document per successful stock change.
 * `idempotencyKey` is unique so a retry of the same reservation, restore, or
 * release records the movement once.
 */
const stockMovementSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    variationId: { type: mongoose.Schema.Types.ObjectId, default: null },
    delta: { type: Number, required: true },
    previousStock: { type: Number, required: true },
    newStock: { type: Number, required: true },
    reason: { type: String, required: true, trim: true, maxlength: 200 },
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    source: { type: String, required: true, enum: STOCK_MOVEMENT_SOURCES },
    idempotencyKey: { type: String, required: true },
    timestamp: { type: Date, required: true, default: Date.now },
  },
);

stockMovementSchema.index({ product: 1, timestamp: -1 });
stockMovementSchema.index({ source: 1, timestamp: -1 });
stockMovementSchema.index({ idempotencyKey: 1 }, { unique: true });

export const StockMovement = mongoose.model('StockMovement', stockMovementSchema);
