import mongoose from 'mongoose';
import { shippingForSubtotal } from '../services/shipping.js';
import { Order } from '../models/Order.js';
import { Product } from '../models/Product.js';
import { PendingStockHold } from '../models/PendingStockHold.js';
import { StockMovement } from '../models/StockMovement.js';
import { PaymentIntent } from '../models/PaymentIntent.js';
import { allocateOrderNumber, isDuplicateOrderNumberError, resyncOrderCounter } from './orderNumber.js';
import { isTransactionUnsupported } from './orderStatus.js';
import {
  SYSTEM_REASONS, StockLedgerError, buildMovement, finishNonTransactionLedger, insertMovement, ledgerHooks,
  markedStockChange, movementKey, recoverOpenLedgers, runWithOptionalTransaction,
} from './stockLedger.js';
import { recordCouponRedemption, resolveCouponDiscount } from './couponService.js';

/** Next order number from the atomic counter (see services/orderNumber.js). */
export function nextOrderNumber() {
  return allocateOrderNumber();
}

export async function buildOrderFromItems(items) {
  const lineItems = [];
  let subtotal = 0;

  for (const item of items) {
    const product = await Product.findById(item.productId);
    if (!product || !product.isActive) {
      throw new Error(`Product unavailable: ${item.productId}`);
    }
    const qty = Math.max(1, Number(item.quantity) || 1);
    let variation = null;
    if (product.variations?.length) {
      if (!item.variationId) throw new Error(`Choose a variation for ${product.title}`);
      variation = product.variations.id(item.variationId);
      if (!variation || variation.isActive === false) throw new Error(`Selected variation is unavailable for ${product.title}`);
    } else if (item.variationId) {
      throw new Error(`Selected variation is unavailable for ${product.title}`);
    }
    const availableStock = variation ? variation.stock : product.stock;
    if (product.trackStock && availableStock < qty) {
      throw new Error(`Insufficient stock for ${product.title}${variation ? ` (${variation.name})` : ''}`);
    }
    const mainImage = variation?.image || product.images?.find((i) => i.isMain)?.url || product.images?.[0]?.url;
    const attributes = [variation?.attributes?.color, variation?.attributes?.width].filter(Boolean);
    const labelParts = [...new Set([variation?.name, ...attributes].filter(Boolean))];
    lineItems.push({
      product: product._id,
      title: product.title,
      image: mainImage,
      unit: product.unit,
      price: variation ? variation.price : product.price,
      quantity: qty,
      ...(variation ? { variationId: variation._id, variationLabel: labelParts.join(' · ') || variation.name } : {}),
    });
    subtotal += (variation ? variation.price : product.price) * qty;
  }

  const shipping = await shippingForSubtotal(subtotal);
  const total = subtotal + shipping;
  return { lineItems, subtotal, shipping, discount: 0, total, coupon: null };
}

/**
 * Attach an optional coupon to a built cart. Shipping stays based on pre-discount subtotal.
 * `lockedCoupon` honors a prepare-time snapshot after payment if live re-check fails.
 */
export async function withCoupon(built, { couponCode, userId, lockedCoupon } = {}) {
  if (!couponCode && !lockedCoupon?.code) {
    return { ...built, discount: built.discount || 0, coupon: null };
  }
  const applied = await resolveCouponDiscount({
    code: couponCode || lockedCoupon?.code,
    subtotal: built.subtotal,
    shipping: built.shipping,
    userId,
    // After payment, honor the prepare-time snapshot so the charged amount still matches.
    locked: lockedCoupon?.code && lockedCoupon.discount != null ? lockedCoupon : null,
  });
  return {
    ...built,
    discount: applied.discount,
    total: applied.total,
    coupon: applied.coupon,
    couponDoc: applied.couponDoc || null,
  };
}

