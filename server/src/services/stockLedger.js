import mongoose from 'mongoose';
import { STOCK_MOVEMENT_SOURCES, StockMovement } from '../models/StockMovement.js';
import { Product } from '../models/Product.js';
import { Order } from '../models/Order.js';
import { PendingStockHold } from '../models/PendingStockHold.js';

export const STOCK_SOURCES = STOCK_MOVEMENT_SOURCES;

export const SYSTEM_REASONS = Object.freeze({
  product_edit: 'Stock updated in product edit',
  reserve: 'Reserved for order',
  restore: 'Restored after order cancellation',
  release: 'Released after a failed reservation',
});

export class StockLedgerError extends Error {
  constructor(message, { stockApplied = false } = {}) {
    super(message);
    this.name = 'StockLedgerError';
    this.stockApplied = stockApplied;
    this.status = 503;
  }
}

const SOURCE_SET = new Set(STOCK_SOURCES);

/** Stable key for one logical stock change. Random suffixes are added by one-off admin edits. */
export function movementKey(source, parts) {
  return [source, ...parts.map((part) => String(part))].join(':');
}

export function actorOrNull(id) {
  if (!id || !mongoose.isValidObjectId(id)) return null;
  return id;
}

/**
 * Builds a ledger document. Refuses a delta that does not match the before/after
 * quantities so a failed stock write cannot be described as a different change.
 */
export function buildMovement({
  product,
  variationId = null,
  delta,
  previousStock,
  newStock,
  reason,
  actorId = null,
  source,
  idempotencyKey,
  timestamp = new Date(),
}) {
  if (!SOURCE_SET.has(source)) {
    throw new StockLedgerError(`Unknown stock movement source: ${source}`);
  }
  if (!idempotencyKey || typeof idempotencyKey !== 'string') {
    throw new StockLedgerError('A stock movement needs an idempotency key');
  }
  if (typeof delta !== 'number' || typeof previousStock !== 'number' || typeof newStock !== 'number') {
    throw new StockLedgerError('Stock movement quantities must be numbers');
  }
  if (previousStock + delta !== newStock) {
    throw new StockLedgerError('Stock movement delta does not match the before and after quantities');
  }
  const text = typeof reason === 'string' ? reason.trim().replace(/\s+/g, ' ') : '';
  if (!text) throw new StockLedgerError('A stock movement needs a reason');
  if (text.length > 200) throw new StockLedgerError('Stock movement reason is too long');
  return {
    product,
    ...(variationId ? { variationId } : {}),
    delta,
    previousStock,
    newStock,
    reason: text,
    actorId: actorOrNull(actorId),
    source,
    idempotencyKey,
    timestamp,
  };
}

/**
 * Applies a stock change and writes its movement.
 * - An existing idempotency key skips the stock write (the change was already recorded).
 * - No movement is written when `applyStock` reports that stock did not change.
 * - A ledger failure reverses the stock write when `reverseStock` is provided.
 *   Inside a transaction, omit `reverseStock` and let the transaction abort.
 */
export async function commitStockMovement({
  idempotencyKey,
  readExisting,
  applyStock,
  writeMovement,
  reverseStock,
  build,
}) {
  if (await readExisting(idempotencyKey)) {
    return { outcome: 'duplicate', stockApplied: false };
  }

  const applied = await applyStock();
  if (!applied) return { outcome: 'unchanged', stockApplied: false };

  const doc = build(applied);
  if (doc.idempotencyKey !== idempotencyKey) {
    throw new StockLedgerError('Stock movement key does not match the stock change');
  }

  try {
    const movement = await writeMovement(doc);
    return { outcome: 'recorded', stockApplied: true, movement };
  } catch (err) {
    if (err?.code === 11000) {
      if (reverseStock) {
        try {
          await reverseStock(applied);
        } catch {
          throw new StockLedgerError(
            'Stock movement already existed and the extra stock change could not be reversed',
            { stockApplied: true },
          );
        }
      }
      return { outcome: 'duplicate', stockApplied: false, reversed: Boolean(reverseStock) };
    }
    if (reverseStock) {
      try {
        await reverseStock(applied);
      } catch {
        throw new StockLedgerError(
          'Stock movement record failed and the stock change could not be reversed',
          { stockApplied: true },
        );
      }
      throw new StockLedgerError('The stock change was reversed because the movement record failed');
    }
    throw new StockLedgerError('Stock movement record failed', { stockApplied: true });
  }
}

