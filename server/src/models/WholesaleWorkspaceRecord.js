import mongoose from 'mongoose';

const wholesaleWorkspaceRecordSchema = new mongoose.Schema(
  {
    kind: { type: String, required: true, enum: ['price-list', 'quote', 'bulk-order', 'credit-account', 'payment'] },
    name: { type: String, trim: true, maxlength: 120, default: '' },
    companyName: { type: String, trim: true, maxlength: 160, default: '' },
    contactName: { type: String, trim: true, maxlength: 120, default: '' },
    email: { type: String, lowercase: true, trim: true, maxlength: 254, default: '' },
    phone: { type: String, trim: true, maxlength: 32, default: '' },
    status: { type: String, trim: true, maxlength: 32, default: 'active' },
    notes: { type: String, trim: true, maxlength: 2000, default: '' },
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', default: null },
    priceListId: { type: mongoose.Schema.Types.ObjectId, ref: 'WholesaleWorkspaceRecord', default: null },
    convertedFrom: { type: mongoose.Schema.Types.ObjectId, ref: 'WholesaleWorkspaceRecord' },
    productTitle: { type: String, trim: true, maxlength: 200, default: '' },
    quantity: { type: Number, min: 1, default: null },
    unitPrice: { type: Number, min: 0, default: null },
    amount: { type: Number, min: 0, default: 0 },
    balance: { type: Number, min: 0, default: 0 },
    discountPercent: { type: Number, min: 0, max: 100, default: null },
    minOrderQuantity: { type: Number, min: 1, default: null },
    dueAt: { type: Date, default: null },
    method: { type: String, trim: true, maxlength: 40, default: '' },
    reference: { type: String, trim: true, maxlength: 100, default: '' },
  },
  { timestamps: true }
);

wholesaleWorkspaceRecordSchema.index({ kind: 1, createdAt: -1 });
wholesaleWorkspaceRecordSchema.index({ email: 1, kind: 1 });
wholesaleWorkspaceRecordSchema.index({ convertedFrom: 1 }, { unique: true, sparse: true });

export const WholesaleWorkspaceRecord = mongoose.model('WholesaleWorkspaceRecord', wholesaleWorkspaceRecordSchema);
