import test from 'node:test';
import assert from 'node:assert/strict';
import { landstarExportChunks, isSameZipRecord } from './exportChunks.js';

const row = (id, from, to) => ({ id, 'Origin Zipcode(Required)': from, 'Destination Zipcode(Required)': to });

// Daniel 2026-12-08: a Goodyear 85395 -> Goodyear 85395 load crashed Landstar's check
// ("divide by zero") and sank all 25 loads of its file.
test('a same-ZIP load goes in a file by itself; the rest stay 25 per file', () => {
  const rows = Array.from({ length: 52 }, (_, i) => row(i, '60062', '01580'));
  rows.splice(10, 0, row('goodyear', '85395', '85395'));
  const chunks = landstarExportChunks(rows, 25);
  assert.deepEqual(chunks.map(chunk => chunk.length), [25, 25, 2, 1]);
  assert.deepEqual(chunks.at(-1).map(r => r.id), ['goodyear']);
  assert.equal(chunks.flat().length, 53, 'no load is dropped');
});

test('same-ZIP check: 5-digit ZIPs, blanks never match', () => {
  assert.equal(isSameZipRecord(row(1, '85395', '85395-1234')), true);
  assert.equal(isSameZipRecord(row(1, '85395', '85396')), false);
  assert.equal(isSameZipRecord(row(1, '', '')), false);
  assert.deepEqual(landstarExportChunks([], 25), []);
});
