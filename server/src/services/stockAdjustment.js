import mongoose from 'mongoose';
import { Product } from '../models/Product.js';
import { MAX_STOCK } from '../utils/stockInput.js';
import { isTransactionUnsupported } from './orderStatus.js';
import {
  StockLedgerError, actorOrNull, buildMovement, finishNonTransactionLedger, insertMovement, ledgerHooks,
  markedStockChange, movementKey, recoverOpenLedgers, runWithOptionalTransaction,
} from './stockLedger.js';

/**
 * Manual stock operations for admins (Phase 5G.2). Each is ONE conditional atomic update on the
 * product document; nothing is read and then written back, so they cannot overwrite checkout
 * reservations, cancellation restores or other admins' changes.
 *
 *  adjustStock  add:    $inc +q            (result may not exceed MAX_STOCK)
 *               remove: $inc -q only where stock ≥ q  (never negative)
 *  setStock     $set q only where stock still equals expectedStock (compare-and-set); otherwise 409
 *               with the current value.
 *
 * Missing/null stock (legacy documents) means 0, matching the schema default, the admin listing
 * ($ifNull → 0) and checkout reservation (stock ≥ q fails). Only an exact count with expectedStock 0
 * matches such a document; "add" creates the field from 0 (a null value is refused: set it first).
 *
 * trackStock and isActive are never changed: on untracked products stock is kept but not enforced
 * at checkout (existing semantics).
 */

export class StockAdjustmentError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const FIELDS = 'title sku stock trackStock lowStockAlert isActive';
const ZERO_OR_MISSING = [{ stock: 0 }, { stock: { $exists: false } }, { stock: null }];

export const stockValue = (p) => (typeof p.stock === 'number' ? p.stock : 0);

/**
 * Filter condition "stock still equals what the admin saw". expectedStock 0 also matches a missing or
 * null stock (legacy documents count as 0). Used by setStock and by the product edit form (5G.3).
 */
export function expectedStockFilter(expectedStock) {
  return expectedStock === 0 ? { $or: ZERO_OR_MISSING } : { stock: expectedStock };
}

function view(p) {
  return {
    _id: p._id,
    title: p.title,
    sku: p.sku ?? null,
    stock: stockValue(p),
    trackStock: p.trackStock !== false,
    lowStockAlert: p.lowStockAlert ?? 10,
    isActive: p.isActive !== false,
  };
}

function assertId(productId) {
  if (!mongoose.isValidObjectId(productId)) throw new StockAdjustmentError(400, 'Invalid id');
}

async function currentProduct(productId) {
  const product = await Product.findById(productId).select(FIELDS).lean();
  if (!product) throw new StockAdjustmentError(404, 'Product not found');
  return product;
}

/**
 * Stdout copy of a stock change that has already been stored as a StockMovement.
 * The ledger write is the durable record. This line is not written when that insert fails.
 */
export function logStockChange(entry) {
  console.log(`[stock-audit] ${JSON.stringify({ event: 'stock.manual_change', ...entry, at: new Date().toISOString() })}`);
}

function ledgerRejection(err) {
  if (err instanceof StockLedgerError) {
    return new StockAdjustmentError(503, err.stockApplied
      ? 'Stock changed but the movement record could not be saved. Review the product stock before trying again.'
      : 'The stock change was not saved because the movement record could not be written.');
  }
  return err;
}

/**
 * Applies one stock write and its movement in a transaction when the database allows it.
 * Without a transaction, the stock change and a crash marker are one update. The marker is
 * either cleared after the ledger row is written, or the saved snapshot is restored.
 * A later recovery finishes a marker left by a crash without changing stock a second time.
 */
async function commitManualChange({ applyTx, applyStandalone }) {
  await recoverOpenLedgers();
  let saved = null;
  try {
    await runWithOptionalTransaction(async (session) => {
      if (!session) {
        saved = await applyStandalone();
        return;
      }
      const applied = await applyTx(session);
      if (!applied) return;
      try {
        await insertMovement(buildMovement(applied.movement), session);
      } catch {
        throw new StockLedgerError('Nothing was saved because the movement record could not be written.');
      }
      saved = applied.product;
    }, {
      isTransactionUnsupported,
      startSession: () => mongoose.startSession(),
    });
  } catch (err) {
    throw ledgerRejection(err);
  }
  return saved;
}

const NO_OPEN_MARKER = { pendingStockLedger: { $exists: false } };

