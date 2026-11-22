import mongoose from 'mongoose';
import { Order } from '../models/Order.js';

/**
 * Records that cash was received for a delivered cash-on-delivery order (QA-04).
 *
 * The rule is enforced by ONE conditional update. The exact stored values are in the filter:
 *   paymentMethod 'cod' AND paymentStatus 'pending' AND status 'delivered'
 * → $set paymentStatus 'paid', paidAt, paymentRecordedBy.
 * MongoDB applies it atomically to the single document, so among any number of simultaneous
 * requests exactly one matches; the others find it already paid and change nothing. The original
 * paidAt / paymentRecordedBy are never overwritten.
 *
 * Nothing from the request body is used: no amount, method or status can be supplied.
 * Returns { changed: true } for the one transition, { changed: false } if already recorded.
 */

export class OrderPaymentError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Why an order that didn't match the filter can't be recorded (null = already recorded, idempotent). */
function ineligibility(order) {
  if (order.paymentMethod !== 'cod') {
    return new OrderPaymentError(409, 'Only cash-on-delivery orders can be recorded as paid here.', 'NOT_COD');
  }
  if (order.paymentStatus === 'paid') return null;
  if (order.paymentStatus !== 'pending') {
    return new OrderPaymentError(409, `This order's payment is marked ${order.paymentStatus ?? 'unknown'}, so cash can't be recorded for it.`, 'PAYMENT_NOT_PENDING');
  }
  if (order.status === 'cancelled') {
    return new OrderPaymentError(409, 'This order is cancelled, so no payment can be recorded.', 'ORDER_CANCELLED');
  }
  return new OrderPaymentError(409, 'Cash can only be recorded once the order is delivered. Mark the order as delivered first.', 'NOT_DELIVERED');
}

export async function recordCodPayment({ orderId, adminId, now = new Date() }) {
  if (!mongoose.isValidObjectId(orderId)) throw new OrderPaymentError(400, 'Invalid order id', 'INVALID_ID');
  if (!adminId) throw new OrderPaymentError(401, 'Your session is no longer valid. Please sign in again.', 'NO_ADMIN');

  const updated = await Order.findOneAndUpdate(
    { _id: orderId, paymentMethod: 'cod', paymentStatus: 'pending', status: 'delivered' },
    { $set: { paymentStatus: 'paid', paidAt: now, paymentRecordedBy: adminId } },
    { new: true, projection: { _id: 1 } }
  ).lean();
  if (updated) {
    console.log(`[payment-audit] ${JSON.stringify({ event: 'order.cod_payment_recorded', orderId: String(orderId), adminId: String(adminId), at: now.toISOString() })}`);
    return { changed: true };
  }

  const current = await Order.findById(orderId).select('paymentMethod paymentStatus status').lean();
  if (!current) throw new OrderPaymentError(404, 'Order not found', 'NOT_FOUND');
  const reason = ineligibility(current);
  if (reason) throw reason;
  return { changed: false };
}