export async function createOrder({
  userId,
  items,
  shippingAddress,
  paymentMethod,
  customerName,
  customerEmail,
  customerPhone,
  paymentStatus = 'pending',
  razorpayOrderId,
  razorpayPaymentId,
  couponCode,
  lockedCoupon,
}) {
  if (!items?.length) throw new Error('Cart is empty');
  if (!shippingAddress?.line1 || !shippingAddress?.pincode) {
    throw new Error('Complete shipping address is required');
  }

  const built = await withCoupon(await buildOrderFromItems(items), {
    couponCode,
    userId,
    lockedCoupon,
  });
  const order = await placeReservedOrder(built.lineItems, {
    user: userId,
    customerName,
    customerEmail,
    customerPhone,
    items: built.lineItems,
    subtotal: built.subtotal,
    shipping: built.shipping,
    discount: built.discount || 0,
    coupon: built.coupon || undefined,
    total: built.total,
    paymentMethod: paymentMethod || 'cod',
    paymentStatus,
    status: 'pending',
    shippingAddress,
    razorpayOrderId,
    razorpayPaymentId,
  });

  if (built.coupon?.code && built.couponDoc?._id) {
    await recordCouponRedemption({
      couponId: built.couponDoc._id,
      code: built.coupon.code,
      userId,
      orderId: order._id,
      discount: built.discount,
    });
  }

  return order;
}

/** Finalize only an already verified payment using its immutable prepare-time snapshot. */
export async function finalizePaymentIntent(intent, { razorpayPaymentId }) {
  const existing = await Order.findOne({ paymentIntentId: intent._id });
  if (existing) return existing;
  if (!intent.lineItems?.length) throw new Error('Payment session has no price snapshot; admin reconciliation is required');
  return placeReservedOrder(intent.lineItems, {
    user: intent.user,
    customerName: intent.customerName,
    customerEmail: intent.customerEmail,
    customerPhone: intent.customerPhone,
    items: intent.lineItems,
    subtotal: intent.subtotal,
    shipping: intent.shipping,
    discount: intent.discount || 0,
    coupon: intent.coupon || undefined,
    total: intent.total,
    paymentMethod: 'razorpay',
    paymentStatus: 'paid',
    status: 'pending',
    shippingAddress: intent.shippingAddress,
    razorpayOrderId: intent.razorpayOrderId,
    razorpayPaymentId,
    paymentIntentId: intent._id,
  }, {
    requireTransaction: true,
    afterInsert: async ({ session, created }) => {
      if (intent.couponReservationStatus === 'reserved') {
        await recordCouponRedemption({
          couponId: intent.couponId,
          code: intent.couponCode,
          userId: intent.user,
          orderId: created._id,
          discount: intent.discount,
          session,
          reservation: true,
        });
      }
      const updated = await PaymentIntent.updateOne(
        { _id: intent._id, user: intent.user, status: 'pending' },
        { $set: { status: 'completed', couponReservationStatus: intent.couponReservationStatus === 'reserved' ? 'consumed' : 'none', order: created._id } },
        { session },
      );
      if (updated.modifiedCount !== 1) throw new Error('Payment session was already finalized; retry to load the order');
    },
  });
}

/** Inserts an order with a fresh number from the atomic counter (Phase 5B). */
async function insertOrder(fields, { session } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    const orderNumber = await nextOrderNumber();
    try {
      if (session) {
        const [doc] = await Order.create([{ ...fields, orderNumber }], { session });
        return doc;
      }
      return await Order.create({ ...fields, orderNumber });
    } catch (err) {
      // Only possible if the counter fell behind existing data (e.g. orders imported after it was
      // initialised): raise it above the historical maximum and take a fresh number.
      if (isDuplicateOrderNumberError(err) && attempt < 3) {
        await resyncOrderCounter();
        continue;
      }
      throw err;
    }
  }
}

/**
 * Reserves stock for one line with a single conditional update: the decrement only happens if the
 * product is still active, tracks stock and has at least `quantity` units. Field semantics match the
 * Product schema defaults (missing isActive/trackStock = true, missing stock = 0).
 * Returns { reserved: true } when stock was taken, { reserved: false } for untracked products.
 * Failures throw a plain Error (a business-rule message, returned as 400 by routes/orders.js).
 */
