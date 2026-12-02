/**
 * Coupon rules (percent + fixed). No database, Express, or payment-provider imports.
 *
 * Discount applies to merchandise subtotal only. Shipping is still computed from the
 * pre-discount subtotal (₹99 under ₹999, else free). Total = subtotal - discount + shipping.
 * One coupon per order; no stacking.
 */

export const COUPON_TYPES = Object.freeze(['percent', 'fixed']);
export const COUPON_CODE_MAX = 32;
export const COUPON_DESC_MAX = 200;
export const COUPON_VALUE_MAX_PERCENT = 100;
export const COUPON_VALUE_MAX_FIXED = 10_000_000;
export const COUPON_PAGE_MAX = 100_000;
export const COUPON_LIMIT_DEFAULT = 20;
export const COUPON_LIMIT_MAX = 100;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

export function normalizeCouponCode(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function roundMoney(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/**
 * Pure discount math. Does not check expiry or usage limits.
 * @returns {{ discount: number, error?: string }}
 */
export function computeCouponDiscount({ type, value, maxDiscount, subtotal }) {
  const sub = roundMoney(subtotal);
  if (!(sub > 0)) return { discount: 0, error: 'Cart subtotal must be greater than 0' };
  if (type === 'percent') {
    const pct = Number(value);
    if (!Number.isFinite(pct) || pct <= 0 || pct > COUPON_VALUE_MAX_PERCENT) {
      return { discount: 0, error: 'Percent value must be between 0 and 100' };
    }
    let discount = roundMoney((sub * pct) / 100);
    if (typeof maxDiscount === 'number' && Number.isFinite(maxDiscount) && maxDiscount >= 0) {
      discount = Math.min(discount, roundMoney(maxDiscount));
    }
    discount = Math.min(discount, sub);
    return { discount };
  }
  if (type === 'fixed') {
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount <= 0) {
      return { discount: 0, error: 'Fixed discount must be greater than 0' };
    }
    return { discount: Math.min(roundMoney(amount), sub) };
  }
  return { discount: 0, error: 'Coupon type must be percent or fixed' };
}

export function applyDiscountToTotals({ subtotal, shipping, discount }) {
  const sub = roundMoney(subtotal);
  const ship = roundMoney(shipping);
  const off = Math.min(Math.max(0, roundMoney(discount)), sub);
  return {
    subtotal: sub,
    shipping: ship,
    discount: off,
    total: roundMoney(sub - off + ship),
  };
}

/**
 * Eligibility for an already-loaded coupon document-like object.
 * userUsageCount: how many times this user has redeemed it (0 if guest/unknown).
 */
export function assessCouponEligibility(coupon, { subtotal, now = new Date(), userUsageCount = 0 } = {}) {
  if (!coupon || coupon.isActive === false) {
    return { ok: false, message: 'This coupon is not available' };
  }
  const when = now instanceof Date ? now : new Date(now);
  if (coupon.startsAt && when < new Date(coupon.startsAt)) {
    return { ok: false, message: 'This coupon is not active yet' };
  }
  if (coupon.endsAt && when > new Date(coupon.endsAt)) {
    return { ok: false, message: 'This coupon has expired' };
  }
  if (typeof coupon.maxUses === 'number' && coupon.maxUses >= 0
    && (coupon.usageCount || 0) + (coupon.reservedUses || 0) >= coupon.maxUses) {
    return { ok: false, message: 'This coupon has reached its usage limit' };
  }
  if (typeof coupon.maxUsesPerUser === 'number' && coupon.maxUsesPerUser >= 0
    && userUsageCount >= coupon.maxUsesPerUser) {
    return { ok: false, message: 'You have already used this coupon the maximum number of times' };
  }
  const minSub = typeof coupon.minSubtotal === 'number' ? coupon.minSubtotal : 0;
  if (roundMoney(subtotal) < minSub) {
    return { ok: false, message: `Minimum order of ₹${minSub} required for this coupon` };
  }
  const math = computeCouponDiscount({
    type: coupon.type,
    value: coupon.value,
    maxDiscount: coupon.maxDiscount,
    subtotal,
  });
  if (math.error) return { ok: false, message: math.error };
  if (!(math.discount > 0)) return { ok: false, message: 'This coupon does not reduce the order total' };
  return { ok: true, discount: math.discount };
}

export function parseCouponValidateBody(body) {
  if (!isPlainObject(body)) return { error: 'Request body must be a JSON object' };
  const unexpected = Object.keys(body).filter((k) => k !== 'code' && k !== 'subtotal');
  if (unexpected.length) return { error: `Unexpected field(s): ${unexpected.join(', ')}` };
  const code = normalizeCouponCode(body.code);
  if (!code) return { error: 'A coupon code is required' };
  if (code.length > COUPON_CODE_MAX) return { error: `Code must be at most ${COUPON_CODE_MAX} characters` };
  if (typeof body.subtotal !== 'number' || !Number.isFinite(body.subtotal) || body.subtotal < 0) {
    return { error: 'subtotal must be a non-negative number' };
  }
  return { data: { code, subtotal: roundMoney(body.subtotal) } };
}

function optionalDate(value, field) {
  if (value == null || value === '') return { value: undefined };
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return { error: `${field} must be a valid date` };
  return { value: d };
}

function optionalNonNegInt(value, field) {
  if (value == null || value === '') return { value: null };
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    return { error: `${field} must be a whole number ≥ 0, or null for unlimited` };
  }
  return { value };
}

