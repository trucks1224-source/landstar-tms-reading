import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { presplitBigList, snbChanges } from './_lib/bigListPresplit.js';

const HEADER = ['Order Number', 'Equipment Type', 'Brokerage Status', 'Origin - City', 'Origin - State', 'Origin - Zip', 'Destination - City', 'Destination - State', 'Destination - Zip', 'Weight', 'Pickup Time', 'Delivery Time', 'Loaded Miles'];
const ROWS = [
  ['900001', 'Van - 53 Feet', '02AVAIL', 'Dallas', 'TX', '75201', 'Tulsa', 'OK', '74103', '30000lbs', '12/14/2026 08:00', '12/14/2026 18:00', '257 miles'],
  ['900002', 'Van - 53 Feet', '02AVAIL', 'Atlanta', 'GA', '30303', 'Macon', 'GA', '31201', '30000lbs', '12/14/2026 08:00', '12/14/2026 18:00', '85 miles'],
  ['900005', 'Van - 53 Feet', '02AVAIL', 'Atlanta', 'GA', '30303', 'Columbus', 'OH', '43215', '30000lbs', '12/14/2026 08:00', '12/15/2026 18:00', '565 miles'],
  ['900006', 'Van - 53 Feet', '02AVAIL', 'Memphis', 'TN', '38103', 'Houston', 'TX', '77002', '30000lbs', '12/14/2026 08:00', '12/15/2026 18:00', '585 miles'],
  ['900007', 'Van - 53 Feet', '02AVAIL', 'Chicago', 'IL', '60601', 'Pittsburgh', 'PA', '15201', '30000lbs', '12/14/2026 08:00', '12/15/2026 18:00', '460 miles'],
  ['900003', 'Van - 53 Feet', '02AVAIL', 'Atlanta', 'GA', '30303', 'Denver', 'CO', '80202', '30000lbs', '12/14/2026 08:00', '12/16/2026 18:00', '1400 miles']
];
const buffer = () => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([HEADER, ...ROWS]), 'Loads');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
};
const fileMiles = load => Number(ROWS.find(row => row[0] === load.id)[12].match(/\d+/)[0]);

test('big list on the bot PC: only SNB\'s 450-900 non-Texas loads go to SNB, with a DAT rate, tagged big (12/09)', async () => {
  let saved = null;
  const oldSnb = [{ id: 'LOWES-1', snbList: 'lowes', snbLists: ['lowes'], status: 'OPEN' }];
  const result = await presplitBigList({
    buffer: buffer(), XLSX,
    getMiles: async load => fileMiles(load),
    getDatRate: async () => ({ rate: 2100, details: { rateType: 'SPOT' } }),
    readSnb: async () => oldSnb,
    writeSnb: async (next, before) => { saved = { next, before }; }
  });
  assert.equal(result.snb, 2);
  assert.equal(result.added, 2);
  const ids = saved.next.map(load => load.id).sort();
  assert.deepEqual(ids, ['900005', '900007', 'LOWES-1'], 'Ivan\'s other lists stay');
  const ohio = saved.next.find(load => load.id === '900005');
  // DAT's $2,100 less the van cut ($250 for $2,000-2,999; Daniel 2026-12-16 "Yes, cut them too").
  assert.equal(ohio.rateInput, '1850');
  assert.equal(ohio.datRateBeforeCut, 2100);
  assert.equal(ohio.rateSource, 'dat-api');
  assert.equal(ohio.snbList, 'big');
  assert.equal(ohio.status, 'OPEN');
  assert.equal(ohio.origZip, '30303');
  assert.match(ohio.planningComment, /driving miles calculated by Google Routes/);
});

test('Google down: SNB is still filled from the list\'s own miles', async () => {
  let saved = null;
  await presplitBigList({
    buffer: buffer(), XLSX,
    getMiles: async () => { throw new Error('quota'); },
    getDatRate: async () => ({ error: 'DAT down' }),
    readSnb: async () => [], writeSnb: async next => { saved = next; }
  });
  assert.deepEqual(saved.map(load => load.id).sort(), ['900005', '900007']);
  assert.match(saved[0].planningComment, /Google Routes unavailable; miles kept from the import/);
});

test('only changed SNB rows are saved; removed ones are deleted', () => {
  const before = [{ id: '1', a: 1 }, { id: '2', a: 2 }];
  const changes = snbChanges([{ id: '2', a: 2 }, { id: '3', a: 3 }], before);
  assert.deepEqual(changes.upsert.map(load => load.id), ['3']);
  assert.deepEqual(changes.remove, ['1']);
  assert.deepEqual(changes.order, ['2', '3']);
});