export async function reserveLine(productId, quantity, { session, ledger, variationId = null } = {}) {
  if (variationId) {
    const filter = {
      _id: productId,
      isActive: { $ne: false },
      trackStock: { $ne: false },
      'pendingStockLedger.idempotencyKey': { $exists: false },
      variations: { $elemMatch: { _id: variationId, isActive: { $ne: false }, stock: { $gte: quantity } } },
    };
    const options = { new: false, projection: 'variations stock title isActive trackStock' };
    if (session) options.session = session;
    const previous = await Product.findOneAndUpdate(
      filter,
      ledger
        ? markedStockChange({
          delta: -quantity,
          variationId,
          movement: { reason: ledger.reason, actorId: ledger.actorId, source: 'reserve', idempotencyKey: ledger.idempotencyKey },
          rollback: { variationId, delta: -quantity },
        })
        : { $inc: { 'variations.$.stock': -quantity } },
      options,
    );
    if (previous) {
      const previousStock = previous.variations.id(variationId)?.stock ?? 0;
      return { reserved: true, previousStock, newStock: previousStock - quantity };
    }
  } else if (!session && ledger) {
    const previous = await Product.findOneAndUpdate(
      {
        _id: productId,
        isActive: { $ne: false },
        trackStock: { $ne: false },
        stock: { $gte: quantity },
        pendingStockLedger: { $exists: false },
      },
      markedStockChange({
        delta: -quantity,
        movement: {
          reason: ledger.reason,
          actorId: ledger.actorId,
          source: 'reserve',
          idempotencyKey: ledger.idempotencyKey,
        },
        rollback: { set: { stock: { $ifNull: ['$stock', 0] } } },
      }),
      { new: false, projection: 'stock title isActive trackStock' },
    );
    if (previous) {
      const previousStock = typeof previous.stock === 'number' ? previous.stock : 0;
      return { reserved: true, previousStock, newStock: previousStock - quantity };
    }
  } else if (!variationId) {
    const options = { new: false, projection: 'stock title isActive trackStock' };
    if (session) options.session = session;
    const previous = await Product.findOneAndUpdate(
      { _id: productId, isActive: { $ne: false }, trackStock: { $ne: false }, stock: { $gte: quantity } },
      { $inc: { stock: -quantity } },
      options,
    );
    if (previous) {
      const previousStock = typeof previous.stock === 'number' ? previous.stock : 0;
      return { reserved: true, previousStock, newStock: previousStock - quantity };
    }
  }

  const productQuery = Product.findById(productId).select('title isActive trackStock variations');
  const product = session ? await productQuery.session(session) : await productQuery;
  if (!product || product.isActive === false) throw new Error(`Product unavailable: ${productId}`);
  if (variationId) {
    const variation = product.variations.id(variationId);
    if (!variation || variation.isActive === false) throw new Error(`Selected variation is unavailable for ${product.title}`);
    if (product.trackStock === false) return { reserved: false };
    throw new Error(`Insufficient stock for ${product.title} (${variation.name})`);
  }
  if (product.trackStock === false) return { reserved: false };
  throw new Error(`Insufficient stock for ${product.title}`);
}

async function recordReserveMovement(line, { scopeId, index, actorId, session }) {
  const variantKey = line.variationId ? String(line.variationId) : 'base';
  await insertMovement(buildMovement({
    product: line.productId,
    variationId: line.variationId,
    delta: -line.quantity,
    previousStock: line.previousStock,
    newStock: line.newStock,
    reason: SYSTEM_REASONS.reserve,
    actorId,
    source: 'reserve',
    idempotencyKey: line.variationId
      ? movementKey('reserve', [scopeId, line.productId, variantKey, index])
      : movementKey('reserve', [scopeId, line.productId, index]),
  }), session);
}

