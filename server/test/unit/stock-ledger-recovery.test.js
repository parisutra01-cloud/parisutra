// Crash recovery and product-edit rollback. No database, API, or payment imports.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import {
  StockLedgerError, finishNonTransactionLedger, planPendingLedger, productEditRollback, recoverPendingLedger, rollbackUpdate,
} from '../../src/services/stockLedger.js';

const productId = new mongoose.Types.ObjectId();
const movement = {
  product: productId,
  delta: -2,
  previousStock: 10,
  newStock: 8,
  reason: 'Damaged on shelf',
  actorId: null,
  source: 'product_edit',
  idempotencyKey: 'product_edit:p:1',
  timestamp: new Date('2026-11-22T12:00:00.000Z'),
};

test('planPendingLedger never asks for a second stock change', () => {
  assert.equal(planPendingLedger({ phase: null, movementExists: false }), 'none');
  assert.equal(planPendingLedger({ phase: 'open', movementExists: true }), 'clear');
  assert.equal(planPendingLedger({ phase: 'recording', movementExists: true }), 'clear');
  assert.equal(planPendingLedger({ phase: 'open', movementExists: false }), 'record');
  assert.equal(planPendingLedger({ phase: 'recording', movementExists: false }), 'record');
  assert.equal(planPendingLedger({ phase: 'reverting', movementExists: false }), 'rollback');
  assert.equal(planPendingLedger({ phase: 'open', movementExists: false, incomplete: true }), 'rollback');
});

test('a crashed stock change is recorded once and is not compensated again', async () => {
  let phase = 'open';
  let exists = false;
  let writes = 0;
  let restores = 0;
  const deps = () => ({
    phase,
    movement,
    rollback: { set: { stock: 10 } },
    movementExists: async () => exists,
    claimRecording: async () => {
      if (phase !== 'open') return false;
      phase = 'recording';
      return true;
    },
    writeMovement: async () => {
      writes += 1;
      exists = true;
    },
    clearMarker: async () => { phase = null; },
    restoreFields: async () => { restores += 1; },
  });

  const first = await recoverPendingLedger(deps());
  const second = await recoverPendingLedger(deps());
  assert.equal(first.action, 'record');
  assert.equal(first.stockCompensated, false);
  assert.equal(writes, 1);
  assert.equal(restores, 0);
  assert.equal(second.action, 'none');
  assert.equal(second.stockCompensated, false);
});

test('a crash after the ledger row only clears the marker', async () => {
  let writes = 0;
  let restores = 0;
  const result = await recoverPendingLedger({
    phase: 'open',
    movement,
    rollback: { set: { stock: 10 } },
    movementExists: async () => true,
    claimRecording: async () => { throw new Error('stock must not be claimed'); },
    writeMovement: async () => { writes += 1; },
    clearMarker: async () => {},
    restoreFields: async () => { restores += 1; },
  });
  assert.equal(result.action, 'clear');
  assert.equal(result.stockCompensated, false);
  assert.equal(writes, 0);
  assert.equal(restores, 0);
});

test('an incomplete reserve is restored from its snapshot, not incremented again', async () => {
  const restores = [];
  const result = await recoverPendingLedger({
    phase: 'open',
    movement: { ...movement, source: 'reserve', delta: -2, previousStock: 12, newStock: 10 },
    rollback: { set: { stock: 12 } },
    incomplete: true,
    movementExists: async () => false,
    claimRecording: async () => { throw new Error('must not record an incomplete reserve'); },
    writeMovement: async () => { throw new Error('must not write'); },
    clearMarker: async () => {},
    restoreFields: async (snapshot) => { restores.push(snapshot); },
  });
  assert.equal(result.action, 'rollback');
  assert.equal(result.stockCompensated, false);
  assert.deepEqual(restores, [{ set: { stock: 12 } }]);
});

test('product-edit rollback restores every changed field', () => {
  const snapshot = productEditRollback(
    { title: 'Old saree', stock: 10, sku: 'S1' },
    { $set: { title: 'New saree', stock: 4 }, $unset: { sku: '' } },
  );
  assert.deepEqual(snapshot, {
    set: { title: 'Old saree', stock: 10, sku: 'S1' },
    unset: {},
  });
  const added = productEditRollback(
    { stock: 10 },
    { $set: { title: 'New', stock: 3 } },
  );
  assert.deepEqual(added, { set: { stock: 10 }, unset: { title: '' } });
  assert.deepEqual(rollbackUpdate(snapshot).$set, snapshot.set);
  assert.equal(rollbackUpdate(snapshot).$unset.pendingStockLedger, '');
  assert.equal(rollbackUpdate(snapshot).$unset.sku, undefined);
});

test('a failed product-edit ledger write restores the whole edit and does not report success', async () => {
  const restored = [];
  let writes = 0;
  await assert.rejects(
    () => finishNonTransactionLedger({
      movement,
      rollback: { set: { title: 'Old saree', stock: 10, sku: 'S1' }, unset: {} },
      claimRecord: async () => true,
      writeMovement: async () => {
        writes += 1;
        throw new Error('disk full');
      },
      movementExists: async () => false,
      claimRevert: async () => true,
      restoreFields: async (snapshot) => { restored.push(snapshot); },
      clearMarker: async () => { restored.push('clear'); },
      failureMessage: 'Nothing was saved because the movement record could not be written.',
    }),
    (err) => err instanceof StockLedgerError && err.stockApplied === false && /Nothing was saved/.test(err.message),
  );
  assert.equal(writes, 1);
  assert.equal(restored.length, 1);
  assert.equal(restored[0].set.title, 'Old saree');
  assert.equal(restored[0].set.stock, 10);
  assert.equal(restored[0].set.sku, 'S1');
});

test('a ledger failure does not restore fields when the movement was stored', async () => {
  let restored = 0;
  let cleared = 0;
  const result = await finishNonTransactionLedger({
    movement,
    rollback: { set: { title: 'Old', stock: 10 } },
    claimRecord: async () => false,
    writeMovement: async () => { throw new Error('should not write'); },
    movementExists: async () => true,
    claimRevert: async () => { throw new Error('should not revert'); },
    restoreFields: async () => { restored += 1; },
    clearMarker: async () => { cleared += 1; },
  });
  assert.equal(result.outcome, 'duplicate');
  assert.equal(result.stockCompensated, false);
  assert.equal(restored, 0);
  assert.equal(cleared, 1);
});
