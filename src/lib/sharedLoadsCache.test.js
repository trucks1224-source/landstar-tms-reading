import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeSharedRows, changesSince, newestUpdate, toCacheRows, OVERLAP_MS, CACHE_MAX_AGE_MS, readSharedCache } from './sharedLoadsCache.js';

// Daniel 2026-12-15 ("you can do one through 4": faster opening): only the shared loads changed since the
// last read are downloaded; the rest come from this browser's copy.
test('the copy plus the changed rows give the whole table; a row the copy lacks means read everything', () => {
  const cached = toCacheRows([
    { customer_name: 'A', load_id: '1', data: 'old1', updated_at: '2026-12-15T10:00:00Z' },
    { customer_name: 'A', load_id: '2', data: 'old2', updated_at: '2026-12-15T10:00:00Z' },
    { customer_name: 'B', load_id: '9', data: 'gone', updated_at: '2026-12-15T10:00:00Z' }
  ]);
  const ids = [{ customer_name: 'A', load_id: '1' }, { customer_name: 'A', load_id: '2' }, { customer_name: 'A', load_id: '3' }];
  const changed = [
    { customer_name: 'A', load_id: '2', data: 'new2', updated_at: '2026-12-15T12:00:00Z' },
    { customer_name: 'A', load_id: '3', data: 'new3', updated_at: '2026-12-15T12:05:00Z' }
  ];
  const rows = mergeSharedRows(cached, ids, changed);
  assert.deepEqual(rows.map(row => `${row.load_id}=${row.data}`), ['1=old1', '2=new2', '3=new3'], 'a deleted row (B 9) is gone, a changed one is new');
  assert.equal(newestUpdate(rows), '2026-12-15T12:05:00Z');
  assert.equal(mergeSharedRows(cached, [...ids, { customer_name: 'C', load_id: '4' }], changed), null, 'unknown row: read everything');
  assert.equal(mergeSharedRows([], [], []).length, 0);
});

test('when the short read is used, and from what time', async () => {
  const now = Date.parse('2026-12-15T13:00:00Z');
  const cache = { rows: [], syncedAt: '2026-12-15T12:00:00Z', savedAt: now - 60000 };
  assert.equal(changesSince(cache, now), new Date(Date.parse('2026-12-15T12:00:00Z') - OVERLAP_MS).toISOString());
  assert.equal(changesSince({ ...cache, savedAt: now - CACHE_MAX_AGE_MS - 1 }, now), '', 'too old');
  assert.equal(changesSince({ ...cache, syncedAt: '' }, now), '');
  assert.equal(changesSince(null, now), '');
  assert.equal(await readSharedCache('u1'), null, 'no IndexedDB (here): no copy, everything is read');
});
