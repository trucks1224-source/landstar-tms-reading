import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeStaleOrders, mergeStaleBrokers } from './staleMerge.js';

test("an import in an out-of-date window is kept; other accounts take the newer saved copy", () => {
  const base = { 'americo 18347': [], 'R X O 2429200 - ATZ': [{ id: '1' }] };
  const stored = { 'americo 18347': [], 'R X O 2429200 - ATZ': [{ id: '1' }, { id: '2' }] };
  const next = { 'americo 18347': [{ id: '1210SAN1' }], 'R X O 2429200 - ATZ': [{ id: '1' }] };
  const merged = mergeStaleOrders(base, stored, next);
  assert.deepEqual(merged.changed, ['americo 18347']);
  assert.deepEqual(merged.orders, { 'americo 18347': [{ id: '1210SAN1' }], 'R X O 2429200 - ATZ': [{ id: '1' }, { id: '2' }] });
});

test('accounts this window deleted stay deleted; nothing changed means the saved copy as is', () => {
  const base = { A: [{ id: 1 }], B: [] };
  assert.deepEqual(mergeStaleOrders(base, { A: [{ id: 1 }], B: [{ id: 9 }] }, { B: [] }).orders, { B: [{ id: 9 }] });
  const stored = { A: [{ id: 2 }] };
  assert.deepEqual(mergeStaleOrders(base, stored, base), { orders: stored, changed: [] });
});

test('customer list: this window adds and removes, the saved list keeps the rest', () => {
  assert.deepEqual(mergeStaleBrokers(['A', 'B'], ['A', 'B', 'C'], ['A', 'D']), ['A', 'C', 'D']);
});
