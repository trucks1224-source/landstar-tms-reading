const test = require('node:test');
const assert = require('node:assert/strict');
const { batchTimings } = require('./import-timing');

const t = (h, m) => new Date(2026, 10, 28, h, m).getTime();

test('timing per batch of chat lists: pickup, TMS import+export, rate check+upload', () => {
  const lists = [
    { label: 'big list', savedAt: t(9, 58), takenAt: t(9, 59) },
    { label: 'reefer', savedAt: t(9, 59), takenAt: t(10, 0) },
    { label: 'big list', savedAt: t(12, 7) }
  ];
  const rows = batchTimings(lists, [t(10, 2), t(10, 5), t(12, 41)], [t(10, 3), t(10, 26), t(12, 54)]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0].labels, ['big list', 'reefer']);
  assert.equal(rows[0].pickup, 2);
  assert.equal(rows[0].tms, 2);
  assert.equal(rows[0].boards, 24);
  assert.equal(rows[0].total, 28);
  assert.equal(rows[1].pickup, null, 'no takenAt yet');
  assert.equal(rows[1].tms, 34);
});
