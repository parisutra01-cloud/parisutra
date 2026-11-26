import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { validateReviewInput, calculateRatingStats, verifyOrderProductMatch } from '../../src/utils/reviewInput.js';

describe('Product Reviews: Input Validation', () => {
  test('validates correct review payload', () => {
    const input = {
      rating: 5,
      customerName: 'Ananya Sharma',
      title: 'Stunning bridal latkan',
      comment: 'The pearls and craftsmanship exceeded my expectations!',
    };
    const res = validateReviewInput(input);
    assert.equal(res.isValid, true);
    assert.equal(res.data.rating, 5);
    assert.equal(res.data.customerName, 'Ananya Sharma');
    assert.equal(res.data.title, 'Stunning bridal latkan');
    assert.equal(res.data.comment, 'The pearls and craftsmanship exceeded my expectations!');
  });

  test('rejects missing rating, name, or comment', () => {
    const res = validateReviewInput({
      rating: null,
      customerName: '',
      comment: '',
    });
    assert.equal(res.isValid, false);
    assert.ok(res.errors.rating);
    assert.ok(res.errors.customerName);
    assert.ok(res.errors.comment);
  });

  test('rejects out of bounds rating (e.g. 0 or 6)', () => {
    const res0 = validateReviewInput({ rating: 0, customerName: 'A', comment: 'Valid comment' });
    assert.equal(res0.isValid, false);
    assert.ok(res0.errors.rating);

    const res6 = validateReviewInput({ rating: 6, customerName: 'A', comment: 'Valid comment' });
    assert.equal(res6.isValid, false);
    assert.ok(res6.errors.rating);
  });

  test('enforces minimum comment length', () => {
    const short = validateReviewInput({ rating: 4, customerName: 'Riya', comment: 'Hi' });
    assert.equal(short.isValid, false);
    assert.ok(short.errors.comment);
  });
});

describe('Product Reviews: Rating Stats & Breakdown', () => {
  test('computes average rating and star breakdown accurately', () => {
    // 3 reviews of 5 stars, 1 review of 4 stars
    const stats = calculateRatingStats([5, 5, 5, 4]);
    assert.equal(stats.totalReviews, 4);
    assert.equal(stats.averageRating, 4.8); // 19 / 4 = 4.75 -> 4.8
    assert.equal(stats.breakdown[5], 3);
    assert.equal(stats.breakdown[4], 1);
    assert.equal(stats.breakdown[3], 0);
    assert.equal(stats.recommendedPercent, 100);
  });

  test('handles empty reviews with sensible defaults', () => {
    const emptyStats = calculateRatingStats([]);
    assert.equal(emptyStats.totalReviews, 0);
    assert.equal(emptyStats.averageRating, 4.8);
    assert.equal(emptyStats.breakdown[5], 0);
  });
});

describe('Product Reviews: Verified Buyer Purchase Requirement', () => {
  const sampleOrder = {
    orderNumber: 'ORD-2026-99',
    status: 'delivered',
    paymentStatus: 'paid',
    items: [
      { product: '6740112233445566778899aa', title: 'Bridal Latkan Trim' },
      { product: '6740112233445566778899bb', title: 'Pearl Border Lace' },
    ],
  };

  test('approves verification when customer purchased the product by ID', () => {
    const res = verifyOrderProductMatch(sampleOrder, '6740112233445566778899aa', 'Bridal Latkan Trim');
    assert.equal(res.verified, true);
    assert.equal(res.orderNumber, 'ORD-2026-99');
  });

  test('approves verification when customer purchased the product by title match', () => {
    const res = verifyOrderProductMatch(sampleOrder, 'different-id', 'Pearl Border Lace');
    assert.equal(res.verified, true);
  });

  test('rejects verification when customer never bought that product', () => {
    const res = verifyOrderProductMatch(sampleOrder, '6740112233445566778899cc', 'Zari Gota Patti');
    assert.equal(res.verified, false);
    assert.equal(res.reason, 'product_not_in_order');
  });

  test('rejects cancelled or payment-failed orders', () => {
    const cancelledOrder = { ...sampleOrder, status: 'cancelled' };
    const resCancelled = verifyOrderProductMatch(cancelledOrder, '6740112233445566778899aa');
    assert.equal(resCancelled.verified, false);
    assert.equal(resCancelled.reason, 'order_cancelled');

    const failedOrder = { ...sampleOrder, paymentStatus: 'failed' };
    const resFailed = verifyOrderProductMatch(failedOrder, '6740112233445566778899aa');
    assert.equal(resFailed.verified, false);
    assert.equal(resFailed.reason, 'payment_failed');
  });
});
