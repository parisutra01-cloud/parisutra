import express from 'express';
import { Review } from '../models/Review.js';
import { authRequired, adminRequired, authOptional, attachUser } from '../middleware/auth.js';
import {
  createReview,
  getReviewsForProduct,
  getAdminReviews,
  syncProductRatingStats,
  checkUserPurchaseEligibility,
} from '../services/reviewService.js';

const router = express.Router({ mergeParams: true });

/**
 * Public: Get reviews and rating statistics for a product.
 * Accepts either productId (ObjectId) or product slug.
 */
router.get('/product/:idOrSlug', async (req, res, next) => {
  try {
    const { idOrSlug } = req.params;
    const { page, limit, star } = req.query;
    const result = await getReviewsForProduct(idOrSlug, { page, limit, star });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * Public / Authenticated: Check if current visitor has purchased this product and can write a review.
 */
router.get('/product/:idOrSlug/can-review', authOptional, attachUser, async (req, res, next) => {
  try {
    const { idOrSlug } = req.params;
    const email = req.query.email || req.user?.email || '';
    const userId = req.userId || req.user?._id || null;
    const result = await checkUserPurchaseEligibility(idOrSlug, { userId, email });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * Public: Alternative endpoint for nested mount /api/products/:productId/reviews
 */
router.get('/', async (req, res, next) => {
  try {
    const idOrSlug = req.params.productId || req.query.productId;
    if (!idOrSlug) {
      return res.status(400).json({ message: 'Product ID is required' });
    }
    const { page, limit, star } = req.query;
    const result = await getReviewsForProduct(idOrSlug, { page, limit, star });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * Public / Authenticated: Submit a review for a product.
 */
router.post('/product/:idOrSlug', authOptional, attachUser, async (req, res, next) => {
  try {
    const { idOrSlug } = req.params;
    const { rating, title, comment } = req.body;
    let { customerName, customerEmail } = req.body;

    if (req.user) {
      customerName = customerName || req.user.name;
      customerEmail = customerEmail || req.user.email;
    }

    const result = await createReview({
      idOrSlug,
      userId: req.userId || null,
      customerName,
      customerEmail,
      rating,
      title,
      comment,
    });

    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * Nested POST handler for /api/products/:productId/reviews
 */
router.post('/', authOptional, attachUser, async (req, res, next) => {
  try {
    const idOrSlug = req.params.productId || req.body.productId;
    if (!idOrSlug) {
      return res.status(400).json({ message: 'Product ID is required' });
    }
    const { rating, title, comment } = req.body;
    let { customerName, customerEmail } = req.body;

    if (req.user) {
      customerName = customerName || req.user.name;
      customerEmail = customerEmail || req.user.email;
    }

    const result = await createReview({
      idOrSlug,
      userId: req.userId || null,
      customerName,
      customerEmail,
      rating,
      title,
      comment,
    });

    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * Admin: List all customer reviews with filters.
 */
router.get('/admin', authRequired, adminRequired, async (req, res, next) => {
  try {
    const { page, limit, status, rating, search, productId } = req.query;
    const result = await getAdminReviews({ page, limit, status, rating, search, productId });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * Admin: Update review status (published, pending, rejected).
 */
router.patch('/admin/:id/status', authRequired, adminRequired, async (req, res, next) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!['published', 'pending', 'rejected'].includes(status)) {
      return res.status(400).json({ message: 'Invalid review status' });
    }

    const review = await Review.findByIdAndUpdate(id, { status }, { new: true }).populate(
      'product',
      'title slug sku images price'
    );

    if (!review) {
      return res.status(404).json({ message: 'Review not found' });
    }

    if (review.product?._id) {
      await syncProductRatingStats(review.product._id);
    }

    res.json({ message: `Review status updated to ${status}`, review });
  } catch (err) {
    next(err);
  }
});

/**
 * Admin: Reply to a customer review.
 */
router.post('/admin/:id/reply', authRequired, adminRequired, async (req, res, next) => {
  try {
    const { id } = req.params;
    const { text } = req.body;

    if (!text || !text.trim()) {
      return res.status(400).json({ message: 'Reply text is required' });
    }

    const review = await Review.findByIdAndUpdate(
      id,
      {
        adminReply: {
          text: text.trim(),
          repliedAt: new Date(),
        },
      },
      { new: true }
    ).populate('product', 'title slug sku images price');

    if (!review) {
      return res.status(404).json({ message: 'Review not found' });
    }

    res.json({ message: 'Reply added successfully', review });
  } catch (err) {
    next(err);
  }
});

/**
 * Admin: Delete a review.
 */
router.delete('/admin/:id', authRequired, adminRequired, async (req, res, next) => {
  try {
    const { id } = req.params;
    const review = await Review.findByIdAndDelete(id);

    if (!review) {
      return res.status(404).json({ message: 'Review not found' });
    }

    await syncProductRatingStats(review.product);
    res.json({ message: 'Review deleted successfully' });
  } catch (err) {
    next(err);
  }
});

export default router;