/**
 * Runs `work(session)` in a transaction. When the database cannot run transactions,
 * runs `work(null)` once. `isTransactionUnsupported` is passed in to avoid a cycle
 * with the order status service.
 */
export async function runWithOptionalTransaction(work, { isTransactionUnsupported, startSession }) {
  const session = await startSession();
  try {
    let value;
    await session.withTransaction(async () => {
      value = await work(session);
    });
    return value;
  } catch (err) {
    if (!isTransactionUnsupported(err)) throw err;
    return work(null);
  } finally {
    await session.endSession();
  }
}

export async function insertMovement(doc, session) {
  const [created] = await StockMovement.create([doc], session ? { session } : {});
  return created;
}

/** Admin history query. Only a plain product id and a known source are filters. */
export function movementListFilter(query = {}) {
  const filter = {};
  const product = typeof query.product === 'string' ? query.product.trim() : '';
  if (query.product !== undefined && query.product !== '' && typeof query.product !== 'string') {
    return { error: 'Invalid product filter' };
  }
  if (product) {
    if (!mongoose.isValidObjectId(product)) return { error: 'Invalid product filter' };
    filter.product = product;
  }
  const source = typeof query.source === 'string' ? query.source.trim() : '';
  if (query.source !== undefined && query.source !== '' && typeof query.source !== 'string') {
    return { error: 'Invalid source filter' };
  }
  if (source) {
    if (!SOURCE_SET.has(source)) return { error: 'Invalid source filter' };
    filter.source = source;
  }
  return { filter };
}

/**
 * Previous values for every field a product edit changes, including stock.
 * Restoring this snapshot puts the document back in one write.
 */
export function productEditRollback(existing, update) {
  const set = {};
  const unset = {};
  const touched = [...Object.keys(update?.$set || {}), ...Object.keys(update?.$unset || {})];
  for (const key of touched) {
    if (key === 'pendingStockLedger') continue;
    if (existing[key] === undefined) unset[key] = '';
    else set[key] = existing[key];
  }
  return { set, unset };
}

/** Mongo update that restores a snapshot and drops the crash marker. */
export function rollbackUpdate(rollback) {
  if (rollback?.variationId) {
    return [{
      $set: {
        variations: {
          $map: {
            input: { $ifNull: ['$variations', []] },
            as: 'variation',
            in: { $cond: [
              { $eq: ['$$variation._id', rollback.variationId] },
              { $mergeObjects: ['$$variation', { stock: { $add: [{ $ifNull: ['$$variation.stock', 0] }, -rollback.delta] } }] },
              '$$variation',
            ] },
          },
        },
        pendingStockLedger: '$$REMOVE',
      },
    }];
  }
  const update = { $unset: { ...(rollback?.unset || {}), pendingStockLedger: '' } };
  if (rollback?.set && Object.keys(rollback.set).length) update.$set = rollback.set;
  return update;
}

/**
 * What to do with a stock change that was saved on the product but whose ledger
 * row may be missing. Recovery never applies the stock delta again.
 *
 * - movement already stored → clear the marker
 * - revert was chosen, or a reserve never made it onto its hold → restore the snapshot once
 * - otherwise → write the ledger row for the stock change that already happened
 */
export function planPendingLedger({ phase, movementExists, incomplete = false }) {
  if (!phase) return 'none';
  if (movementExists) return 'clear';
  if (phase === 'reverting' || incomplete) return 'rollback';
  return 'record';
}

/**
 * Finishes a non-transaction stock change after the product update has stored
 * its marker. A failed ledger write restores the whole snapshot (not a second
 * stock increment). A crash before this runs is finished by recoverPendingLedger.
 */
