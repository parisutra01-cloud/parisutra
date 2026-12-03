import mongoose from 'mongoose';

const storeSettingsSchema = new mongoose.Schema(
  {
    _id: { type: String, default: 'storefront' },
    supportEmail: { type: String, trim: true, maxlength: 254, default: 'support@parisutra.in' },
    supportPhone: { type: String, trim: true, maxlength: 32, default: '+91 98765 43210' },
    businessAddress: { type: String, trim: true, maxlength: 500, default: '' },
    instagramUrl: { type: String, trim: true, maxlength: 500, default: 'https://instagram.com' },
    facebookUrl: { type: String, trim: true, maxlength: 500, default: 'https://facebook.com' },
    youtubeUrl: { type: String, trim: true, maxlength: 500, default: 'https://youtube.com' },
  },
  { timestamps: true, versionKey: false }
);

export const StoreSettings = mongoose.model('StoreSettings', storeSettingsSchema);
