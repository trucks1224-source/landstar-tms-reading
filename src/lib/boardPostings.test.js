import test from 'node:test';
import assert from 'node:assert/strict';
import { applyBoardSnapshot } from './boardPostings.js';

const keyOf = load => load.landstarPosting.key;
const now = Date.parse('2026-11-28T20:00:00Z');
const at = now - 60000;

test('loads on the board get their Landstar #; loads gone from the board are not posted any more', () => {
  const map = {
    A: [
      { id: '1', status: 'OPEN', landstarPosting: { key: 'k1' }, landstarExportedAt: '2026-11-28T15:00:00Z', landstarConfirmedAt: '2026-11-28T15:05:00Z' },
      { id: '2', status: 'OPEN', landstarPosting: { key: 'k2' }, landstarExportedAt: '2026-11-28T15:00:00Z', landstarConfirmedAt: '2026-11-28T15:05:00Z' },
      { id: '3', status: 'OPEN', landstarPosting: { key: 'k3' }, landstarExportedAt: new Date(now - 60000).toISOString() },
      { id: '4', status: 'OPEN' }
    ]
  };
  const snapshot = { at, postings: { k1: { loadId: '191163714' } } };
  const { orders, onBoard, changed } = applyBoardSnapshot(map, snapshot, keyOf, now);
  assert.equal(onBoard, 1);
  assert.equal(changed, 2);
  assert.equal(orders.A[0].landstarLoadId, '191163714');
  assert.ok(orders.A[1].landstarOffBoardAt, 'confirmed before, gone now: off the board');
  assert.equal(orders.A[2], map.A[2], 'just exported: the board may not show it yet');
  assert.equal(orders.A[3], map.A[3], 'never exported: untouched');
  assert.equal(applyBoardSnapshot(orders, snapshot, keyOf, now).changed, 0, 'second time: nothing changes');
});

test('a load back on the board loses its off-board mark; a stale snapshot is ignored', () => {
  const map = { A: [{ id: '1', landstarPosting: { key: 'k1' }, landstarExportedAt: '2026-11-28T15:00:00Z', landstarOffBoardAt: '2026-11-28T16:00:00Z' }] };
  const back = applyBoardSnapshot(map, { at, postings: { k1: { loadId: '9' } } }, keyOf, now);
  assert.equal(back.orders.A[0].landstarOffBoardAt, undefined);
  assert.equal(back.orders.A[0].landstarLoadId, '9');
  assert.equal(applyBoardSnapshot(map, { at: now - 20 * 60000, postings: {} }, keyOf, now).orders, map, 'older than 15 minutes: not trusted');
});

test('the TMS takes the rate the load is posted at on Landstar', () => {
  const now = Date.parse('2026-11-30T18:30:00Z');
  const keyOf = load => `${load.landstarPosting.originZip}|${load.landstarPosting.destZip}`;
  const load = { id: '24721788', status: 'OPEN', rateInput: '1762', rateSource: 'dat-api', landstarPosting: { originZip: '57301', destZip: '60134' }, landstarExportedAt: '2026-11-30T12:21:25Z' };
  const map = { 'R X O 2429200 - ATZ': [load], 'R X O 2429200 - SNB': [{ ...load, id: 'snb' }] };
  const snapshot = { at: now - 60000, postings: { '57301|60134': { loadId: '191000001', revenue: 1900 } } };
  const { orders } = applyBoardSnapshot(map, snapshot, keyOf, now, { skip: customer => /SNB$/.test(customer) });
  const updated = orders['R X O 2429200 - ATZ'][0];
  assert.equal(updated.rateInput, '1900');
  assert.equal(updated.rateSource, 'user-entered', 'a re-export posts exactly this rate');
  assert.deepEqual([updated.rateRaise.from, updated.rateRaise.to], [1762, 1900], 'the raise note shows what it replaced');
  assert.equal(updated.landstarLoadId, '191000001');
  assert.equal(orders['R X O 2429200 - SNB'], map['R X O 2429200 - SNB'], 'a skipped account is left alone');
  assert.equal(applyBoardSnapshot(orders, snapshot, keyOf, now).changed, 1, 'only the SNB copy (not skipped now) changes the second time');
  const same = applyBoardSnapshot({ a: [{ ...updated }] }, snapshot, keyOf, now);
  assert.equal(same.changed, 0, 'nothing changes when the rates already match');
});
