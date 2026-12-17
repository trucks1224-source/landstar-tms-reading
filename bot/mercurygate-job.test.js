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
  // Switched to save on 12/16 by Daniel ("Switch both to save").
  assert.equal(DELIVERY_MODE, 'save');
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
  assert.equal(result.results[0].message, 'Filled (practice) drop: P & G LIMA, LIMA 45801, 3875 RESERVOIR ROAD, 12/19/2026 08:00. Comments: PO 3547211');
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

// Daniel 2026-12-16 (his video "how to add a stop"): the existing TBD delivery gets the drop with its ZIP, the others are added with
// Append New Drop in rate-confirmation order, and every stop's Comments get its Reference # box.
test('RXO delivery job: a multi-stop load fills the TBD delivery and appends the other drops with their references', async () => {
  const { runMercuryGateJob } = require('./mercurygate-job');
  const stop = (name, address, city, zip, time, references) => ({ kind: 'drop', name, address, city, state: 'TX', zip, early: { date: '12/17/2026', time }, late: { date: '12/17/2026', time }, references });
  const drops = [
    stop('**GG Distributing - Longview', '12621 FM-3311', 'Tyler', '75708', '09:30', ['LK -95.1844', 'SI 2650112149', 'PO 31420277']),
    stop('**ANDREWS DIST OF NORTH TEXAS', '1300 ANDREWS PKWY BLDG A', 'Allen', '75002', '05:30', ['PO 31420241']),
    stop('Keg 1 North Texas', '213 Patriot Drive', 'Weatherford', '76087', '13:00', ['PO 31420215'])
  ];
  const calls = [];
  const screens = {
    openMercuryGate: async () => {},
    openLoadWindow: async () => ({ close: async () => {} }),
    stopTexts: async () => ['La Porte TX 77571', 'TBD Weatherford, TX 76087 US'],
    readRxoRateConfirmation: async () => ({ order: '24959775', drops, drop: drops[2] }),
    fillStop: async (page, index, s) => { calls.push(['fill', s.city, s.comments]); return { message: `Filled (practice) drop: ${s.name}` }; },
    appendDrop: async (page, s) => { calls.push(['append', s.city, s.comments]); return { message: `Filled (practice) extra delivery: ${s.name}` }; }
  };
  const context = { newPage: async () => ({ close: async () => {} }) };
  const result = await runMercuryGateJob(context, { step: 'delivery', loadId: '24959775', freightBill: '7656648' }, { dryRun: true, screens, policy: { deliveryMode: 'practice' }, log: () => {} });
  assert.equal(result.ok, true);
  assert.deepEqual(calls, [
    ['fill', 'Weatherford', 'PO 31420215'],
    ['append', 'Tyler', 'LK -95.1844\nSI 2650112149\nPO 31420277'],
    ['append', 'Allen', 'PO 31420241']
  ]);
});

// 12/16: freight bill 194893427 (RXO 24959775) after Daniel added GG Distributing by hand: 6 panels (EL and CL), Baytown, a TBD
// Weatherford under 76085, and GG Distributing. GG is left alone, Weatherford gets Keg 1, Allen is appended.
test('RXO delivery job: stops already added by hand are kept, the TBD one is filled, the missing ones are appended', () => {
  const { planDeliveryStops } = require('./mercurygate-job');
  const drop = (name, city, zip) => ({ name, city, zip, state: 'TX', references: [] });
  const gg = drop('**GG Distributing - Longview', 'Tyler', '75708');
  const allen = drop('**ANDREWS DIST OF NORTH TEXAS', 'Allen', '75002');
  const keg = drop('Keg 1 North Texas', 'Weatherford', '76087');
  const route = ['TBD TBD Baytown, TX 77520 US Location comment', 'TBD TBD Weatherford, TX 76085 US Location comment', '**GG Distributing - Longview 12621 FM-3311 Tyler, TX 75708 US'];
  const plan = planDeliveryStops([...route, ...route], [gg, allen, keg]);
  assert.equal(plan.error, undefined);
  assert.deepEqual(plan.kept, [gg]);
  assert.equal(plan.fill.index, 1);
  assert.equal(plan.fill.drop, keg);
  assert.deepEqual(plan.append, [allen]);
  // A named stop that is not on the rate confirmation: nothing is typed.
  assert.match(planDeliveryStops([route[0], 'ACME 1 Main St Dallas, TX 75201 US'], [gg]).error, /not on the RXO rate confirmation/);
});

