import assert from 'node:assert/strict';
import test from 'node:test';
import { exportsToday, countExport, overExportLimit, boardMismatches, describeMismatches, morningReport } from './exportGuard.js';

const now = new Date(2026, 11, 17, 10, 0).getTime();
const yesterday = new Date(2026, 11, 16, 10, 0).getTime();

test('a load exported 3 times today is not exported again by itself (Daniel 12/16)', () => {
  let load = { id: '1' };
  load = countExport(load, now);
  load = countExport(load, now);
  assert.equal(overExportLimit(load, now), false);
  load = countExport(load, now);
  assert.equal(exportsToday(load, now), 3);
  assert.equal(overExportLimit(load, now), true);
  assert.equal(exportsToday(countExport({ id: '2' }, yesterday), now), 0, 'a new day starts over');
});

test('TMS vs Landstar: exported loads the board does not show, and postings no load claims', () => {
  const keyOf = load => load.landstarPosting.key;
  const snapshot = { postings: { A: {}, B: {}, C: {} } };
  const old = new Date(now - 60 * 60 * 1000).toISOString();
  const map = {
    'R X O 2429200 - VAN': [
      { id: '1', status: 'OPEN', landstarExportedAt: old, landstarPosting: { key: 'A' }, pickupTime: '12/18/2026 0800' },
      { id: '2', status: 'OPEN', landstarExportedAt: old, landstarPosting: { key: 'Z' }, pickupTime: '12/18/2026 0800' },
      { id: '3', status: 'OPEN', landstarExportedAt: new Date(now - 10 * 60000).toISOString(), landstarPosting: { key: 'Y' }, pickupTime: '12/18/2026 0800' },
      { id: '4', status: 'BOOKED', landstarExportedAt: old, landstarPosting: { key: 'X' }, pickupTime: '12/18/2026 0800' },
      { id: '5', status: 'OPEN', landstarExportedAt: old, landstarPosting: { key: 'W' }, landstarOffBoardAt: old, pickupTime: '12/18/2026 0800' },
      { id: '6', status: 'OPEN', landstarExportedAt: old, landstarPosting: { key: 'V' }, landstarRemoval: { state: 'done', at: old }, pickupTime: '12/18/2026 0800' }
    ],
    'R X O 2429200 - SNB': [{ id: '9', status: 'OPEN', landstarExportedAt: old, landstarPosting: { key: 'B' } }]
  };
  const result = boardMismatches(map, snapshot, keyOf, { skip: name => / - SNB$/.test(name), now });
  assert.deepEqual(result.notOnBoard, { 'R X O 2429200 - VAN': ['2'] }, 'only #2: exported an hour ago and not on the board');
  assert.equal(result.notInTms, 2, 'B (a skipped list) and C');
  assert.match(describeMismatches(result), /1 load your TMS shows as exported is not on Landstar: R X O 2429200 - VAN: 1 \(2\)\. 2 postings on Landstar/);
  assert.equal(describeMismatches({ notOnBoard: {}, notInTms: 0 }), '');
});

test('the morning report lists posted counts, accounts with none, sign-ins and loads with no rate', () => {
  const today = new Date(now - 2 * 60 * 60 * 1000).toISOString();
  const text = morningReport({
    'R X O 2429200 - VAN': [{ status: 'OPEN', rateInput: '1500', landstarExportedAt: today, pickupTime: '12/18/2026 0800' }],
    'Para 1522166 - VAN': [{ status: 'OPEN', rateInput: '', pickupTime: '12/18/2026 0800' }]
  }, { now, botsNeedingSignIn: ['removal bot'] });
  assert.equal(text, '☀️ Morning report: posted today: R X O 2429200 - VAN 1. No loads posted yet: Para 1522166 - VAN. Waiting for a Landstar sign-in: removal bot. 1 open load has no rate.');
});