export async function adjustStock({ productId, operation, quantity, reason, actorId }) {
  assertId(productId);
  const delta = operation === 'add' ? quantity : -quantity;
  const filter = operation === 'add'
    ? { _id: productId, $or: [{ stock: { $lte: MAX_STOCK - quantity } }, { stock: { $exists: false } }] }
    : { _id: productId, stock: { $gte: quantity } };

  const key = movementKey('adjust', [productId, new mongoose.Types.ObjectId()]);
  const saved = await commitManualChange({
    applyTx: async (session) => {
      const updated = await Product.findOneAndUpdate(
        filter,
        { $inc: { stock: delta } },
        { new: true, projection: FIELDS, session },
      ).lean();
      if (!updated) return null;
      return {
        product: updated,
        movement: {
          product: updated._id,
          delta,
          previousStock: updated.stock - delta,
          newStock: updated.stock,
          reason,
          actorId,
          source: 'adjust',
          idempotencyKey: key,
        },
      };
    },
    applyStandalone: async () => {
      const updated = await Product.findOneAndUpdate(
        { ...filter, ...NO_OPEN_MARKER },
        markedStockChange({
          delta,
          movement: {
            reason,
            actorId: actorOrNull(actorId),
            source: 'adjust',
            idempotencyKey: key,
          },
          rollback: { set: { stock: { $ifNull: ['$stock', 0] } } },
        }),
        { new: true, projection: FIELDS },
      ).lean();
      if (!updated) return null;
      const movement = buildMovement({
        product: updated._id,
        delta,
        previousStock: updated.stock - delta,
        newStock: updated.stock,
        reason,
        actorId,
        source: 'adjust',
        idempotencyKey: key,
      });
      const rollback = { set: { stock: movement.previousStock } };
      await finishNonTransactionLedger({
        movement,
        rollback,
        ...ledgerHooks(updated._id, key, rollback),
      });
      return updated;
    },
  });
  if (!saved) {
    const product = await currentProduct(productId);
    const currentStock = stockValue(product);
    if (operation === 'remove') {
      throw new StockAdjustmentError(409, `Cannot remove ${quantity}: only ${currentStock} in stock`, { currentStock });
    }
    if (product.stock === null) {
      throw new StockAdjustmentError(409, 'This product has no recorded stock value. Set an exact count first (expected stock 0).', { currentStock });
    }
    throw new StockAdjustmentError(409, `Adding ${quantity} would exceed the maximum stock of ${MAX_STOCK.toLocaleString('en-IN')}`, { currentStock });
  }

  const newStock = saved.stock;
  const previousStock = newStock - delta;
  logStockChange({ actorId: String(actorId), productId: String(saved._id), operation, quantity, previousStock, newStock, reason });
  return { product: view(saved), previousStock, change: delta };
}

export async function setStock({ productId, quantity, expectedStock, reason, actorId }) {
  assertId(productId);
  const filter = { _id: productId, ...expectedStockFilter(expectedStock) };

  const key = movementKey('adjust', [productId, 'set', new mongoose.Types.ObjectId()]);
  const delta = quantity - expectedStock;
  const saved = await commitManualChange({
    applyTx: async (session) => {
      const updated = await Product.findOneAndUpdate(
        filter,
        { $set: { stock: quantity } },
        { new: true, projection: FIELDS, session },
      ).lean();
      if (!updated) return null;
      return {
        product: updated,
        movement: {
          product: updated._id,
          delta: updated.stock - expectedStock,
          previousStock: expectedStock,
          newStock: updated.stock,
          reason,
          actorId,
          source: 'adjust',
          idempotencyKey: key,
        },
      };
    },
    applyStandalone: async () => {
      const movement = buildMovement({
        product: productId,
        delta,
        previousStock: expectedStock,
        newStock: quantity,
        reason,
        actorId,
        source: 'adjust',
        idempotencyKey: key,
      });
      const rollback = { set: { stock: expectedStock } };
      const updated = await Product.findOneAndUpdate(
        { ...filter, ...NO_OPEN_MARKER },
        {
          $set: {
            stock: quantity,
            pendingStockLedger: {
              idempotencyKey: key,
              phase: 'open',
              movement: { ...movement, product: undefined },
              rollback,
            },
          },
        },
        { new: true, projection: FIELDS },
      ).lean();
      if (!updated) return null;
      await finishNonTransactionLedger({
        movement,
        rollback,
        ...ledgerHooks(updated._id, key, rollback),
      });
      return updated;
    },
  });
  if (!saved) {
    const product = await currentProduct(productId);
    const currentStock = stockValue(product);
    throw new StockAdjustmentError(409, `Stock has changed since you looked (now ${currentStock}). Review it and try again.`, { currentStock });
  }

  logStockChange({ actorId: String(actorId), productId: String(saved._id), operation: 'set', quantity, previousStock: expectedStock, newStock: saved.stock, reason });
  return { product: view(saved), previousStock: expectedStock, change: saved.stock - expectedStock };
}