// Daniel 2026-12-16 (video "here is how you void loads"): Remove capacity voids the load in MercuryGate; its own switch.
test('void job: its own switch, practice by default, only the void', async () => {
  const { runMercuryGateJob, jobAllowed, VOID_MODE } = require('./mercurygate-job');
  assert.equal(VOID_MODE, 'save', 'switched to save on 12/16 by Daniel');
  assert.equal(jobAllowed({ step: 'void' }, { dispatch: false, referenceMode: 'off', deliveryMode: 'off', voidMode: 'practice' }), true);
  assert.equal(jobAllowed({ step: 'void' }, { dispatch: true, voidMode: 'off' }), false);
  const calls = [];
  const screens = { openMercuryGate: async () => calls.push('open'), voidLoad: async (page, bill, options) => { calls.push(`void ${bill} dryRun=${options.dryRun}`); return { message: 'Practice: Void is ready' }; } };
  const context = { newPage: async () => ({ close: async () => {} }) };
  const result = await runMercuryGateJob(context, { step: 'void', loadId: '32301014', freightBill: '194893427' }, { dryRun: true, screens, policy: { voidMode: 'practice' }, log: () => {} });
  assert.equal(result.ok, true);
  assert.deepEqual(calls, ['open', 'void 194893427 dryRun=true']);
});

test("the pickup is filled with a matching MercuryGate location while it says TBD, practice first (Daniel's video 12/16)", async () => {
  const { runMercuryGateJob, PICKUP_MODE } = require('./mercurygate-job');
  const { pickLocationRow } = require('./mercurygate');
  assert.equal(PICKUP_MODE, 'save', 'Daniel said save 12/16 9:10 PM');
  const pickup = { kind: 'pickup', name: 'American Colloid', address: '210 Manchester St', city: 'York', state: 'PA', zip: '17401', early: { date: '01/05/2027', time: '08:00' }, late: { date: '01/05/2027', time: '16:00' }, references: [] };
  // The rows of the "Select Location" window: any row with the same name and address is fine.
  assert.equal(pickLocationRow(['1902871-SC Shipper/Consignee American Colloid 210 Manchester St York PA', '2242926-SC Shipper/Consignee American Colloid 210 Manchester St York PA'], pickup), 0);
  assert.equal(pickLocationRow(['1111 Shipper Acme Foods 210 Manchester St York PA', '2222 Shipper American Colloid 999 Other Rd York PA'], pickup), -1, 'name or address differ: none');
  const drop = { kind: 'drop', name: 'P & G LIMA', address: '3875 RESERVOIR ROAD', city: 'Lima', state: 'OH', zip: '45801', early: { date: '12/19/2026', time: '08:00' }, late: { date: '12/19/2026', time: '08:00' }, references: [] };
  const calls = [];
  let texts = ['TBD York, PA 17401 US', 'TBD TBD Lima, OH 45801 US'];
  const screens = {
    openMercuryGate: async () => {},
    openLoadWindow: async () => ({ close: async () => {} }),
    stopTexts: async () => texts,
    readRxoRateConfirmation: async order => ({ order, pickup, drop }),
    fillPickupStop: async (loadPage, stop, options) => { calls.push(`pickup ${stop.name} dryRun=${options.dryRun}`); return { message: 'Filled (practice) pickup: American Colloid' }; },
    fillStop: async (loadPage, index, stop) => { calls.push(`stop ${index} ${stop.name}`); return { message: 'ok' }; }
  };
  const context = { newPage: async () => ({ close: async () => {} }) };
  const job = { loadId: '24996487', freightBill: '7459900', step: 'delivery' };
  await runMercuryGateJob(context, job, { dryRun: false, log() {}, policy: { deliveryMode: 'save', pickupMode: 'practice' }, screens });
  assert.deepEqual(calls, ['pickup American Colloid dryRun=true', 'stop 1 P & G LIMA'], 'pickup in practice even when the delivery saves');
  calls.length = 0;
  texts = ['American Colloid 210 Manchester St York, PA 17401', 'TBD TBD Lima, OH 45801 US'];
  await runMercuryGateJob(context, job, { dryRun: false, log() {}, policy: { deliveryMode: 'save', pickupMode: 'save' }, screens });
  assert.deepEqual(calls, ['stop 1 P & G LIMA'], 'a pickup already named is left alone');
});