/**
 * Puts reserved units back once and writes the release movement only after the stock
 * update succeeds. A movement that already exists for this hold and product is not
 * applied again. A failed movement write reverses the stock update when it is not
 * inside a transaction, and does not mark the line released.
 */
async function defaultRestore(line, scopeId) {
  const variantKey = line.variationId ? String(line.variationId) : 'base';
  const key = line.variationId
    ? movementKey('release', [scopeId || 'unscoped', line.productId, variantKey])
    : movementKey('release', [scopeId || 'unscoped', line.productId]);
  await recoverOpenLedgers();
  if (await StockMovement.exists({ idempotencyKey: key })) return;

  await runWithOptionalTransaction(async (session) => {
    if (!session) {
      if (line.variationId) {
        const updated = await Product.findOneAndUpdate(
          { _id: line.productId, pendingStockLedger: { $exists: false }, variations: { $elemMatch: { _id: line.variationId } } },
          markedStockChange({
            delta: line.quantity,
            variationId: line.variationId,
            movement: { reason: SYSTEM_REASONS.release, actorId: null, source: 'release', idempotencyKey: key },
            rollback: { variationId: line.variationId, delta: line.quantity },
          }),
          { new: true, projection: 'variations' },
        ).lean();
        if (!updated) return;
        const newStock = updated.variations.find((v) => String(v._id) === String(line.variationId))?.stock ?? line.quantity;
        const movement = buildMovement({
          product: line.productId, variationId: line.variationId, delta: line.quantity,
          previousStock: newStock - line.quantity, newStock, reason: SYSTEM_REASONS.release,
          actorId: null, source: 'release', idempotencyKey: key,
        });
        await finishNonTransactionLedger({
          movement,
          rollback: { variationId: line.variationId, delta: line.quantity },
          ...ledgerHooks(line.productId, key, { variationId: line.variationId, delta: line.quantity }),
        });
        return;
      }
      const updated = await Product.findOneAndUpdate(
        { _id: line.productId, pendingStockLedger: { $exists: false } },
        markedStockChange({
          delta: line.quantity,
          movement: {
            reason: SYSTEM_REASONS.release,
            actorId: null,
            source: 'release',
            idempotencyKey: key,
          },
          rollback: { set: { stock: { $ifNull: ['$stock', 0] } } },
        }),
        { new: true, projection: 'stock' },
      ).lean();
      if (!updated) {
        const pending = await Product.exists({ _id: line.productId, 'pendingStockLedger.idempotencyKey': { $exists: true } });
        if (pending) {
          throw new StockLedgerError('Stock release is waiting for the previous stock record to finish.');
        }
        return;
      }
      const movement = buildMovement({
        product: line.productId,
        delta: line.quantity,
        previousStock: updated.stock - line.quantity,
        newStock: updated.stock,
        reason: SYSTEM_REASONS.release,
        actorId: null,
        source: 'release',
        idempotencyKey: key,
      });
      const rollback = { set: { stock: movement.previousStock } };
      await finishNonTransactionLedger({
        movement,
        rollback,
        ...ledgerHooks(line.productId, key, rollback),
      });
      return;
    }

    const previous = await Product.findOneAndUpdate(
      line.variationId
        ? { _id: line.productId, variations: { $elemMatch: { _id: line.variationId } } }
        : { _id: line.productId },
      line.variationId
        ? { $inc: { 'variations.$.stock': line.quantity } }
        : { $inc: { stock: line.quantity } },
      { session, new: false },
    );
    if (!previous) return;
    const previousStock = line.variationId
      ? (previous.variations.id(line.variationId)?.stock ?? 0)
      : (typeof previous.stock === 'number' ? previous.stock : 0);
    const newStock = previousStock + line.quantity;
    try {
      await insertMovement(buildMovement({
        product: line.productId,
        variationId: line.variationId,
        delta: line.quantity,
        previousStock,
        newStock,
        reason: SYSTEM_REASONS.release,
        actorId: null,
        source: 'release',
        idempotencyKey: key,
      }), session);
    } catch {
      throw new StockLedgerError('Nothing was saved because the movement record could not be written.');
    }
  }, {
    isTransactionUnsupported,
    startSession: () => mongoose.startSession(),
  });
}

