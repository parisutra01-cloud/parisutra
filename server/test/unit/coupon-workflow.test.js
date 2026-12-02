import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCouponDiscount,
  applyDiscountToTotals,
  assessCouponEligibility,
  normalizeCouponCode,
  parseCouponValidateBody,
  parseAdminCouponInput,
} from '../../src/utils/couponInput.js';

describe('Coupon Workflow: Code Normalization & Input Validation', () => {
  test('normalizes codes to trimmed uppercase with no internal whitespace', () => {
    assert.equal(normalizeCouponCode('  parisutra 10  '), 'PARISUTRA10');
    assert.equal(normalizeCouponCode('welcome_2026'), 'WELCOME_2026');
    assert.equal(normalizeCouponCode('SAVE-50'), 'SAVE-50');
    assert.equal(normalizeCouponCode(null), '');
  });

  test('validates public coupon validation payload', () => {
    const valid = parseCouponValidateBody({ code: 'SAVE10', subtotal: 1500 });
    assert.equal(valid.error, undefined);
    assert.equal(valid.data.code, 'SAVE10');
    assert.equal(valid.data.subtotal, 1500);

    const missing = parseCouponValidateBody({ code: '', subtotal: 100 });
    assert.ok(missing.error);

    const badSubtotal = parseCouponValidateBody({ code: 'SAVE10', subtotal: -50 });
    assert.ok(badSubtotal.error);
  });
});

describe('Coupon Workflow: Discount Math & Calculations', () => {
  test('percentage coupon calculates correct discount and respects cap', () => {
    // 20% on ₹1,000 = ₹200
    const res1 = computeCouponDiscount({
      type: 'percent',
      value: 20,
      subtotal: 1000,
    });
    assert.equal(res1.discount, 200);

    // 20% on ₹5,000 capped at ₹500
    const res2 = computeCouponDiscount({
      type: 'percent',
      value: 20,
      maxDiscount: 500,
      subtotal: 5000,
    });
    assert.equal(res2.discount, 500);

    // 100% discount on ₹500 = ₹500 (cannot exceed subtotal)
    const res3 = computeCouponDiscount({
      type: 'percent',
      value: 100,
      subtotal: 500,
    });
    assert.equal(res3.discount, 500);
  });

  test('fixed coupon applies flat reduction and never exceeds subtotal', () => {
    // Flat ₹250 on ₹1,000 = ₹250
    const res1 = computeCouponDiscount({
      type: 'fixed',
      value: 250,
      subtotal: 1000,
    });
    assert.equal(res1.discount, 250);

    // Flat ₹500 on ₹300 order = ₹300 (capped at subtotal)
    const res2 = computeCouponDiscount({
      type: 'fixed',
      value: 500,
      subtotal: 300,
    });
    assert.equal(res2.discount, 300);
  });

  test('applyDiscountToTotals correctly applies discount and keeps shipping intact', () => {
    // Subtotal: 1,500, Shipping: 0 (free above 999), Discount: 200 => Total: 1,300
    const totals1 = applyDiscountToTotals({
      subtotal: 1500,
      shipping: 0,
      discount: 200,
    });
    assert.deepEqual(totals1, {
      subtotal: 1500,
      shipping: 0,
      discount: 200,
      total: 1300,
    });

    // Subtotal: 500, Shipping: 99, Discount: 100 => Total: 499
    const totals2 = applyDiscountToTotals({
      subtotal: 500,
      shipping: 99,
      discount: 100,
    });
    assert.deepEqual(totals2, {
      subtotal: 500,
      shipping: 99,
      discount: 100,
      total: 499,
    });
  });
});