export async function finishNonTransactionLedger({
  movement,
  rollback,
  writeMovement,
  movementExists,
  claimRecord,
  claimRevert,
  restoreFields,
  clearMarker,
  failureMessage,
}) {
  const claimed = await claimRecord();
  if (!claimed) {
    if (await movementExists()) {
      await clearMarker();
      return { outcome: 'duplicate', stockCompensated: false };
    }
    throw new StockLedgerError(failureMessage || 'The stock change was reversed because the movement record failed');
  }
  try {
    await writeMovement(movement);
    await clearMarker();
    return { outcome: 'recorded', stockCompensated: false };
  } catch (err) {
    if (err?.code === 11000 || await movementExists()) {
      await clearMarker();
      return { outcome: 'duplicate', stockCompensated: false };
    }
    const reverting = await claimRevert();
    if (!reverting) {
      if (await movementExists()) {
        await clearMarker();
        return { outcome: 'duplicate', stockCompensated: false };
      }
      throw new StockLedgerError(
        'The stock change is still being recorded. Reload before trying again.',
        { stockApplied: true },
      );
    }
    await restoreFields(rollback);
    throw new StockLedgerError(failureMessage || 'The stock change was reversed because the movement record failed');
  }
}

/**
 * Completes or undoes one crashed stock change. `stockCompensated` is false:
 * the stock delta is not applied again. Rollback writes the saved snapshot.
 */
export async function recoverPendingLedger({
  phase,
  movement,
  rollback,
  incomplete = false,
  movementExists,
  claimRecording,
  writeMovement,
  clearMarker,
  restoreFields,
}) {
  const exists = await movementExists();
  const action = planPendingLedger({ phase, movementExists: exists, incomplete });
  if (action === 'none') return { action, stockCompensated: false };
  if (action === 'clear') {
    await clearMarker();
    return { action, stockCompensated: false };
  }
  if (action === 'rollback') {
    await restoreFields(rollback);
    return { action, stockCompensated: false };
  }
  const claimed = phase === 'recording' ? true : await claimRecording();
  if (!claimed) return { action: 'busy', stockCompensated: false };
  try {
    await writeMovement(movement);
  } catch (err) {
    if (err?.code !== 11000) throw err;
  }
  await clearMarker();
  return { action: 'record', stockCompensated: false };
}

export function toMovementItem(doc) {
  const product = doc.product && typeof doc.product === 'object'
    ? { _id: doc.product._id, title: doc.product.title || 'Deleted product', sku: doc.product.sku || null }
    : { _id: doc.product, title: 'Deleted product', sku: null };
  const actor = doc.actorId && typeof doc.actorId === 'object'
    ? { _id: doc.actorId._id, name: doc.actorId.name || 'Unknown' }
    : (doc.actorId ? { _id: doc.actorId, name: null } : null);
  return {
    _id: doc._id,
    product,
    variationId: doc.variationId ?? null,
    delta: doc.delta,
    previousStock: doc.previousStock,
    newStock: doc.newStock,
    reason: doc.reason,
    actor,
    source: doc.source,
    timestamp: doc.timestamp,
  };
}

export function markedStockChange({ delta, movement, rollback, variationId = null }) {
  if (variationId) {
    const selected = {
      $first: {
        $filter: {
          input: { $ifNull: ['$variations', []] },
          as: 'variation',
          cond: { $eq: ['$$variation._id', variationId] },
        },
      },
    };
    const previousStock = { $let: { vars: { selected }, in: { $ifNull: ['$$selected.stock', 0] } } };
    return [{
      $set: {
        variations: {
          $map: {
            input: { $ifNull: ['$variations', []] },
            as: 'variation',
            in: { $cond: [
              { $eq: ['$$variation._id', variationId] },
              { $mergeObjects: ['$$variation', { stock: { $add: [{ $ifNull: ['$$variation.stock', 0] }, delta] } }] },
              '$$variation',
            ] },
          },
        },
        pendingStockLedger: {
          idempotencyKey: movement.idempotencyKey,
          phase: 'open',
          movement: {
            delta,
            previousStock,
            newStock: { $add: [previousStock, delta] },
            variationId,
            reason: movement.reason,
            actorId: movement.actorId || null,
            source: movement.source,
            idempotencyKey: movement.idempotencyKey,
            timestamp: movement.timestamp || new Date(),
          },
          rollback: { variationId, delta },
        },
      },
    }];
  }
  return [{
    $set: {
      stock: { $add: [{ $ifNull: ['$stock', 0] }, delta] },
      pendingStockLedger: {
        idempotencyKey: movement.idempotencyKey,
        phase: 'open',
        movement: {
          delta,
          previousStock: { $ifNull: ['$stock', 0] },
          newStock: { $add: [{ $ifNull: ['$stock', 0] }, delta] },
          reason: movement.reason,
          actorId: movement.actorId || null,
          source: movement.source,
          idempotencyKey: movement.idempotencyKey,
          timestamp: movement.timestamp || new Date(),
        },
        rollback,
      },
    },
  }];
}

