import mongoose from 'mongoose';
import { ACTIVE_RETURN_STATUSES } from '../utils/returnRequestInput.js';

const returnRequestSchema = new mongoose.Schema(
  {
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, required: true, trim: true, maxlength: 500 },
    status: {
      type: String,
      enum: ['requested', 'approved', 'rejected', 'received', 'refunded'],
      default: 'requested',
    },
    requestedAt: { type: Date, default: Date.now },
    approvedAt: Date,
    rejectedAt: Date,
    receivedAt: Date,
    refundedAt: Date,
    // Admin-recorded refund. This is a ledger note, not a payment-provider transfer.
    refundAmount: { type: Number, min: 0 },
    refundRecordingStatus: { type: String, enum: ['recorded'] },
    refundRecordedAt: Date,
  },
  { timestamps: true }
);

returnRequestSchema.index(
  { order: 1 },
  { unique: true, partialFilterExpression: { status: { $in: [...ACTIVE_RETURN_STATUSES] } } }
);

export const ReturnRequest = mongoose.model('ReturnRequest', returnRequestSchema);
