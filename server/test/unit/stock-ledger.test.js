// QA-17 stock ledger. No database, app server, or payment imports.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { StockMovement } from '../../src/models/StockMovement.js';
import {
  STOCK_SOURCES, SYSTEM_REASONS, StockLedgerError, buildMovement, commitStockMovement, movementKey, movementListFilter,
} from '../../src/services/stockLedger.js';
import { parseOptionalStockReason } from '../../src/utils/stockInput.js';

const productId = new mongoose.Types.ObjectId();
const when = new Date('2026-11-22T12:00:00.000Z');

function entry(source, extra = {}) {
  const delta = extra.delta ?? (source === 'reserve' ? -2 : 2);
  const previousStock = extra.previousStock ?? 10;
  return buildMovement({
    product: productId,
    delta,
    previousStock,
    newStock: extra.newStock ?? previousStock + delta,
    reason: extra.reason ?? (SYSTEM_REASONS[source] || 'Cycle count'),
    actorId: extra.actorId,
    source,
    idempotencyKey: extra.idempotencyKey ?? movementKey(source, [productId, '1']),
    timestamp: when,
  });
}

test('movement documents cover every stock-change source', () => {
  assert.deepEqual([...STOCK_SOURCES], ['adjust', 'product_edit', 'reserve', 'restore', 'release']);
  const adjust = entry('adjust', { delta: 4, previousStock: 6, newStock: 10, reason: 'Received carton', actorId: new mongoose.Types.ObjectId() });
  assert.equal(adjust.source, 'adjust');
  assert.equal(adjust.reason, 'Received carton');
  assert.ok(adjust.actorId);

  const edited = entry('product_edit', { delta: -1, previousStock: 8, newStock: 7, reason: 'Damaged on shelf' });
  assert.equal(edited.reason, 'Damaged on shelf');

  for (const source of ['reserve', 'restore', 'release']) {
    const doc = entry(source);
    assert.equal(doc.source, source);
    assert.equal(doc.reason, SYSTEM_REASONS[source]);
    assert.equal(doc.actorId, null);
    assert.equal(doc.timestamp, when);
  }
});

test('a movement whose delta does not match the stock change is refused', () => {
  assert.throws(
    () => entry('adjust', { delta: 5, previousStock: 1, newStock: 2, reason: 'Broken' }),
    StockLedgerError,
  );
});

test('product-edit keeps an admin reason and falls back when none was sent', () => {
  assert.equal(parseOptionalStockReason('  Shelf   recount '), 'Shelf recount');
  assert.equal(parseOptionalStockReason(undefined), null);
  assert.equal(parseOptionalStockReason('   '), null);
  assert.throws(() => parseOptionalStockReason(12), /text/);
});

test('a successful stock change is recorded once', async () => {
  const writes = [];
  let applied = 0;
  const result = await commitStockMovement({
    idempotencyKey: 'adjust:p:1',
    readExisting: async () => null,
    applyStock: async () => {
      applied += 1;
      return { previousStock: 5, newStock: 8 };
    },
    writeMovement: async (doc) => {
      writes.push(doc);
      return doc;
    },
    build: (appliedStock) => entry('adjust', { ...appliedStock, delta: 3, idempotencyKey: 'adjust:p:1', reason: 'Received carton' }),
  });
  assert.equal(result.outcome, 'recorded');
  assert.equal(applied, 1);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].previousStock, 5);
  assert.equal(writes[0].newStock, 8);
  assert.equal(writes[0].source, 'adjust');
});

test('no movement is written when the stock update does not happen', async () => {
  let writes = 0;
  const result = await commitStockMovement({
    idempotencyKey: 'reserve:order:p',
    readExisting: async () => null,
    applyStock: async () => null,
    writeMovement: async () => { writes += 1; },
    build: () => { throw new Error('should not build'); },
  });
  assert.equal(result.outcome, 'unchanged');
  assert.equal(result.stockApplied, false);
  assert.equal(writes, 0);
});

test('an existing movement is not applied or written again', async () => {
  let applied = 0;
  let writes = 0;
  const result = await commitStockMovement({
    idempotencyKey: 'release:hold:p',
    readExisting: async () => ({ _id: 'already' }),
    applyStock: async () => { applied += 1; return { previousStock: 1, newStock: 2 }; },
    writeMovement: async () => { writes += 1; },
    build: () => entry('release'),
  });
  assert.equal(result.outcome, 'duplicate');
  assert.equal(applied, 0);
  assert.equal(writes, 0);
});

test('a failed movement write reverses the stock change and is not success', async () => {
  let reversed = 0;
  await assert.rejects(
    () => commitStockMovement({
      idempotencyKey: 'restore:order:p:0',
      readExisting: async () => null,
      applyStock: async () => ({ previousStock: 4, newStock: 6 }),
      writeMovement: async () => { throw new Error('disk full'); },
      reverseStock: async () => { reversed += 1; },
      build: (applied) => entry('restore', { ...applied, delta: 2, idempotencyKey: 'restore:order:p:0' }),
    }),
    (err) => err instanceof StockLedgerError && err.stockApplied === false && /reversed/i.test(err.message),
  );
  assert.equal(reversed, 1);
});

test('a failed movement write that cannot be reversed stays flagged as applied', async () => {
  await assert.rejects(
    () => commitStockMovement({
      idempotencyKey: 'release:hold:p',
      readExisting: async () => null,
      applyStock: async () => ({ previousStock: 2, newStock: 3 }),
      writeMovement: async () => { const err = new Error('ledger down'); err.code = 11000; throw err; },
      reverseStock: async () => { throw new Error('reverse failed'); },
      build: (applied) => entry('release', { ...applied, delta: 1, previousStock: 2, newStock: 3, idempotencyKey: 'release:hold:p' }),
    }),
    (err) => err instanceof StockLedgerError && err.stockApplied === true,
  );
});

test('history filters accept a product and a known source', () => {
  const id = String(productId);
  assert.deepEqual(movementListFilter({ product: id, source: 'reserve' }).filter, { product: id, source: 'reserve' });
  assert.equal(movementListFilter({ product: 'nope' }).error, 'Invalid product filter');
  assert.equal(movementListFilter({ source: 'sale' }).error, 'Invalid source filter');
  assert.deepEqual(movementListFilter({}).filter, {});
});

test('movement indexes support product/time and source/time lookups, with one key per change', () => {
  const indexes = StockMovement.schema.indexes();
  const fields = indexes.map(([spec]) => spec);
  assert.ok(fields.some((spec) => spec.product === 1 && spec.timestamp === -1));
  assert.ok(fields.some((spec) => spec.source === 1 && spec.timestamp === -1));
  const uniqueKey = indexes.find(([spec]) => spec.idempotencyKey === 1);
  assert.equal(uniqueKey[1].unique, true);
});