test("Para loads get the delivery from Para's own rate confirmation, only while it says TBD (Daniel 12/16)", async () => {
  const { runMercuryGateJob } = require('./mercurygate-job');
  const drop = { name: 'WALMART DC 6094', address: '100 DC DRIVE', city: 'Bedford', state: 'PA', zip: '15522', early: { date: '12/18/2026', time: '06:00' }, late: { date: '12/18/2026', time: '06:00' }, comments: '' };
  const calls = [];
  const screens = {
    openMercuryGate: async () => {},
    openLoadWindow: async () => ({ close: async () => {} }),
    stopTexts: async () => ['Chemtrade Augusta, GA 30906', 'TBD TBD Bedford, PA 15522 US'],
    readRxoRateConfirmation: async () => { calls.push('rxo'); return {}; },
    readParaRateConfirmation: async (context, order) => { calls.push(`para ${order}`); return { order, pickup: { name: 'Chemtrade' }, drop }; },
    fillPickupStop: async () => { calls.push('pickup'); return { message: 'x' }; },
    fillStop: async (loadPage, index, stop, options) => { calls.push(`stop ${index} ${stop.name} dryRun=${options.dryRun}`); return { message: 'Saved drop' }; }
  };
  const context = { newPage: async () => ({ close: async () => {} }) };
  const result = await runMercuryGateJob(context, { customer: 'Para 1522166 - HAZ', loadId: '2283600', freightBill: '7368843', step: 'delivery' },
    { dryRun: false, log() {}, policy: { deliveryMode: 'save', pickupMode: 'save' }, screens });
  assert.equal(result.ok, true);
  assert.deepEqual(calls, ['para 2283600', 'stop 1 WALMART DC 6094 dryRun=false'], "Para's rate confirmation; its pickup is already named here, so no pickup step");
});

test('12/17 RXO 25021572: sent again with the delivery already saved, the TBD pickup is still done', async () => {
  const { runMercuryGateJob } = require('./mercurygate-job');
  const drop = { kind: 'drop', name: 'ATT - OLATHE', address: '15405 S KEELER ST', city: 'Olathe', state: 'KS', zip: '66062', early: { date: '12/21/2026', time: '08:00' }, late: { date: '12/21/2026', time: '14:00' }, references: [] };
  const pickup = { kind: 'pickup', name: 'SHIPPER', address: '10 MAIN ST', city: 'McAlester', state: 'OK', zip: '74501', early: { date: '12/18/2026', time: '08:00' }, late: { date: '12/18/2026', time: '14:00' } };
  const calls = [];
  const screens = {
    openMercuryGate: async () => {},
    openLoadWindow: async () => ({ close: async () => {} }),
    stopTexts: async () => ['TBD TBD McAlester, OK 74501 US', 'ATT - OLATHE 15405 S KEELER ST Olathe, KS 66062 US'],
    readRxoRateConfirmation: async order => ({ order, drop, pickup }),
    fillPickupStop: async (loadPage, stop) => { calls.push(`pickup ${stop.name}`); return { message: 'Saved pickup' }; },
    fillStop: async () => { calls.push('delivery typed again'); return { message: 'x' }; }
  };
  const context = { newPage: async () => ({ close: async () => {} }) };
  const result = await runMercuryGateJob(context, { loadId: '25021572', freightBill: '7748745', step: 'delivery' },
    { dryRun: false, log() {}, onStepDone() {}, policy: { dispatch: false, referenceMode: 'off', deliveryMode: 'save', pickupMode: 'save' }, screens });
  assert.deepEqual(calls, ['pickup SHIPPER']);
  assert.equal(result.ok, true);
  assert.match(result.results.at(-1).message, /already filled/);
});

