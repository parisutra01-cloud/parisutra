import { asyncRouter } from '../utils/asyncRouter.js';
import { authRequired, adminRequired } from '../middleware/auth.js';
import { Coupon } from '../models/Coupon.js';
import { CouponError, resolveCouponDiscount } from '../services/couponService.js';
import {
  parseAdminCouponInput,
  parseCouponListQuery,
  parseCouponValidateBody,
  toAdminCoupon,
} from '../utils/couponInput.js';
import mongoose from 'mongoose';
import { shippingForSubtotal } from '../services/shipping.js';

const router = asyncRouter();

function bad(res, message) {
  return res.status(400).json({ message });
}

function fail(res, next, err) {
  if (err instanceof CouponError) return res.status(err.status).json({ message: err.message });
  return next(err);
}

/**
 * Preview a coupon against a cart subtotal (cart + checkout). Public.
 * Per-user usage limits are enforced again at payment prepare (authenticated).
 */
router.post('/validate', async (req, res, next) => {
  const parsed = parseCouponValidateBody(req.body);
  if (parsed.error) return bad(res, parsed.error);
  try {
    const shipping = await shippingForSubtotal(parsed.data.subtotal);
    const applied = await resolveCouponDiscount({
      code: parsed.data.code,
      subtotal: parsed.data.subtotal,
      shipping,
      userId: null,
    });
    res.json({
      coupon: applied.preview,
      subtotal: applied.subtotal,
      shipping: applied.shipping,
      discount: applied.discount,
      total: applied.total,
    });
  } catch (err) {
    fail(res, next, err);
  }
});

router.get('/', authRequired, adminRequired, async (req, res) => {
  const parsed = parseCouponListQuery(req.query);
  if (parsed.error) return bad(res, parsed.error);
  const [rows, total] = await Promise.all([
    Coupon.find(parsed.filter).sort({ createdAt: -1, _id: -1 }).skip(parsed.skip).limit(parsed.limit),
    Coupon.countDocuments(parsed.filter),
  ]);
  res.json({
    coupons: rows.map(toAdminCoupon),
    pagination: {
      page: parsed.page,
      limit: parsed.limit,
      total,
      pages: Math.max(1, Math.ceil(total / parsed.limit)),
    },
  });
});

router.post('/', authRequired, adminRequired, async (req, res, next) => {
  const parsed = parseAdminCouponInput(req.body);
  if (parsed.error) return bad(res, parsed.error);
  try {
    const coupon = await Coupon.create(parsed.data);
    res.status(201).json({ coupon: toAdminCoupon(coupon) });
  } catch (err) {
    if (err?.code === 11000) return res.status(409).json({ message: 'A coupon with this code already exists' });
    return next(err);
  }
});

router.patch('/:id', authRequired, adminRequired, async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.id)) return bad(res, 'Invalid id');
  const parsed = parseAdminCouponInput(req.body, { partial: true });
  if (parsed.error) return bad(res, parsed.error);
  try {
    const coupon = await Coupon.findByIdAndUpdate(req.params.id, { $set: parsed.data }, { new: true, runValidators: true });
    if (!coupon) return res.status(404).json({ message: 'Coupon not found' });
    res.json({ coupon: toAdminCoupon(coupon) });
  } catch (err) {
    if (err?.code === 11000) return res.status(409).json({ message: 'A coupon with this code already exists' });
    return next(err);
  }
});

router.delete('/:id', authRequired, adminRequired, async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.id)) return bad(res, 'Invalid id');
  const coupon = await Coupon.findByIdAndUpdate(req.params.id, { $set: { isActive: false } }, { new: true });
  if (!coupon) return res.status(404).json({ message: 'Coupon not found' });
  res.json({ coupon: toAdminCoupon(coupon), message: 'Coupon deactivated' });
});

export default router;
