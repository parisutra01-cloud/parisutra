import mongoose from 'mongoose';
import { Review } from '../models/Review.js';
import { Product } from '../models/Product.js';
import { Order } from '../models/Order.js';

/**
 * Resolves a product by ObjectId or slug.
 */
export async function resolveProduct(idOrSlug) {
  if (!idOrSlug) return null;
  if (mongoose.isValidObjectId(idOrSlug)) {
    const prod = await Product.findById(idOrSlug);
    if (prod) return prod;
  }
  return Product.findOne({ slug: String(idOrSlug) });
}

/**
 * Re-aggregates published reviews and syncs `rating` and `reviewCount` on the Product document.
 */
export async function syncProductRatingStats(productId) {
  if (!mongoose.isValidObjectId(productId)) return null;

  const objectId = new mongoose.Types.ObjectId(productId);
  const aggregateResult = await Review.aggregate([
    { $match: { product: objectId, status: 'published' } },
    {
      $group: {
        _id: '$product',
        avgRating: { $avg: '$rating' },
        reviewCount: { $sum: 1 },
      },
    },
  ]);

  const stats = aggregateResult[0] || { avgRating: 0, reviewCount: 0 };
  const roundedRating = stats.reviewCount > 0 ? Math.round(stats.avgRating * 10) / 10 : 0;
  const count = stats.reviewCount || 0;

  await Product.findByIdAndUpdate(productId, {
    rating: roundedRating,
    reviewCount: count,
  });

  return { rating: roundedRating, reviewCount: count };
}

/**
 * Returns full rating breakdown (star counts, average, recommendation rate).
 */
export async function getProductReviewStats(productId) {
  if (!mongoose.isValidObjectId(productId)) {
    return {
      averageRating: 0,
      totalReviews: 0,
      breakdown: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 },
      recommendedPercent: 0,
    };
  }

  const objectId = new mongoose.Types.ObjectId(productId);
  const reviews = await Review.find({ product: objectId, status: 'published' }).select('rating').lean();

  const totalReviews = reviews.length;
  const breakdown = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  let sum = 0;
  let recommendedCount = 0;

  for (const r of reviews) {
    const star = Math.min(5, Math.max(1, Math.round(r.rating || 5)));
    breakdown[star] = (breakdown[star] || 0) + 1;
    sum += r.rating;
    if (r.rating >= 4) recommendedCount += 1;
  }

  const averageRating = totalReviews > 0 ? Math.round((sum / totalReviews) * 10) / 10 : 0;
  const recommendedPercent = totalReviews > 0 ? Math.round((recommendedCount / totalReviews) * 100) : 0;

  return {
    averageRating,
    totalReviews,
    breakdown,
    recommendedPercent,
  };
}

/**
 * Checks if a user has purchased the product and is eligible to review.
 */
export async function checkUserPurchaseEligibility(idOrSlug, { userId = null, email = '' } = {}) {
  const product = await resolveProduct(idOrSlug);
  if (!product) {
    return { eligible: false, reason: 'not_found', message: 'Product not found.' };
  }

  const cleanEmail = email ? String(email).trim().toLowerCase() : '';

  if (!userId && !cleanEmail) {
    return {
      eligible: false,
      reason: 'login_required',
      message: 'Please sign in to write a review. Reviews are exclusive to verified buyers.',
      product: { _id: product._id, title: product.title, slug: product.slug },
    };
  }

  const orConditions = [];
  if (userId && mongoose.isValidObjectId(userId)) {
    orConditions.push({ user: new mongoose.Types.ObjectId(userId) });
  }
  if (cleanEmail) {
    orConditions.push({ customerEmail: cleanEmail });
  }

  if (!orConditions.length) {
    return {
      eligible: false,
      reason: 'login_required',
      message: 'Please sign in to write a review.',
      product: { _id: product._id, title: product.title, slug: product.slug },
    };
  }

  // Find an order containing this product that wasn't cancelled or failed
  const order = await Order.findOne({
    $or: orConditions,
    $and: [
      {
        $or: [
          { 'items.product': product._id },
          { 'items.title': product.title },
        ],
      },
      { status: { $ne: 'cancelled' } },
      { paymentStatus: { $ne: 'failed' } },
    ],
  }).lean();

  if (!order) {
    return {
      eligible: false,
      reason: 'not_purchased',
      message: 'Only verified buyers who have purchased this product can leave a review.',
      product: { _id: product._id, title: product.title, slug: product.slug },
    };
  }

  // Check if user already reviewed
  const reviewQuery = { product: product._id };
  const userOrEmail = [];
  if (userId && mongoose.isValidObjectId(userId)) {
    userOrEmail.push({ user: new mongoose.Types.ObjectId(userId) });
  }
  if (cleanEmail) {
    userOrEmail.push({ customerEmail: cleanEmail });
  }
  if (userOrEmail.length) {
    reviewQuery.$or = userOrEmail;
  }

  const existing = await Review.findOne(reviewQuery).lean();
  if (existing) {
    return {
      eligible: false,
      alreadyReviewed: true,
      existingReview: existing,
      reason: 'already_reviewed',
      message: 'You have already reviewed this product. Thank you for your feedback!',
      product: { _id: product._id, title: product.title, slug: product.slug },
    };
  }

  return {
    eligible: true,
    orderNumber: order.orderNumber,
    product: { _id: product._id, title: product.title, slug: product.slug },
  };
}