test('12/17 Para 2296909: INEOS BARTOW picks an Ineos row at 2801 State Road (Daniel picked one by hand)', () => {
  const { pickLocationRow } = require('./mercurygate');
  const rows = ['286733-SC\tShipper/Consignee\tAlta Performance\t2801 State Road 60 W\t\tBartow\tFL', '2091309-SC\tShipper/Consignee\tAshland Chemical\t2801 State Road 60 W\t\tBartow\tFL',
    '2726985-SC\tShipper/Consignee\tIneos Composites\t2801 State Road 60 W\t\tBartow\tFL', '2726984-SC\tShipper/Consignee\tIneos Composites\t2801 State Road 60 W\t\tBartow\tFL', '2743363-SC\tShipper/Consignee\tIneos Chemical\t2801 Fl 60 W\t\tBartow\tFL'];
  assert.equal(pickLocationRow(rows, { name: 'INEOS BARTOW', address: '2801 STATE ROAD 60 WEST' }), 2);
});

test('12/17 AMERI: delivery from its Para-style rate confirmation, and its pickup (Daniel\'s video 12/17)', async () => {
  const { runMercuryGateJob } = require('./mercurygate-job');
  const drop = { kind: 'drop', name: 'MENARDS', address: '5101 MENARD DR', city: 'Eau Claire', state: 'WI', zip: '54703', early: { date: '12/29/2026', time: '07:00' }, late: { date: '12/29/2026', time: '07:00' } };
  const calls = [];
  const screens = {
    openMercuryGate: async () => {}, openLoadWindow: async () => ({ close: async () => {} }),
    stopTexts: async () => ['TBD TBD Cedarburg, WI 53012 US', 'TBD TBD Eau Claire, WI 54703 US'],
    readParaRateConfirmation: async (context, order) => { calls.push(`ratecon ${order}`); return { order, drop, pickup: { name: 'GHL', address: 'N144 W5660 PIONEER ROAD' } }; },
    readRxoRateConfirmation: async () => { throw new Error('RXO reader must not be used for AMERI'); },
    fillPickupStop: async () => { calls.push('pickup'); return { message: 'x' }; },
    fillStop: async (loadPage, index, stop) => { calls.push(`delivery ${stop.name}`); return { message: 'Saved delivery' }; }
  };
  const result = await runMercuryGateJob({ newPage: async () => ({ close: async () => {} }) }, { customer: 'AMERI 18347- ATZ', loadId: '2555415', freightBill: '7000001', step: 'delivery' },
    { dryRun: false, log() {}, onStepDone() {}, policy: { dispatch: false, referenceMode: 'off', deliveryMode: 'save', pickupMode: 'save' }, screens });
  assert.deepEqual(calls, ['ratecon 2555415', 'pickup', 'delivery MENARDS']);
  assert.equal(result.ok, true);
});

test('freight bill sync jobs: times on filled stops, the rate on the Customer Rate (12/17)', async () => {
  const { runMercuryGateJob, jobAllowed } = require('./mercurygate-job');
  assert.equal(jobAllowed({ step: 'times' }, { syncMode: 'off' }), false);
  assert.equal(jobAllowed({ step: 'rate' }, { syncMode: 'save' }), true);
  const calls = [];
  const page = { close: async () => {} };
  const context = { newPage: async () => page };
  const screens = {
    openMercuryGate: async () => {}, openLoadWindow: async () => ({ close: async () => {} }),
    editStopTimes: async (loadPage, index, window, options) => { calls.push(['times', index, window.early.time, options.dryRun]); return { message: `Changed ${options.label}` }; },
    setCustomerRate: async (p, bill, amount, options) => { calls.push(['rate', bill, amount, options.dryRun]); return { message: 'rate' }; }
  };
  const w = { early: { date: '12/18/2026', time: '13:00' }, late: { date: '12/18/2026', time: '13:00' } };
  const times = await runMercuryGateJob(context, { loadId: '2298551', freightBill: '7817510', step: 'times', times: { pickup: null, drop: w } }, { dryRun: false, screens, policy: {} });
  assert.equal(times.ok, true);
  const rate = await runMercuryGateJob(context, { loadId: '2298551', freightBill: '7817510', step: 'rate', amount: 1800 }, { dryRun: false, screens });
  assert.equal(rate.ok, true);
  assert.deepEqual(calls, [['times', 'last', '13:00', false], ['rate', '7817510', 1800, false]]);
});
