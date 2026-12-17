const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { appendRemoval, readRemovals } = require('./load-removals');

test('removal records go one per line in the day\'s file and read back newest last', () => {
  const logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'removals-'));
  const now = new Date(2026, 11, 17, 8, 50).getTime();
  assert.equal(appendRemoval({ loads: [] }, { now, logDir }), false, 'nothing removed: nothing written');
  assert.equal(appendRemoval(null, { now, logDir }), false);
  assert.equal(appendRemoval({ count: 1, loads: [{ id: '2298666' }] }, { now, logDir }), true);
  assert.equal(appendRemoval({ count: 2, loads: [{ id: '1' }, { id: '2' }] }, { now: now + 1000, logDir }), true);
  const read = readRemovals({ now, logDir });
  assert.equal(read.date, '2026-12-17');
  assert.equal(read.total, 2);
  assert.deepEqual(read.records.map(record => record.count), [1, 2]);
  assert.ok(read.records[0].received);
  assert.equal(readRemovals({ now, logDir, limit: 1 }).records[0].count, 2, 'the last one');
  assert.deepEqual(readRemovals({ date: '2026-12-16', now, logDir }).records, [], 'another day');
  fs.rmSync(logDir, { recursive: true, force: true });
});
