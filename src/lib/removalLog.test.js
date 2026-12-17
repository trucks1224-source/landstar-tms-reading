import assert from 'node:assert/strict';
import test from 'node:test';
import { stackLines, createWriterLog, findRemovedLoads, buildRemovalRecord, MAX_LOADS_PER_RECORD } from './removalLog.js';

const stack = [
  'Error',
  '    at noteOrdersWriter (http://127.0.0.1:5173/src/lib/removalLog.js:20:5)',
  '    at setCustomerOrdersMap (http://127.0.0.1:5173/src/App.jsx?t=1797510000:2970:7)',
  '    at importScreenshotFile (http://127.0.0.1:5173/src/App.jsx?t=1797510000:5874:23)',
  '    at commitRoot (http://127.0.0.1:5173/node_modules/.vite/deps/react-dom.js?v=1:100:1)',
  '    at async syncDatAccount (http://127.0.0.1:5173/src/App.jsx?t=1797510000:5993:9)'
].join('\n');

test('a stack keeps only the TMS code lines, as file:line', () => {
  assert.deepEqual(stackLines(stack), [
    'setCustomerOrdersMap src/App.jsx:2970',
    'importScreenshotFile src/App.jsx:5874',
    'async syncDatAccount src/App.jsx:5993'
  ]);
  assert.deepEqual(stackLines('Error\n    at x (https://landstar-tms-reading.vercel.app/assets/index-Bw.js:1:2345)'), ['x assets/index-Bw.js:1:2345']);
  assert.deepEqual(stackLines(''), []);
});

test('the writer log groups repeats and keeps only the last 10 minutes', () => {
  let clock = 0;
  const log = createWriterLog({ now: () => clock });
  log.note('set', stack);
  clock = 1000;
  log.note('set', stack);
  assert.equal(log.peek().length, 1);
  assert.equal(log.peek()[0].count, 2);
  clock = 2000;
  log.note('save', 'Error\n    at persistAppData (http://127.0.0.1:5173/src/App.jsx:3112:1)');
  assert.equal(log.peek().length, 2);
  clock = 2000 + 11 * 60 * 1000;
  assert.deepEqual(log.take(), [], 'older than 10 minutes');
  log.note('set', stack);
  assert.equal(log.take().length, 1);
  assert.equal(log.take().length, 0, 'taken once');
});

test('removed loads are found per account, with what they were', () => {
  const kept = { id: '1', status: 'OPEN' };
  const prev = {
    'Para 1522166 - VAN': [kept, { id: '2298666', status: 'OPEN', fromDat: true, landstarPosting: { originZip: '02896' }, landstarExportedAt: '2026-12-17T13:43:00Z', landstarLoadId: '195049866', origZip: '02896', destZip: '46350', pickupTime: '12/18/2026 0800 - 1600' }],
    'R X O 2429200 - Flat': [{ id: '32370306', status: 'OPEN' }],
    'Nolan 965974 - VAN': [{ id: '9' }]
  };
  const next = {
    'Para 1522166 - VAN': [kept],
    'Nolan 965974 - VAN': prev['Nolan 965974 - VAN']
  };
  const removed = findRemovedLoads(prev, next);
  assert.deepEqual(removed.map(item => [item.customer, item.id, item.posted]), [
    ['Para 1522166 - VAN', '2298666', true],
    ['R X O 2429200 - Flat', '32370306', false]
  ]);
  assert.equal(removed[0].landstarLoadId, '195049866');
  assert.equal(removed[0].lane, '02896>46350');
  assert.equal(removed[0].pickup, '12/18/2026');
  assert.equal(removed[1].accountGone, true);
  assert.deepEqual(findRemovedLoads(prev, prev), [], 'nothing changed');
  assert.deepEqual(findRemovedLoads(null, next), []);
});

test('a record says how many went, how many were posted, and who changed the list', () => {
  assert.equal(buildRemovalRecord({ removed: [] }), null);
  const removed = Array.from({ length: MAX_LOADS_PER_RECORD + 5 }, (_, i) => ({ customer: 'A', id: String(i), posted: i < 2 }));
  const record = buildRemovalRecord({
    removed,
    writers: [{ at: 0, label: 'set', count: 3, lines: ['importScreenshotFile src/App.jsx:5874'] }],
    saveStack: stack,
    session: { host: '127.0.0.1:5173' },
    at: Date.UTC(2026, 11, 17, 13, 50)
  });
  assert.equal(record.count, MAX_LOADS_PER_RECORD + 5);
  assert.equal(record.posted, 2);
  assert.equal(record.loads.length, MAX_LOADS_PER_RECORD);
  assert.equal(record.more, 5);
  assert.deepEqual(record.byCustomer, { A: MAX_LOADS_PER_RECORD + 5 });
  assert.equal(record.writers[0].lines[0], 'importScreenshotFile src/App.jsx:5874');
  assert.equal(record.saveFrom[1], 'importScreenshotFile src/App.jsx:5874');
  assert.equal(record.at, '2026-12-17T13:50:00.000Z');
});
