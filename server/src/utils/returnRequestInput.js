/**
 * Return-request rules (QA-06). No database, Express, or payment-provider imports.
 * A refund amount recorded here is an admin note. It does not transfer money.
 */

export const RETURN_STATUSES = Object.freeze(['requested', 'approved', 'rejected', 'received', 'refunded']);

/** Statuses that block a second request for the same order. A rejection does not. */
export const ACTIVE_RETURN_STATUSES = Object.freeze(['requested', 'approved', 'received', 'refunded']);

export const RETURN_TRANSITIONS = Object.freeze({
  requested: ['approved', 'rejected'],
  approved: ['received', 'rejected'],
  received: ['refunded'],
  rejected: [],
  refunded: [],
});

export const RETURN_REASON_MAX = 500;
export const RETURN_AMOUNT_MAX = 10_000_000;

const OBJECT_ID = /^[a-fA-F0-9]{24}$/;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

export function isActiveReturnStatus(status) {
  return ACTIVE_RETURN_STATUSES.includes(status);
}

export function canTransitionReturn(from, to) {
  return Boolean(RETURN_TRANSITIONS[from]?.includes(to));
}

/**
 * Whether this customer may open a return on this order.
 * `existing` is an active request already stored for the order, if any.
 */
export function assessReturnEligibility({ order, userId, existing }) {
  if (!order) return { ok: false, status: 404, message: 'Order not found' };
  if (!userId || String(order.user) !== String(userId)) {
    return { ok: false, status: 404, message: 'Order not found' };
  }
  if (order.status !== 'delivered') {
    return { ok: false, status: 400, message: 'A return can be requested only after the order is delivered' };
  }
  if (existing && isActiveReturnStatus(existing.status)) {
    return { ok: false, status: 409, message: 'This order already has an open return request' };
  }
  return { ok: true };
}

export function parseReturnCreate(body) {
  if (!isPlainObject(body)) return { error: 'Request body must be a JSON object' };
  const unexpected = Object.keys(body).filter((key) => key !== 'orderId' && key !== 'reason');
  if (unexpected.length) return { error: `Unexpected field(s): ${unexpected.join(', ')}` };
  if (typeof body.orderId !== 'string' || !OBJECT_ID.test(body.orderId)) {
    return { error: 'A valid order id is required' };
  }
  if (typeof body.reason !== 'string' || !body.reason.trim()) {
    return { error: 'A reason is required' };
  }
  const reason = body.reason.trim().replace(/\s+/g, ' ');
  if (reason.length > RETURN_REASON_MAX) {
    return { error: `Reason must be at most ${RETURN_REASON_MAX} characters` };
  }
  return { data: { orderId: body.orderId, reason } };
}

/**
 * Admin status change. Recording a refund is allowed only from "received",
 * requires an amount, and stores status "refunded". It does not move money.
 */
export function parseReturnAdminUpdate(body, { from, orderTotal, now = new Date() } = {}) {
  if (!isPlainObject(body)) return { error: 'Request body must be a JSON object' };
  const unexpected = Object.keys(body).filter((key) => key !== 'status' && key !== 'refundAmount');
  if (unexpected.length) return { error: `Unexpected field(s): ${unexpected.join(', ')}` };
  if (!RETURN_STATUSES.includes(body.status)) {
    return { error: 'Status must be requested, approved, rejected, received, or refunded' };
  }
  if (!canTransitionReturn(from, body.status)) {
    const allowed = RETURN_TRANSITIONS[from] || [];
    return {
      error: allowed.length
        ? `A ${from} return cannot be changed to ${body.status}. Allowed: ${allowed.join(', ')}.`
        : `A ${from} return cannot be changed.`,
    };
  }

  const update = { status: body.status };
  const stamp = {
    approved: 'approvedAt',
    rejected: 'rejectedAt',
    received: 'receivedAt',
    refunded: 'refundedAt',
  }[body.status];
  if (stamp) update[stamp] = now;

  if (body.status === 'refunded') {
    if (Object.prototype.hasOwnProperty.call(body, 'status') && body.refundAmount === undefined) {
      return { error: 'A refund amount is required to record a refund' };
    }
    const amount = body.refundAmount;
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 || amount > RETURN_AMOUNT_MAX) {
      return { error: 'Refund amount must be a number greater than 0' };
    }
    const cents = Math.round(amount * 100) / 100;
    if (typeof orderTotal === 'number' && cents > orderTotal) {
      return { error: 'Refund amount cannot be more than the order total' };
    }
    update.refundAmount = cents;
    update.refundRecordingStatus = 'recorded';
    update.refundRecordedAt = now;
  } else if (Object.prototype.hasOwnProperty.call(body, 'refundAmount')) {
    return { error: 'A refund amount is only recorded when the return is marked refunded' };
  }
  return { update };
}

export function parseReturnListQuery(query = {}) {
  const pageRaw = query.page;
  const limitRaw = query.limit;
  const statusRaw = query.status;
  if (pageRaw !== undefined && typeof pageRaw !== 'string') return { error: 'Invalid page' };
  if (limitRaw !== undefined && typeof limitRaw !== 'string') return { error: 'Invalid limit' };
  if (statusRaw !== undefined && typeof statusRaw !== 'string') return { error: 'Invalid status filter' };

  let page = 1;
  if (pageRaw && pageRaw.trim()) {
    if (!/^[1-9]\d*$/.test(pageRaw.trim())) return { error: 'Invalid page' };
    page = Math.min(100000, Number(pageRaw.trim()));
  }
  let limit = 20;
  if (limitRaw && limitRaw.trim()) {
    if (!/^[1-9]\d*$/.test(limitRaw.trim())) return { error: 'Invalid limit' };
    limit = Math.min(100, Number(limitRaw.trim()));
  }
  const filter = {};
  if (statusRaw && statusRaw.trim() && statusRaw.trim() !== 'all') {
    if (!RETURN_STATUSES.includes(statusRaw.trim())) return { error: 'Invalid status filter' };
    filter.status = statusRaw.trim();
  }
  return { page, limit, skip: (page - 1) * limit, filter };
}
