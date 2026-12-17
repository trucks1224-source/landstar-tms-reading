const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

// Never touch the real queue file.
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unpost-'));
process.env.UNPOST_QUEUE_FILE = path.join(tempDir, 'queue.json');
// The tests' own posting code, so this PC's bot/agent-config.json (ANQ, SNB, QNX since
// 2026-11-23) never changes what counts as "mine" here.
process.env.AGENT_CONFIG_FILE = path.join(tempDir, 'agent-config.json');
fs.writeFileSync(process.env.AGENT_CONFIG_FILE, JSON.stringify({ postingCodes: ['ANQ'] }));
const { enqueue, readQueue } = require('./status-server');
const { findMatchingPostings, statesFor, claimUnpostQueue, processUnpostQueue } = require('./unpost');

const request = { originZip: '60007', destZip: '76063', pickupThru: '11/06/26 13:00', deliveryThru: '11/08/26 07:00', weight: 42000 };
const board = (id, overrides = {}) => ({
  LoadId: id, Agency: 'ANQ ', SourceSystemID: 'PORTAL', OriginZipCode: '60007', DestinationZipCode: '76063',
  PickupThruDateForDisplay: '11/06/26 13:00', DeliveryThruDateForDisplay: '11/08/26 07:00', Weight: 42000, ...overrides
});

test('only one worker can process removals at a time', () => {
  const release = claimUnpostQueue();
  assert.equal(typeof release, 'function');
  assert.equal(claimUnpostQueue(), null);
  release();
  const next = claimUnpostQueue();
  assert.equal(typeof next, 'function');
  next();
});

test('an empty queue releases its processing lock without opening a browser', async () => {
  assert.equal(await processUnpostQueue(null), 0);
  const release = claimUnpostQueue();
  assert.equal(typeof release, 'function');
  release();
});

test('matches the exported posting on ZIPs, pickup/delivery end and weight', () => {
  const matches = findMatchingPostings([
    board(1),
    board(2, { PickupThruDateForDisplay: '11/07/26 13:00' }),
    board(3, { Weight: 40000 }),
    board(4, { DestinationZipCode: '76064' }),
    board(5, { Agency: 'JDV' }),
    board(6, { SourceSystemID: 'AW' }),
    board(7, { Agency: 'SNB' })
  ], request);
  assert.deepEqual(matches.map(load => load.LoadId), [1], 'only your own code (ANQ here); JDV and SNB are other agents');
});

test('every one of your posting codes counts as yours (ANQ, SNB and QNX on Daniel\'s PC)', () => {
  const postings = [board(1), board(5, { Agency: 'JDV' }), board(6, { Agency: 'SNB', SourceSystemID: 'AW' }), board(7, { Agency: 'SNB' }), board(8, { Agency: 'QNX' })];
  assert.deepEqual(findMatchingPostings(postings, request, ['ANQ', 'SNB', 'QNX']).map(load => load.LoadId), [1, 7, 8],
    'SNB and QNX postings match; another agent (JDV) and SNB postings from the AW system never do');
});

test('searches only the origin states of the queued loads', () => {
  assert.deepEqual(statesFor([{ posting: { originZip: '60007' } }, { posting: { originZip: '76063' } }]).sort(), ['IL', 'TX']);
  assert.ok(statesFor([{ posting: { originZip: 'H3B 1A1' } }]).length > 50, 'unknown ZIP falls back to every state');
});

test('the queue keeps one entry per customer load and ignores incomplete requests', () => {
  assert.equal(enqueue([
    { customer: 'Para 1522166 - ATZ', loadId: '2282508', posting: request },
    { customer: 'Para 1522166 - ATZ', loadId: '2282508', posting: request },
    { customer: 'Para 1522166 - ATZ', loadId: '9', posting: { originZip: '60007' } }
  ]), 1);
  assert.equal(readQueue()[0].attempts, 0);
  assert.equal(readQueue()[0].posting.weight, 42000);
});