/** Admin create/update allow-list. */
export function parseAdminCouponInput(body, { partial = false } = {}) {
  if (!isPlainObject(body)) return { error: 'Request body must be a JSON object' };
  const allowed = ['code', 'type', 'value', 'minSubtotal', 'maxDiscount', 'startsAt', 'endsAt', 'maxUses', 'maxUsesPerUser', 'isActive', 'description'];
  const unexpected = Object.keys(body).filter((k) => !allowed.includes(k));
  if (unexpected.length) return { error: `Unexpected field(s): ${unexpected.join(', ')}` };

  const data = {};
  if (!partial || Object.prototype.hasOwnProperty.call(body, 'code')) {
    const code = normalizeCouponCode(body.code);
    if (!code) return { error: 'A coupon code is required' };
    if (!/^[A-Z0-9_-]+$/.test(code)) return { error: 'Code may only use letters, numbers, _ and -' };
    if (code.length > COUPON_CODE_MAX) return { error: `Code must be at most ${COUPON_CODE_MAX} characters` };
    data.code = code;
  }
  if (!partial || Object.prototype.hasOwnProperty.call(body, 'type')) {
    if (!COUPON_TYPES.includes(body.type)) return { error: 'type must be percent or fixed' };
    data.type = body.type;
  }
  if (!partial || Object.prototype.hasOwnProperty.call(body, 'value')) {
    if (typeof body.value !== 'number' || !Number.isFinite(body.value) || body.value <= 0) {
      return { error: 'value must be a number greater than 0' };
    }
    data.value = body.value;
  }
  const type = data.type || body.type;
  if (type === 'percent' && data.value != null && data.value > COUPON_VALUE_MAX_PERCENT) {
    return { error: 'Percent value cannot exceed 100' };
  }
  if (type === 'fixed' && data.value != null && data.value > COUPON_VALUE_MAX_FIXED) {
    return { error: 'Fixed value is too large' };
  }

  if (Object.prototype.hasOwnProperty.call(body, 'minSubtotal')) {
    if (typeof body.minSubtotal !== 'number' || !Number.isFinite(body.minSubtotal) || body.minSubtotal < 0) {
      return { error: 'minSubtotal must be a number ≥ 0' };
    }
    data.minSubtotal = roundMoney(body.minSubtotal);
  } else if (!partial) {
    data.minSubtotal = 0;
  }

  if (Object.prototype.hasOwnProperty.call(body, 'maxDiscount')) {
    if (body.maxDiscount == null || body.maxDiscount === '') {
      data.maxDiscount = null;
    } else if (typeof body.maxDiscount !== 'number' || !Number.isFinite(body.maxDiscount) || body.maxDiscount < 0) {
      return { error: 'maxDiscount must be a number ≥ 0' };
    } else {
      data.maxDiscount = roundMoney(body.maxDiscount);
    }
  }

  if (Object.prototype.hasOwnProperty.call(body, 'startsAt')) {
    const d = optionalDate(body.startsAt, 'startsAt');
    if (d.error) return d;
    data.startsAt = d.value ?? null;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'endsAt')) {
    const d = optionalDate(body.endsAt, 'endsAt');
    if (d.error) return d;
    data.endsAt = d.value ?? null;
  }

  if (Object.prototype.hasOwnProperty.call(body, 'maxUses')) {
    const n = optionalNonNegInt(body.maxUses, 'maxUses');
    if (n.error) return n;
    data.maxUses = n.value;
  } else if (!partial) {
    data.maxUses = null;
  }

  if (Object.prototype.hasOwnProperty.call(body, 'maxUsesPerUser')) {
    const n = optionalNonNegInt(body.maxUsesPerUser, 'maxUsesPerUser');
    if (n.error) return n;
    data.maxUsesPerUser = n.value;
  } else if (!partial) {
    data.maxUsesPerUser = 1;
  }

  if (Object.prototype.hasOwnProperty.call(body, 'isActive')) {
    if (typeof body.isActive !== 'boolean') return { error: 'isActive must be true or false' };
    data.isActive = body.isActive;
  } else if (!partial) {
    data.isActive = true;
  }

  if (Object.prototype.hasOwnProperty.call(body, 'description')) {
    if (body.description == null || body.description === '') {
      data.description = '';
    } else if (typeof body.description !== 'string') {
      return { error: 'description must be text' };
    } else {
      const desc = body.description.trim().replace(/\s+/g, ' ');
      if (desc.length > COUPON_DESC_MAX) return { error: `description must be at most ${COUPON_DESC_MAX} characters` };
      data.description = desc;
    }
  }

  if (partial && !Object.keys(data).length) return { error: 'No changes' };
  if (!partial && (data.code == null || data.type == null || data.value == null)) {
    return { error: 'code, type, and value are required' };
  }
  return { data };
}

