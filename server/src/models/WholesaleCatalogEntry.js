import mongoose from 'mongoose';

const wholesaleCatalogEntrySchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true, unique: true },
    wholesalePrice: { type: Number, required: true, min: 0 },
    minimumQuantity: { type: Number, default: 1, min: 1 },
    enabled: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const WholesaleCatalogEntry = mongoose.model('WholesaleCatalogEntry', wholesaleCatalogEntrySchema);
