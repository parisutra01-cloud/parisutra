/**
 * Review Input Validation & Formatting Utilities
 */

export function validateReviewInput({ rating, customerName, comment, title }) {
  const errors = {};

  const numRating = Number(rating);
  if (!rating || isNaN(numRating) || numRating < 1 || numRating > 5) {
    errors.rating = 'Rating must be an integer between 1 and 5';
  }

  if (!customerName || typeof customerName !== 'string' || !customerName.trim()) {
    errors.customerName = 'Your name is required';
  } else if (customerName.trim().length > 100) {
    errors.customerName = 'Name must be 100 characters or fewer';
  }

  if (!comment || typeof comment !== 'string' || !comment.trim()) {
    errors.comment = 'Review comment is required';
  } else if (comment.trim().length < 5) {
    errors.comment = 'Review comment must be at least 5 characters long';
  } else if (comment.trim().length > 2000) {
    errors.comment = 'Review comment must be 2000 characters or fewer';
  }

  if (title && typeof title === 'string' && title.trim().length > 200) {
    errors.title = 'Title must be 200 characters or fewer';
  }

  const isValid = Object.keys(errors).length === 0;

  return {
    isValid,
    errors,
    data: isValid
      ? {
          rating: Math.round(numRating),
          customerName: customerName.trim(),
          comment: comment.trim(),
          title: title ? title.trim() : '',
        }
      : null,
  };
}

/**
 * Calculates rating distribution and average score from an array of ratings.
 */
export function calculateRatingStats(ratings = []) {
  const breakdown = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  if (!ratings.length) {
    return {
      averageRating: 4.8,
      totalReviews: 0,
      breakdown,
      recommendedPercent: 100,
    };
  }

  let sum = 0;
  let recommendedCount = 0;

  for (const r of ratings) {
    const star = Math.min(5, Math.max(1, Math.round(Number(r) || 5)));
    breakdown[star] = (breakdown[star] || 0) + 1;
    sum += star;
    if (star >= 4) recommendedCount += 1;
  }

  const totalReviews = ratings.length;
  const averageRating = Math.round((sum / totalReviews) * 10) / 10;
  const recommendedPercent = Math.round((recommendedCount / totalReviews) * 100);

  return {
    averageRating,
    totalReviews,
    breakdown,
    recommendedPercent,
  };
}

/**
 * Evaluates whether an order qualifies as a valid purchase for a given product.
 */
export function verifyOrderProductMatch(order, productId, productTitle) {
  if (!order || typeof order !== 'object') {
    return { verified: false, reason: 'order_missing' };
  }

  if (order.status === 'cancelled') {
    return { verified: false, reason: 'order_cancelled' };
  }

  if (order.paymentStatus === 'failed') {
    return { verified: false, reason: 'payment_failed' };
  }

  const items = Array.isArray(order.items) ? order.items : [];
  const hasProduct = items.some((item) => {
    const itemProdId = item?.product?._id || item?.product;
    if (productId && String(itemProdId) === String(productId)) return true;
    if (productTitle && item?.title && item.title.trim().toLowerCase() === productTitle.trim().toLowerCase()) return true;
    return false;
  });

  if (!hasProduct) {
    return { verified: false, reason: 'product_not_in_order' };
  }

  return { verified: true, orderNumber: order.orderNumber };
}