/**
 * Puts back every held reservation exactly once. `released` is set only after the stock
 * update succeeds, so a failed restore stays retryable and a later pass does not
 * double-restore lines that already succeeded (CI-4).
 *
 * @param {Array<{ productId: unknown, quantity: number, released?: boolean, held?: boolean }>} reservations
 * @param {(line: { productId: unknown, quantity: number }) => Promise<void>} [restore]
 */
export async function releaseReservationLines(reservations, restore, context = {}) {
  const failures = [];
  const putBack = restore || (async (line) => {
    await defaultRestore(line, context.scopeId);
  });
  for (const line of [...reservations].reverse()) {
    if (line.released || line.held === false) continue;
    try {
      await putBack(line);
      line.released = true;
    } catch (err) {
      failures.push({ productId: String(line.productId), quantity: line.quantity, error: err?.message });
    }
  }
  if (failures.length) {
    console.error('[stock] RESERVATION RELEASE FAILED; restore these quantities manually:', JSON.stringify(failures));
  }
  return failures;
}

export async function releaseReservations(reservations, context) {
  return releaseReservationLines(reservations, undefined, context);
}

/** Lines cancellation can restore: stock actually held and not yet put back. */
export function reservationLines(reservations) {
  return reservations
    .filter((line) => line.held !== false && !line.released)
    .map((line) => ({ product: line.productId, ...(line.variationId ? { variationId: line.variationId } : {}), quantity: line.quantity }));
}

function reservationPayload(reservations, holdId) {
  return {
    reservedAt: new Date(),
    ...(holdId ? { holdId } : {}),
    lines: reservationLines(reservations),
  };
}

/** Finish holds left open by a crash. Linked orders are not restored again. */
export async function recoverOpenHolds() {
  await recoverOpenLedgers();
  const holds = await PendingStockHold.find({ completedAt: null });
  for (const hold of holds) {
    const linked = hold.orderId
      ? await Order.findById(hold.orderId).select('_id')
      : await Order.findOne({ 'stockReservation.holdId': hold._id }).select('_id');
    if (linked) {
      hold.orderId = linked._id;
      hold.completedAt = new Date();
      await hold.save();
      continue;
    }
    const failures = await releaseReservations(hold.lines, { scopeId: hold._id });
    hold.markModified('lines');
    if (!failures.length) hold.completedAt = new Date();
    await hold.save();
  }
}

async function reserveLines(lineItems, hooks, session) {
  const reservations = [];
  await hooks.beforeReserve?.();
  for (const line of lineItems) {
    const taken = await reserveLine(line.product, line.quantity, session ? { session, variationId: line.variationId } : { variationId: line.variationId });
    if (taken.reserved) {
      reservations.push({
        productId: line.product,
        variationId: line.variationId,
        quantity: line.quantity,
        held: true,
        released: false,
        previousStock: taken.previousStock,
        newStock: taken.newStock,
      });
    }
    await hooks.afterReserveLine?.(line);
  }
  return reservations;
}

async function placeReservedOrder(lineItems, orderFields, hooks = {}) {
  const session = await mongoose.startSession();
  try {
    let orderId;
    await session.withTransaction(async () => {
      const reservations = await reserveLines(lineItems, hooks, session);
      await hooks.beforeInsert?.({ session });
      const created = await insertOrder({
        ...orderFields,
        stockReservation: reservationPayload(reservations),
      }, { session });
      for (let index = 0; index < reservations.length; index += 1) {
        await recordReserveMovement(reservations[index], {
          scopeId: created._id,
          index,
          actorId: orderFields.user,
          session,
        });
      }
      await hooks.afterInsert?.({ session, created });
      orderId = created._id;
    });
    return Order.findById(orderId);
  } catch (err) {
    if (!isTransactionUnsupported(err) || hooks.requireTransaction) throw err;
    return placeReservedOrderCompensating(lineItems, orderFields, hooks);
  } finally {
    await session.endSession();
  }
}

