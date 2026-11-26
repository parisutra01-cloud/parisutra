import mongoose from 'mongoose';
import { Order } from '../models/Order.js';
import { ReturnRequest } from '../models/ReturnRequest.js';
import { ACTIVE_RETURN_STATUSES, assessReturnEligibility } from '../utils/returnRequestInput.js';

export class ReturnRequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const ORDER_FIELDS = 'user status orderNumber customerName total';

export async function findActiveReturn(orderId) {
  return ReturnRequest.findOne({ order: orderId, status: { $in: ACTIVE_RETURN_STATUSES } });
}

export async function createReturnRequest({ userId, orderId, reason }) {
  if (!mongoose.isValidObjectId(orderId)) throw new ReturnRequestError(400, 'A valid order id is required');
  const order = await Order.findById(orderId).select(ORDER_FIELDS);
  const existing = await findActiveReturn(orderId);
  const decision = assessReturnEligibility({ order, userId, existing });
  if (!decision.ok) throw new ReturnRequestError(decision.status, decision.message);
  try {
    return await ReturnRequest.create({
      order: order._id,
      user: userId,
      reason,
      status: 'requested',
      requestedAt: new Date(),
    });
  } catch (err) {
    if (err?.code === 11000) {
      throw new ReturnRequestError(409, 'This order already has an open return request');
    }
    throw err;
  }
}

export async function latestReturnForCustomer(userId, orderId) {
  if (!mongoose.isValidObjectId(orderId)) throw new ReturnRequestError(400, 'A valid order id is required');
  const order = await Order.findById(orderId).select('user');
  if (!order || String(order.user) !== String(userId)) throw new ReturnRequestError(404, 'Order not found');
  return ReturnRequest.findOne({ order: orderId, user: userId }).sort({ createdAt: -1 });
}
