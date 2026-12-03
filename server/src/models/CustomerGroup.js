import mongoose from 'mongoose';

const customerGroupSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
  key: { type: String, required: true, unique: true, lowercase: true, trim: true },
  description: { type: String, trim: true, maxlength: 300, default: '' },
  isActive: { type: Boolean, default: true },
}, { timestamps: true });

export const CustomerGroup = mongoose.model('CustomerGroup', customerGroupSchema);