/**
 * Creates a new customer review and recalculates product ratings.
 * Strictly verifies that the customer has purchased this product.
 */
export async function createReview({
  idOrSlug,
  userId = null,
  customerName,
  customerEmail = '',
  rating,
  title = '',
  comment,
}) {
  const product = await resolveProduct(idOrSlug);
  if (!product) {
    const error = new Error('Product not found');
    error.status = 404;
    throw error;
  }

  const numericRating = Number(rating);
  if (isNaN(numericRating) || numericRating < 1 || numericRating > 5) {
    const error = new Error('Rating must be between 1 and 5');
    error.status = 400;
    throw error;
  }

  if (!customerName || !customerName.trim()) {
    const error = new Error('Name is required');
    error.status = 400;
    throw error;
  }

  if (!comment || !comment.trim()) {
    const error = new Error('Review comment is required');
    error.status = 400;
    throw error;
  }

  // Strict Buyer Verification: Must have purchased the product
  const eligibility = await checkUserPurchaseEligibility(product._id, {
    userId,
    email: customerEmail,
  });

  if (!eligibility.eligible) {
    const error = new Error(
      eligibility.message || 'Only verified buyers who have purchased this product can leave a review.'
    );
    error.status = 403;
    error.reason = eligibility.reason;
    throw error;
  }

  const review = await Review.create({
    product: product._id,
    user: userId || null,
    customerName: customerName.trim(),
    customerEmail: customerEmail ? customerEmail.trim().toLowerCase() : '',
    rating: numericRating,
    title: title ? title.trim() : '',
    comment: comment.trim(),
    status: 'published',
    isVerifiedPurchase: true,
  });

  await syncProductRatingStats(product._id);
  const stats = await getProductReviewStats(product._id);

  return {
    review,
    stats,
  };
}

/**
 * Lists published reviews for a product with pagination.
 */
export async function getReviewsForProduct(idOrSlug, { page = 1, limit = 10, star = null } = {}) {
  const product = await resolveProduct(idOrSlug);
  if (!product) {
    return {
      reviews: [],
      stats: { averageRating: 0, totalReviews: 0, breakdown: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 }, recommendedPercent: 0 },
      page: 1,
      totalPages: 0,
      totalCount: 0,
    };
  }

  const query = { product: product._id, status: 'published' };
  if (star && !isNaN(Number(star))) {
    query.rating = Number(star);
  }

  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.min(50, Math.max(1, parseInt(limit, 10) || 10));
  const skip = (pageNum - 1) * limitNum;

  const [reviews, totalCount, stats] = await Promise.all([
    Review.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .lean(),
    Review.countDocuments(query),
    getProductReviewStats(product._id),
  ]);

  return {
    reviews,
    stats,
    page: pageNum,
    totalPages: Math.ceil(totalCount / limitNum) || 1,
    totalCount,
    product: {
      _id: product._id,
      title: product.title,
      slug: product.slug,
      image: product.images?.[0]?.url || product.image || '/images/product-1.jpg',
    },
  };
}

/**
 * Admin list with filters & pagination.
 */
export async function getAdminReviews({
  page = 1,
  limit = 20,
  status,
  rating,
  search,
  productId,
} = {}) {
  const query = {};

  if (status && status !== 'All Status') {
    query.status = status.toLowerCase();
  }

  if (rating && rating !== 'All Ratings') {
    const starMatch = rating.match(/(\d+)/);
    if (starMatch) query.rating = Number(starMatch[1]);
  }

  if (productId && mongoose.isValidObjectId(productId)) {
    query.product = productId;
  }

  if (search && search.trim()) {
    const s = search.trim();
    query.$or = [
      { customerName: { $regex: s, $options: 'i' } },
      { customerEmail: { $regex: s, $options: 'i' } },
      { title: { $regex: s, $options: 'i' } },
      { comment: { $regex: s, $options: 'i' } },
    ];
  }

  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
  const skip = (pageNum - 1) * limitNum;

  const [reviews, totalCount] = await Promise.all([
    Review.find(query)
      .populate('product', 'title slug sku images price')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .lean(),
    Review.countDocuments(query),
  ]);

  return {
    reviews,
    page: pageNum,
    totalPages: Math.ceil(totalCount / limitNum) || 1,
    totalCount,
  };
}

/** Public statistics come from published reviews. Stored historical fields are preserved. */
export async function withPublishedReviewStats(products) {
  if (!products.length) return [];
  const rows = await Review.aggregate([
    { $match: { product: { $in: products.map((p) => p._id) }, status: 'published' } },
    { $group: { _id: '$product', rating: { $avg: '$rating' }, reviewCount: { $sum: 1 } } },
  ]);
  const byProduct = new Map(rows.map((row) => [String(row._id), row]));
  return products.map((product) => {
    const data = product.toObject ? product.toObject() : product;
    const stats = byProduct.get(String(data._id));
    return { ...data, rating: stats ? Math.round(stats.rating * 10) / 10 : 0, reviewCount: stats?.reviewCount || 0 };
  });
}
