import test from 'node:test';
import assert from 'node:assert/strict';
import { addRecent, recentChips } from './recentLoads.js';

test('recent loads: last opened first, once each, then loads booked in the last day (12/10)', async () => {
  let list = addRecent([], 'A', '1', 1);
  list = addRecent(list, 'B', '2', 2);
  list = addRecent(list, 'A', '1', 3);
  assert.deepEqual(list.map(item => item.id), ['1', '2']);
  const now = Date.parse('2026-12-10T20:00:00Z');
  const map = { A: [{ id: '1', origCity: 'DALLAS', destCity: 'MIAMI' }], B: [], C: [{ id: '9', status: 'BOOKED', bookedAt: '2026-12-10T15:00:00Z' }, { id: '8', status: 'BOOKED', bookedAt: '2026-12-01T15:00:00Z' }] };
  const chips = recentChips(list, map, now);
  assert.deepEqual(chips.map(chip => `${chip.kind}:${chip.load.id}`), ['opened:1', 'booked:9'], 'a deleted load and an old booking are left out');
});
