// CI-1..CI-4 bookkeeping. No database, app.js, or payment imports.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { releaseReservationLines } from '../../src/services/orderService.js';

test('CI-4 a failed restore is not marked released', async () => {
  const lines = [
    { productId: 'a', quantity: 2, held: true, released: false },
    { productId: 'b', quantity: 1, held: true, released: false },
  ];
  const failures = await releaseReservationLines(lines, async (line) => {
    if (line.productId === 'a') throw new Error('write failed');
  });
  assert.equal(failures.length, 1);
  assert.equal(failures[0].productId, 'a');
  assert.equal(lines.find((line) => line.productId === 'a').released, false);
  assert.equal(lines.find((line) => line.productId === 'b').released, true);
});

test('CI-4 a retry restores only the line that failed and does not double-restore', async () => {
  const lines = [
    { productId: 'a', quantity: 2, held: true, released: false },
    { productId: 'b', quantity: 1, held: true, released: true },
  ];
  const restored = [];
  const failures = await releaseReservationLines(lines, async (line) => {
    restored.push(line.productId);
  });
  assert.deepEqual(failures, []);
  assert.deepEqual(restored, ['a']);
  assert.equal(lines.every((line) => line.released), true);
});

test('CI-2 untracked lines (held false) are never restored', async () => {
  const lines = [{ productId: 'u', quantity: 4, held: false, released: false }];
  const restored = [];
  await releaseReservationLines(lines, async (line) => restored.push(line.productId));
  assert.deepEqual(restored, []);
  assert.equal(lines[0].released, false);
});

test('CI-1 recorded reservation lines are the held, not-yet-released quantities', async () => {
  const { reservationLines } = await import('../../src/services/orderService.js');
  const lines = reservationLines([
    { productId: 'p1', quantity: 3, held: true, released: false },
    { productId: 'p2', quantity: 1, held: true, released: true },
    { productId: 'p3', quantity: 9, held: false, released: false },
  ]);
  assert.deepEqual(lines, [{ product: 'p1', quantity: 3 }]);
});
