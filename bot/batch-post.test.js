const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { recordFailedCreate, postableBatches, claimTry, postStuckBatches, MAX_TRIES } = require('./batch-post');

const file = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'batch-post-')), 'requests.json');
const draft = (draftId, batchId, listing = { equipmentTypes: [{ code: 'V' }] }) => ({ draftId, batchId, listing });

test("a stuck batch is posted only when every draft in it is a good load to post (Daniel 2026-12-07)", () => {
  const drafts = [
    draft('1', '369421'), draft('2', '369421'),
    draft('3', '369437'), draft('4', '369437'),
    draft('5', '369262', { equipmentTypes: [{ code: 'POWR', description: 'Power Only' }] }),
    draft('6', '369500')
  ];
  // 4 has a Landstar error (not in the good list); 5 is a power-only (UPS) load.
  assert.deepEqual(postableBatches(drafts, ['1', '2', '3', '5', '6']).map(batch => batch.batchId), ['369421', '369500']);
});

test('the page\'s own failed call is kept, and a batch is tried at most 3 times, 10 minutes apart', () => {
  const store = file();
  assert.equal(recordFailedCreate({ url: 'https://portal.landstaronline.com/loadboards/v1/bulkUpload/createAvailableLoads/369262', body: '{"x":1}', contentType: 'application/json' }, store, 1000), true);
  assert.equal(JSON.parse(fs.readFileSync(store, 'utf8'))['369262'].body, '{"x":1}');
  const t0 = 10 * 60 * 1000;
  assert.ok(claimTry('369262', store, t0));
  assert.equal(claimTry('369262', store, t0 + 60 * 1000), null, 'not again within 10 minutes');
  assert.ok(claimTry('369262', store, t0 + 11 * 60 * 1000));
  assert.ok(claimTry('369262', store, t0 + 22 * 60 * 1000));
  assert.equal(claimTry('369262', store, t0 + 33 * 60 * 1000), null, `${MAX_TRIES} tries at most`);
});

test('the repeat is the same call Landstar\'s page makes', async () => {
  const store = file();
  recordFailedCreate({ url: '/loadboards/v1/bulkUpload/createAvailableLoads/369421', body: '{"batch":369421}', contentType: 'application/json' }, store, Date.now());
  const calls = [];
  const page = { evaluate: async (fn, args) => { calls.push(args); return { status: 200, text: '' }; } };
  const results = await postStuckBatches(page, [{ batchId: '369421', draftIds: ['1', '2'] }], () => {}, store);
  assert.deepEqual(results, [{ batchId: '369421', status: 200, ok: true }]);
  assert.deepEqual(calls, [{ batchId: '369421', body: '{"batch":369421}', contentType: 'application/json' }]);
});
