const test = require('node:test');
const assert = require('node:assert/strict');

test('RXO reference job: its own switch, practice by default, only the Customer Reference Number (12/14)', async () => {
  const { runMercuryGateJob, jobAllowed, REFERENCE_MODE } = require('./mercurygate-job');
  assert.equal(REFERENCE_MODE, 'practice', 'the switch starts in practice: nothing is saved');
  assert.equal(jobAllowed({ step: 'reference' }, { dispatch: false, referenceMode: 'practice' }), true);
  assert.equal(jobAllowed({ step: 'reference' }, { dispatch: true, referenceMode: 'off' }), false);
  assert.equal(jobAllowed({ step: 'booked' }, { dispatch: false, referenceMode: 'save' }), false, 'dispatch jobs stay off with automatic dispatch off');
  const calls = [];
  const closed = [];
  const screens = {
    openMercuryGate: async () => { calls.push('open'); },
    openLoadWindow: async (context, page, bill) => { calls.push(`load ${bill}`); return { close: async () => { closed.push('load'); } }; },
    addCustomerReference: async (loadPage, order, options) => { calls.push(`reference ${order} dryRun=${options.dryRun}`); return { message: `Filled (practice) Customer Reference Number ${order}`, shot: 'x.png' }; }
  };
  const context = { newPage: async () => ({ close: async () => { closed.push('page'); } }) };
  const done = [];
  const result = await runMercuryGateJob(context, { loadId: '24996487', freightBill: '7457212', step: 'reference' },
    { dryRun: true, log() {}, onStepDone: name => done.push(name), policy: { dispatch: false, referenceMode: 'practice' }, screens });
  assert.deepEqual(calls, ['open', 'load 7457212', 'reference 24996487 dryRun=true']);
  assert.equal(result.ok, true);
  assert.deepEqual(done, [], 'practice never counts as saved');
  assert.deepEqual(closed, ['load', 'page']);
  await assert.rejects(runMercuryGateJob(context, { loadId: '1', freightBill: '2', step: 'reference' }, { policy: { dispatch: false, referenceMode: 'off' }, screens }), /disabled/);
  await assert.rejects(runMercuryGateJob(context, { loadId: '2283600', freightBill: '4431900', step: 'booked' }, { policy: { dispatch: false, referenceMode: 'save' }, screens }), /disabled/);
});