async function reserveAccepted(idempotencyKey) {
  const parts = idempotencyKey.split(':');
  const [, scopeId, productId] = parts;
  const hasVariantPart = parts.length >= 5;
  const variationId = hasVariantPart && parts[3] !== 'base' ? parts[3] : null;
  if (!mongoose.isValidObjectId(scopeId)) return false;
  const hold = await PendingStockHold.findById(scopeId).select('lines').lean();
  if (hold) return hold.lines.some((line) => String(line.productId) === productId
    && (!hasVariantPart || String(line.variationId || 'base') === (variationId || 'base')));
  return Boolean(await Order.exists({ _id: scopeId }));
}

async function claimPhase(productId, key, from, to) {
  const res = await Product.updateOne(
    { _id: productId, 'pendingStockLedger.idempotencyKey': key, 'pendingStockLedger.phase': from },
    { $set: { 'pendingStockLedger.phase': to } },
  );
  return res.modifiedCount === 1;
}

async function restoreMarkedProduct(productId, key, rollback) {
  const res = await Product.updateOne(
    { _id: productId, 'pendingStockLedger.idempotencyKey': key },
    rollbackUpdate(rollback),
  );
  return res.modifiedCount === 1;
}

async function clearMarkedProduct(productId, key) {
  await Product.updateOne(
    { _id: productId, 'pendingStockLedger.idempotencyKey': key },
    { $unset: { pendingStockLedger: '' } },
  );
}

/** Finish every product whose stock change was saved without a ledger row. */
export async function recoverOpenLedgers() {
  const products = await Product.find({ 'pendingStockLedger.idempotencyKey': { $exists: true } })
    .select('+pendingStockLedger')
    .lean();
  for (const product of products) {
    const marker = product.pendingStockLedger;
    if (!marker?.movement) continue;
    const incomplete = marker.movement.source === 'reserve'
      && marker.phase === 'open'
      && !(await reserveAccepted(marker.idempotencyKey));
    await recoverPendingLedger({
      phase: marker.phase,
      movement: { ...marker.movement, product: product._id },
      rollback: marker.rollback,
      incomplete,
      movementExists: async () => Boolean(await StockMovement.exists({ idempotencyKey: marker.idempotencyKey })),
      claimRecording: () => claimPhase(product._id, marker.idempotencyKey, 'open', 'recording'),
      writeMovement: (doc) => insertMovement(buildMovement(doc)),
      clearMarker: () => clearMarkedProduct(product._id, marker.idempotencyKey),
      restoreFields: () => restoreMarkedProduct(product._id, marker.idempotencyKey, marker.rollback),
    });
  }
}

export function ledgerHooks(productId, key, rollback) {
  return {
    movementExists: async () => Boolean(await StockMovement.exists({ idempotencyKey: key })),
    claimRecord: () => claimPhase(productId, key, 'open', 'recording'),
    claimRevert: () => claimPhase(productId, key, 'recording', 'reverting'),
    restoreFields: () => restoreMarkedProduct(productId, key, rollback),
    clearMarker: () => clearMarkedProduct(productId, key),
    writeMovement: (doc) => insertMovement(doc),
  };
}