export function parseCouponListQuery(query = {}) {
  const pageRaw = query.page;
  const limitRaw = query.limit;
  const qRaw = query.q;
  const activeRaw = query.active;
  if (pageRaw !== undefined && typeof pageRaw !== 'string') return { error: 'Invalid page' };
  if (limitRaw !== undefined && typeof limitRaw !== 'string') return { error: 'Invalid limit' };
  if (qRaw !== undefined && typeof qRaw !== 'string') return { error: 'Invalid search' };
  if (activeRaw !== undefined && typeof activeRaw !== 'string') return { error: 'Invalid active filter' };

  let page = 1;
  if (pageRaw?.trim()) {
    if (!/^[1-9]\d*$/.test(pageRaw.trim())) return { error: 'Invalid page' };
    page = Math.min(COUPON_PAGE_MAX, Number(pageRaw.trim()));
  }
  let limit = COUPON_LIMIT_DEFAULT;
  if (limitRaw?.trim()) {
    if (!/^[1-9]\d*$/.test(limitRaw.trim())) return { error: 'Invalid limit' };
    limit = Math.min(COUPON_LIMIT_MAX, Number(limitRaw.trim()));
  }
  const filter = {};
  if (activeRaw === 'true') filter.isActive = true;
  else if (activeRaw === 'false') filter.isActive = false;
  else if (activeRaw && activeRaw !== 'all') return { error: 'Invalid active filter' };

  const q = (qRaw || '').trim();
  if (q) {
    filter.code = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  }
  return { page, limit, skip: (page - 1) * limit, filter };
}

export function toPublicCouponPreview(coupon, discount) {
  return {
    code: coupon.code,
    type: coupon.type,
    value: coupon.value,
    discount,
    description: coupon.description || '',
  };
}

export function toAdminCoupon(doc) {
  if (!doc) return null;
  return {
    id: String(doc._id),
    code: doc.code,
    type: doc.type,
    value: doc.value,
    minSubtotal: doc.minSubtotal ?? 0,
    maxDiscount: doc.maxDiscount ?? null,
    startsAt: doc.startsAt ?? null,
    endsAt: doc.endsAt ?? null,
    maxUses: doc.maxUses ?? null,
    maxUsesPerUser: doc.maxUsesPerUser ?? null,
    usageCount: doc.usageCount || 0,
    reservedUses: doc.reservedUses || 0,
    isActive: Boolean(doc.isActive),
    description: doc.description || '',
    createdAt: doc.createdAt ?? null,
    updatedAt: doc.updatedAt ?? null,
  };
}
