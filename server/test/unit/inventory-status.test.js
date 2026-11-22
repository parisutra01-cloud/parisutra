// Unit tests for inventory stock status (Phase 5G.4). No database needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stockStatus, toInventoryItem } from '../../src/services/inventory.js';

test('UNIT-INV-01 stock status matches checkout semantics', () => {
  assert.equal(stockStatus({ stock: 11, lowStockAlert: 10 }), 'in_stock');
  assert.equal(stockStatus({ stock: 10, lowStockAlert: 10 }), 'low_stock');
  assert.equal(stockStatus({ stock: 1 }), 'low_stock', 'alert defaults to 10');
  assert.equal(stockStatus({ stock: 0 }), 'out_of_stock');
  assert.equal(stockStatus({ stock: -2 }), 'out_of_stock', 'legacy negative value');
  assert.equal(stockStatus({}), 'out_of_stock', 'missing stock counts as 0');
  assert.equal(stockStatus({ stock: null }), 'out_of_stock');
  assert.equal(stockStatus({ stock: 0, trackStock: false }), 'not_tracked', 'untracked is never out of stock');
  assert.equal(stockStatus({ stock: 3, lowStockAlert: 0 }), 'in_stock');
});

test('UNIT-INV-02 inventory item exposes only inventory fields', () => {
  const item = toInventoryItem({ _id: 'x', title: 'T', slug: 't', price: 9, costPrice: 3, description: 'd', images: [{ url: '/a', isMain: false }, { url: '/b', isMain: true }] });
  assert.equal(item.image, '/b');
  assert.deepEqual([item.stock, item.stockRecorded, item.trackStock, item.isActive, item.lowStockAlert, item.sku, item.category], [0, false, true, true, 10, null, null]);
  for (const key of ['price', 'costPrice', 'description']) assert.equal(key in item, false, key);
});
