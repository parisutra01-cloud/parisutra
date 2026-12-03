import mongoose from 'mongoose';

const designImageSchema = new mongoose.Schema(
  {
    sourcePath: { type: String, required: true, unique: true, trim: true, maxlength: 500 },
    imageUrl: { type: String, required: true, trim: true, maxlength: 1000 },
  },
  { timestamps: true }
);

export const DesignImage = mongoose.model('DesignImage', designImageSchema);
