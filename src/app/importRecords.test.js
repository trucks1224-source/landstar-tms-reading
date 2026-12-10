import test from 'node:test';
import assert from 'node:assert/strict';
import { addImportRecord, unaccountedRows, describeImport, todaysImports } from './importRecords.js';

test('import record: where every row of a list went, and rows nobody explains (12/10)', () => {
  const now = Date.parse('2026-12-10T22:00:00Z');
  let records = addImportRecord([{ at: '2026-11-20T10:00:00Z', account: 'old' }], {
    at: '2026-12-10T21:00:00Z', account: 'R X O 2429200 - VAN', source: 'chat', label: 'big list', files: ['allLoadsSearch_Export.xlsx'],
    rows: 70, listed: 41, toSnb: 20, removed: 3, skipped: { Mexico: 5, duplicates: 2, 'not flatbed': 0 }
  }, now);
  assert.equal(records.length, 1, 'older than 14 days is dropped');
  assert.equal(unaccountedRows(records[0]), 2);
  assert.equal(describeImport(records[0]), '70 rows: 41 in this list, 20 to SNB, 7 skipped (5 Mexico, 2 duplicates), 3 old loads came off, ⚠ 2 rows not accounted for');
  records = addImportRecord(records, { at: '2026-12-10T21:30:00Z', account: 'R X O 2429200 - REEFER', rows: 10, listed: 10 }, now);
  assert.equal(unaccountedRows(records[1]), 0);
  assert.deepEqual(todaysImports(records, new Date(2026, 11, 10, 18)).map(item => item.account), ['R X O 2429200 - REEFER', 'R X O 2429200 - VAN']);
});