function removalHarness(afterCancellation) {
  let queue = [{ customer: 'Para', loadId: '1', posting: request }];
  let scans = 0;
  const cancellations = [];
  const calls = [];
  let failCancel = '';
  const trusted = [];
  const reports = [];
  const module = { exports: {} };
  const realRequire = require;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'unpost.js'), 'utf8'), {
    module, exports: module.exports, console, process,
    require: name => {
      if (name === './rate-check') return { openBoard: async () => ({}), OWN_POSTING_CODES: ['ANQ'] };
      if (name === './status-server') return {
        readQueue: () => queue, writeQueue: next => { queue = next; }, setStatus: () => {},
        reportRemovalResults: results => reports.push(...results),
        QUEUE_FILE: `${process.env.UNPOST_QUEUE_FILE}.mock`
      };
      if (name === './dedupe') return {
        STATES: ['IL'],
        listPostings: async () => ++scans === 1 ? [board(101), board(102)] : afterCancellation,
        cancelPostings: async (_page, ids, _log, options = {}) => {
          calls.push({ ids: Array.from(ids), batchSize: options.batchSize });
          Array.from(ids).forEach(id => { cancellations.push([id]); trusted.push(Array.from(options.trustedIds || [])); });
          if (failCancel) throw new Error(failCancel);
          return ids.length;
        }
      };
      return realRequire(name);
    }
  });
  return { run: () => module.exports.processUnpostQueue(null, { log: () => {} }), cancellations, calls, trusted, queue: () => queue, reports, setQueue: next => { queue = next; }, failCancelWith: text => { failCancel = text; } };
}

test('removals cancel individually and clear requests only after board verification', async () => {
  const worker = removalHarness([]);
  assert.equal(await worker.run(), 2);
  assert.deepEqual(worker.cancellations, [[101], [102]]);
  assert.equal(worker.queue().length, 0);
  assert.equal(JSON.stringify(worker.reports.map(item => [item.loadId, item.state])), JSON.stringify([['1', 'removed']]), 'the TMS hears the load was removed');
});

test('accepted cancellations still on the board stay queued and report a retry', async () => {
  const worker = removalHarness([board(102)]);
  await assert.rejects(worker.run(), /still on Landstar/);
  assert.equal(worker.queue().length, 1);
  assert.equal(worker.queue()[0].loadId, '1');
  assert.equal(worker.queue()[0].attempts, 1);
});

test('a posting still on Landstar after the last try is dropped and reported as failed', async () => {
  const worker = removalHarness([board(102)]);
  worker.setQueue([{ customer: 'Para', loadId: '1', posting: request, attempts: 2 }]);
  await assert.rejects(worker.run(), /still on Landstar/);
  assert.equal(worker.queue().length, 0);
  assert.equal(worker.reports[0].state, 'failed');
});

test('a posting the TMS confirmed as its own (same Landstar # and details) is trusted for removal', async () => {
  const worker = removalHarness([]);
  worker.setQueue([{ customer: 'Para', loadId: '1', posting: request, landstarLoadId: '102' }]);
  await worker.run();
  assert.deepEqual(worker.trusted, [['102'], ['102']], 'only #102: its Landstar # and details both match (once per posting)');
  const other = removalHarness([]);
  other.setQueue([{ customer: 'Para', loadId: '1', posting: request, landstarLoadId: '999' }]);
  await other.run();
  assert.deepEqual(other.trusted, [[], []], 'a Landstar # that does not match the details trusts nothing');
});

// Daniel 2026-12-15 ("1 through 5"): the portal was opened again for every posting (~6 s each); 849 postings
// a new big list dropped kept the removal bot busy for over an hour.
test('one pass opens the portal once for every posting, still removing them one per request', async () => {
  const worker = removalHarness([]);
  await worker.run();
  assert.equal(worker.calls.length, 1, 'one removal call for the whole pass');
  assert.deepEqual(worker.calls[0], { ids: [101, 102], batchSize: 1 });
});

test('a removal that stops early still checks the board: what went is done, the rest is tried again', async () => {
  const worker = removalHarness([board(102)]);
  worker.setQueue([
    { customer: 'Para', loadId: '1', posting: request },
    { customer: 'Para', loadId: '2', posting: { ...request, weight: 1 } }
  ]);
  worker.failCancelWith('Landstar refused the removal (HTTP 503): down');
  await assert.rejects(worker.run(), /HTTP 503/);
  // #1 matched 101 and 102; 102 is still up -> retried. #2 had no posting -> one try used.
  assert.deepEqual(worker.queue().map(item => [item.loadId, item.attempts]), [['1', 1], ['2', 1]]);
});

test('a load with no posting is looked for again in 5 minutes, not 10 seconds (Daniel 12/16)', () => {
  const { dueQueue, MISSING_RETRY_MS } = require('./unpost');
  assert.equal(MISSING_RETRY_MS, 5 * 60 * 1000);
  const queue = [{ loadId: '1' }, { loadId: '2', retryAt: 2000 }, { loadId: '3', retryAt: 500 }];
  assert.deepEqual(dueQueue(queue, 1000).map(item => item.loadId), ['1', '3']);
});