describe('Coupon Workflow: Eligibility & Restriction Rules', () => {
  const baseCoupon = {
    code: 'FESTIVE10',
    type: 'percent',
    value: 10,
    minSubtotal: 1000,
    isActive: true,
    maxUses: 100,
    usageCount: 10,
    maxUsesPerUser: 1,
  };

  test('rejects inactive coupon', () => {
    const res = assessCouponEligibility({ ...baseCoupon, isActive: false }, { subtotal: 1500 });
    assert.equal(res.ok, false);
    assert.match(res.message, /not available/i);
  });

  test('enforces minimum subtotal threshold', () => {
    const res = assessCouponEligibility(baseCoupon, { subtotal: 800 });
    assert.equal(res.ok, false);
    assert.match(res.message, /minimum order of ₹1000/i);

    const valid = assessCouponEligibility(baseCoupon, { subtotal: 1200 });
    assert.equal(valid.ok, true);
    assert.equal(valid.discount, 120);
  });

  test('enforces start date and expiration date windows', () => {
    const futureDate = new Date(Date.now() + 86400000 * 5); // 5 days from now
    const pastDate = new Date(Date.now() - 86400000 * 5); // 5 days ago

    // Starts in future
    const upcoming = assessCouponEligibility({ ...baseCoupon, startsAt: futureDate }, { subtotal: 1500 });
    assert.equal(upcoming.ok, false);
    assert.match(upcoming.message, /not active yet/i);

    // Ended in past
    const expired = assessCouponEligibility({ ...baseCoupon, endsAt: pastDate }, { subtotal: 1500 });
    assert.equal(expired.ok, false);
    assert.match(expired.message, /expired/i);
  });

  test('enforces global maxUses limit', () => {
    const exhausted = assessCouponEligibility({ ...baseCoupon, maxUses: 50, usageCount: 50 }, { subtotal: 1500 });
    assert.equal(exhausted.ok, false);
    assert.match(exhausted.message, /usage limit/i);
  });

  test('counts in-flight reservations against the strict global maxUses cap', () => {
    const full = assessCouponEligibility({ ...baseCoupon, maxUses: 50, usageCount: 49, reservedUses: 1 }, { subtotal: 1500 });
    assert.equal(full.ok, false);
    assert.match(full.message, /usage limit/i);
    const available = assessCouponEligibility({ ...baseCoupon, maxUses: 50, usageCount: 48, reservedUses: 1 }, { subtotal: 1500 });
    assert.equal(available.ok, true);
  });

  test('enforces per-user maxUsesPerUser limit', () => {
    const userExceeded = assessCouponEligibility(baseCoupon, { subtotal: 1500, userUsageCount: 1 });
    assert.equal(userExceeded.ok, false);
    assert.match(userExceeded.message, /already used this coupon/i);

    const firstTimeUser = assessCouponEligibility(baseCoupon, { subtotal: 1500, userUsageCount: 0 });
    assert.equal(firstTimeUser.ok, true);
  });
});

describe('Coupon Workflow: Admin Create & Update Parsing', () => {
  test('validates correct admin coupon creation', () => {
    const parsed = parseAdminCouponInput({
      code: 'WELCOME25',
      type: 'percent',
      value: 25,
      minSubtotal: 500,
      maxDiscount: 250,
      maxUses: 1000,
      maxUsesPerUser: 1,
      isActive: true,
      description: 'Welcome discount for new customers',
    });
    assert.equal(parsed.error, undefined);
    assert.equal(parsed.data.code, 'WELCOME25');
    assert.equal(parsed.data.value, 25);
    assert.equal(parsed.data.maxDiscount, 250);
  });

  test('rejects percentage value greater than 100', () => {
    const parsed = parseAdminCouponInput({
      code: 'INVALID',
      type: 'percent',
      value: 120,
    });
    assert.match(parsed.error, /cannot exceed 100/i);
  });

  test('rejects invalid characters in coupon code', () => {
    const parsed = parseAdminCouponInput({
      code: 'SAVE 10%!',
      type: 'fixed',
      value: 100,
    });
    assert.match(parsed.error, /letters, numbers/i);
  });
});