async function placeReservedOrderCompensating(lineItems, orderFields, hooks) {
  await recoverOpenHolds();
  const hold = await PendingStockHold.create({ lines: [] });
  try {
    await hooks.beforeReserve?.();
    for (const line of lineItems) {
      const index = hold.lines.length;
      const variantKey = line.variationId ? String(line.variationId) : 'base';
      const key = line.variationId
        ? movementKey('reserve', [hold._id, line.product, variantKey, index])
        : movementKey('reserve', [hold._id, line.product, index]);
      const taken = await reserveLine(line.product, line.quantity, {
        variationId: line.variationId,
        ledger: {
          idempotencyKey: key,
          actorId: orderFields.user,
          reason: SYSTEM_REASONS.reserve,
        },
      });
      if (taken.reserved) {
        const held = {
          productId: line.product,
          variationId: line.variationId,
          quantity: line.quantity,
          held: true,
          released: false,
          previousStock: taken.previousStock,
          newStock: taken.newStock,
        };
        hold.lines.push({ productId: held.productId, quantity: held.quantity, held: true, released: false });
        await hold.save();
        const movement = buildMovement({
          product: held.productId,
          variationId: held.variationId,
          delta: -held.quantity,
          previousStock: held.previousStock,
          newStock: held.newStock,
          reason: SYSTEM_REASONS.reserve,
          actorId: orderFields.user,
          source: 'reserve',
          idempotencyKey: key,
        });
        const rollback = held.variationId
          ? { variationId: held.variationId, delta: -held.quantity }
          : { set: { stock: held.previousStock } };
        try {
          await finishNonTransactionLedger({
            movement,
            rollback,
            ...ledgerHooks(held.productId, key, rollback),
          });
        } catch (err) {
          hold.lines.pop();
          await hold.save();
          throw err;
        }
      }
      await hooks.afterReserveLine?.(line);
    }
    if (hooks.requireTransaction) throw new Error('Payment finalization requires MongoDB transactions; session remains pending for admin reconciliation');
    await hooks.beforeInsert?.();
    const order = await insertOrder({
      ...orderFields,
      stockReservation: reservationPayload(hold.lines, hold._id),
    });
    hold.orderId = order._id;
    hold.completedAt = new Date();
    await hold.save();
    return order;
  } catch (err) {
    const failures = await releaseReservations(hold.lines, { scopeId: hold._id });
    hold.markModified('lines');
    if (!failures.length) hold.completedAt = new Date();
    await hold.save();
    throw err;
  }
}

/**
 * COD checkout with atomic stock reservation (Phase 5C).
 *
 * `items` are the validated, merged lines from parseCartItems (one line per product).
 * Order: price/snapshot read → reserve every tracked line (conditional $inc) → insert the order
 * with stockReservation, inside one transaction when the database supports it.
 * If it does not, a PendingStockHold is written first so a crash can be recovered without
 * restoring a line twice. This function is not exposed on the customer checkout route.
 *
 * `hooks` exist only for tests (deterministic interleaving); routes never pass them.
 */
export async function createCodOrder({
  userId, items, shippingAddress, customerName, customerEmail, customerPhone,
}, { hooks = {} } = {}) {
  if (!items?.length) throw new Error('Cart is empty');
  if (!shippingAddress?.line1 || !shippingAddress?.pincode) {
    throw new Error('Complete shipping address is required');
  }

  const { lineItems, subtotal, shipping, total } = await buildOrderFromItems(items);
  return placeReservedOrder(lineItems, {
    user: userId,
    customerName,
    customerEmail,
    customerPhone,
    items: lineItems,
    subtotal,
    shipping,
    total,
    paymentMethod: 'cod',
    paymentStatus: 'pending',
    status: 'pending',
    shippingAddress,
  }, hooks);
}
