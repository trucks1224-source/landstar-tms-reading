const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.MG_QUEUE_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-acc-')), 'queue.json');
const { enqueueMercuryGate, readMercuryGateQueue } = require('./status-server');
const { runMercuryGateJob, jobAllowed } = require('./mercurygate-job');

test('an accessorials job is queued with its charges, in its own switch mode', () => {
  enqueueMercuryGate([{ customer: 'AMERI 18347- ATZ', loadId: '2555744', freightBill: '7785171', step: 'accessorials', charges: [{ name: 'Loading', amount: 150 }, { name: 'Bad', amount: 0 }] }],
    { dispatch: false, referenceMode: 'off', deliveryMode: 'off', voidMode: 'off', chargesMode: 'practice' });
  const job = readMercuryGateQueue().find(item => item.step === 'accessorials');
  assert.deepEqual(job.charges, [{ name: 'Loading', amount: 150 }]);
  assert.equal(job.mode, 'practice');
  assert.equal(jobAllowed(job, { chargesMode: 'off' }), false);
  assert.equal(jobAllowed(job, { chargesMode: 'practice' }), true);
});

test('the accessorials step opens MercuryGate and adds the charges (practice by default)', async () => {
  const calls = [];
  const context = { newPage: async () => ({ close: async () => {} }) };
  const screens = {
    openMercuryGate: async () => calls.push('open'),
    addAccessorials: async (page, bill, charges, options) => { calls.push([bill, charges, options.dryRun]); return { message: 'ok' }; }
  };
  const outcome = await runMercuryGateJob(context, { step: 'accessorials', loadId: '2555744', freightBill: '7785171', charges: [{ name: 'Loading', amount: 150 }] },
    { screens, policy: { chargesMode: 'practice' } });
  assert.equal(outcome.ok, true);
  assert.deepEqual(calls, ['open', ['7785171', [{ name: 'Loading', amount: 150 }], true]]);
});
