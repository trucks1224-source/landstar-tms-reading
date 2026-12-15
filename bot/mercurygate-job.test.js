const test = require('node:test');
const assert = require('node:assert/strict');

test('RXO reference job: its own switch, practice by default, only the Customer Reference Number (12/14)', async () => {
  const { runMercuryGateJob, jobAllowed, REFERENCE_MODE } = require('./mercurygate-job');
  // Switched to save on 12/15 5 PM by Daniel ("switch the reference number to save").
  assert.equal(REFERENCE_MODE, 'save', 'the reference number saves for real since 12/15');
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

test('RXO delivery job: its own switch, waits for the full rate confirmation, types only into a "TBD" delivery of the right city (12/15)', async () => {
  const { runMercuryGateJob, jobAllowed, checkDeliveryStop, DELIVERY_MODE } = require('./mercurygate-job');
  assert.equal(DELIVERY_MODE, 'practice', 'the switch starts in practice: nothing is saved');
  assert.equal(jobAllowed({ step: 'delivery' }, { dispatch: false, referenceMode: 'off', deliveryMode: 'practice' }), true);
  assert.equal(jobAllowed({ step: 'delivery' }, { dispatch: true, referenceMode: 'save', deliveryMode: 'off' }), false);
  const drop = { kind: 'drop', name: 'P & G LIMA', address: '3875 RESERVOIR ROAD', city: 'Lima', state: 'OH', zip: '45801', early: { date: '12/19/2026', time: '08:00' }, late: { date: '12/19/2026', time: '08:00' }, references: ['PO 3547211'] };
  assert.deepEqual(checkDeliveryStop(['TBD\nTBD\nNewark, NJ 07114 US', 'TBD\nTBD\nLima, OH 45801 US'], drop), { fill: true });
  assert.match(checkDeliveryStop(['TBD Newark, NJ 07114', 'P & G LIMA 3875 RESERVOIR ROAD Lima, OH 45801 US'], drop).skip, /already filled/);
  // 12/15: the route shown twice (EL- and CL-) is one load; two different routes are not.
  assert.deepEqual(checkDeliveryStop(['Roanoke TX, US', 'TBD Ponca City OK, US', 'Roanoke TX, US', 'TBD Ponca City OK, US'], { ...drop, zip: '74601' }), { fill: true });
  assert.match(checkDeliveryStop(['Roanoke TX, US', 'TBD Ponca City OK, US', 'Dallas TX, US', 'TBD Tulsa OK, US'], drop).error, /shows 4 stops .*"Dallas TX, US"/);
  assert.match(checkDeliveryStop(['TBD Newark, NJ 07114', 'TBD TBD Tampa, FL 33619 US'], drop).error, /delivers to Lima, OH 45801/);
  assert.match(checkDeliveryStop(['a', 'b', 'c'], drop).error, /shows 3 stops/);
  assert.match(checkDeliveryStop([], drop).error, /shows 0 stops/);

  const calls = [];
  const closed = [];
  const screens = {
    openMercuryGate: async () => { calls.push('open'); },
    openLoadWindow: async (context, page, bill) => { calls.push(`load ${bill}`); return { close: async () => { closed.push('load'); } }; },
    stopTexts: async () => ['TBD TBD Newark, NJ 07114 US', 'TBD TBD Lima, OH 45801 US'],
    readRxoRateConfirmation: async (context, order) => { calls.push(`ratecon ${order}`); return { order, drop }; },
    fillStop: async (loadPage, index, stop, options) => { calls.push(`stop ${index} ${stop.name} | ${stop.address} | ${stop.zip} | ${stop.early.time}-${stop.late.time} dryRun=${options.dryRun}`); return { message: `Filled (practice) drop: ${stop.name}, LIMA 45801`, shot: 'x.png' }; }
  };
  const context = { newPage: async () => ({ close: async () => { closed.push('page'); } }) };
  const policy = { dispatch: false, referenceMode: 'off', deliveryMode: 'practice' };
  const done = [];
  const job = { loadId: '24996487', freightBill: '7459900', step: 'delivery' };
  const result = await runMercuryGateJob(context, job, { dryRun: true, log() {}, onStepDone: name => done.push(name), policy, screens });
  assert.deepEqual(calls, ['ratecon 24996487', 'open', 'load 7459900', 'stop 1 P & G LIMA | 3875 RESERVOIR ROAD | 45801 | 08:00-08:00 dryRun=true']);
  assert.equal(result.ok, true);
  assert.equal(result.results[0].message, 'Filled (practice) drop: P & G LIMA, LIMA 45801, 3875 RESERVOIR ROAD, 12/19/2026 08:00. Delivery number on the rate confirmation: PO 3547211 (not typed anywhere)');
  assert.deepEqual(done, [], 'practice never counts as saved');
  assert.deepEqual(closed, ['load', 'page']);

  // Only the "Tracking Required" rate confirmation so far: MercuryGate is not even opened.
  calls.length = 0;
  const waiting = await runMercuryGateJob(context, job, { dryRun: true, log() {}, policy, screens: { ...screens, readRxoRateConfirmation: async () => ({ waiting: true, message: 'not yet' }) } });
  assert.deepEqual(waiting, { ok: false, waiting: true, message: 'not yet', results: [] });
  assert.deepEqual(calls, []);
  // Already typed by hand: nothing is filled, and it is not an error.
  const skipped = await runMercuryGateJob(context, job, { dryRun: false, log() {}, onStepDone: name => done.push(name), policy: { ...policy, deliveryMode: 'save' }, screens: { ...screens, stopTexts: async () => ['TBD Newark, NJ 07114', 'P & G LIMA Lima, OH 45801'] } });
  assert.equal(skipped.ok, true);
  assert.equal(skipped.results[0].skipped, true);
  assert.equal(calls.some(call => call.startsWith('stop ')), false);
  assert.deepEqual(done, []);
  // Saved for real: counted once.
  await runMercuryGateJob(context, job, { dryRun: false, log() {}, onStepDone: name => done.push(name), policy: { ...policy, deliveryMode: 'save' }, screens });
  assert.deepEqual(done, ['delivery']);
  await assert.rejects(runMercuryGateJob(context, job, { policy: { dispatch: true, referenceMode: 'save', deliveryMode: 'off' }, screens }), /disabled/);
});
