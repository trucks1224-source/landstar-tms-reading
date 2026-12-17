import test from 'node:test';
import assert from 'node:assert/strict';
import { compactLoads, findActionLoad, applyAssistantAction, describeAction, needsConfirm, APP_ACTIONS, relevantLoads } from './assistantActions.js';

const now = new Date(2026, 10, 28, 10, 0);
const map = { 'Para 1522166 - HAZ': [
  { id: '2274611', status: 'OPEN', landstarLoadId: '191000777', origCity: 'LAREDO', origSt: 'TX', destCity: 'EDISON', destSt: 'NJ', pickupTime: '11/30/2026 0800', driverPhone: '5551112222' },
  { id: '2274000', status: 'OPEN', origCity: 'A', origSt: 'PA', destCity: 'B', destSt: 'OH', pickupTime: '11/01/2026 0800' },
  { id: '2274999', status: 'BOOKED', driver: 'Mike', origCity: 'C', origSt: 'PA', destCity: 'D', destSt: 'OH', pickupTime: '11/26/2026', deliveryTime: '11/27/2026', rateInput: '1800' }
] };

test('the assistant sees current loads, without phone numbers', () => {
  const lines = compactLoads(map, now);
  assert.equal(lines.length, 2, 'an old open load is left out');
  assert.match(lines[0], /id=2274611 \| landstar=191000777 \| status=OPEN/);
  assert.doesNotMatch(lines.join('\n'), /5551112222/);
});

test('loads are found by order # or Landstar #', () => {
  assert.equal(findActionLoad(map, { loadId: '191000777' }).load.id, '2274611');
  assert.equal(findActionLoad(map, { loadId: '2274999' }).load.driver, 'Mike');
  assert.equal(findActionLoad(map, { loadId: '1' }), null);
});

test('changes: rate, driver, note; open and none change nothing; booking runs the real Book Load', () => {
  const rated = applyAssistantAction(map, { type: 'set_rate', loadId: '191000777', rate: '$2,900' }, now.getTime());
  assert.equal(rated.orders['Para 1522166 - HAZ'][0].rateInput, '2900');
  const driven = applyAssistantAction(rated.orders, { type: 'set_driver', loadId: '191000777', driver: 'Ann', truck: '42' }, now.getTime());
  const load = driven.orders['Para 1522166 - HAZ'][0];
  assert.equal(load.driver, 'Ann');
  assert.equal(load.truck, '42');
  assert.equal(map['Para 1522166 - HAZ'][0].rateInput, undefined, 'the old map is not changed');
  assert.ok(applyAssistantAction(map, { type: 'mark_booked', loadId: '191000777', driver: 'Ann' }).error, 'booking is done by the TMS (Book Load), not here');
  for (const type of ['mark_booked', 'post_load', 'unpost_load', 'delete_load']) {
    assert.ok(APP_ACTIONS.has(type), type);
    assert.equal(needsConfirm(type), true, `${type} waits for the tap`);
  }
  assert.equal(needsConfirm('show_loads'), false);
  assert.match(describeAction({ type: 'delete_load', loadId: '2274611' }, findActionLoad(map, { loadId: '2274611' })), /Cancel load 2274611 \(LAREDO → EDISON\): take it off Landstar and delete it from the TMS/);
  const noted = applyAssistantAction(map, { type: 'add_note', loadId: '2274999', note: 'Driver running late' });
  assert.match(noted.orders['Para 1522166 - HAZ'][2].notes, /🎤 Driver running late/);
  assert.ok(applyAssistantAction(map, { type: 'set_rate', loadId: '2274611', rate: '' }).error);
  assert.ok(applyAssistantAction(map, { type: 'open_load', loadId: '2274611' }).error);
  assert.equal(needsConfirm('open_load'), false);
  assert.equal(needsConfirm('mark_booked'), true);
  assert.equal(needsConfirm('text_driver'), true);
  assert.match(describeAction({ type: 'set_rate', loadId: '2274611', rate: '3000' }, findActionLoad(map, { loadId: '2274611' })), /Set the rate on load 2274611 \(LAREDO → EDISON\) to \$3000/);
});

test('search: the loads matching what was said go first, out of thousands', () => {
  const many = { 'R X O 2429200 - VAN': Array.from({ length: 3000 }, (_, i) => ({ id: String(30000000 + i), status: 'OPEN', origCity: 'DALLAS', origSt: 'TX', destCity: 'MEMPHIS', destSt: 'TN', pickupTime: '11/29/2026 0800' })) };
  many['R X O 2429200 - VAN'].push({ id: '24813686', status: 'OPEN', landstarLoadId: '191259064', origCity: 'SAN ANTONIO', origSt: 'TX', destCity: 'LONGVIEW', destSt: 'TX', pickupTime: '11/29/2026 0800', driver: 'Calvin' });
  many['R X O 2429200 - VAN'].push({ id: '24785031', status: 'OPEN', origCity: 'ONTARIO', origSt: 'CA', destCity: 'PHOENIX', destSt: 'AZ', pickupTime: '11/29/2026 0800' });
  const byNumber = relevantLoads(many, 'cancel load 24813686', now);
  assert.match(byNumber.lines[0], /id=24813686/, 'the last of 3,002 loads is found by its number');
  assert.equal(byNumber.lines.length, 400);
  assert.match(relevantLoads(many, 'what is on Landstar 191259064', now).lines[0], /id=24813686/, 'by Landstar #');
  assert.match(relevantLoads(many, 'loads going to Phoenix', now).lines[0], /id=24785031/, 'by city');
  assert.match(relevantLoads(many, "what's open out of California", now).lines[0], /id=24785031/, 'by state name');
  assert.match(relevantLoads(many, 'what does Calvin have', now).lines[0], /driver=Calvin/, 'by driver');
  assert.deepEqual(relevantLoads(many, 'how many', now).totals, ['R X O 2429200 - VAN: 3002 OPEN'], 'totals count every load');
});

test('the assistant search runs in the TMS on every load: exact matches and counts', async () => {
  const { searchLoads } = await import('./assistantActions.js');
  const day = new Date(2026, 10, 30, 10, 0);
  const orders = {
    'R X O 2429200 - REEFER': [
      { id: '1', status: 'OPEN', eCode: 'R', origCity: 'ATLANTA', origSt: 'GA', destCity: 'DALLAS', destSt: 'TX', pickupTime: '12/01/2026 0800 - 1400', rateInput: '2500' },
      { id: '2', status: 'OPEN', eCode: 'R', origCity: 'MACON', origSt: 'GA', destCity: 'MIAMI', destSt: 'FL', pickupTime: '12/02/2026 0800', rateInput: '1800' }
    ],
    'R X O 2429200 - VAN': [
      { id: '3', status: 'OPEN', eCode: 'V', origCity: 'TULSA', origSt: 'OK', destCity: 'HOUSTON', destSt: 'TX', pickupTime: '11/30/2026 0800 - 12/01/2026 1600', rateInput: '1500' },
      { id: '4', status: 'BOOKED', eCode: 'V', hazmat: 'true', origCity: 'TULSA', origSt: 'OK', destCity: 'AUSTIN', destSt: 'TX', pickupTime: '12/01/2026 0800', rateInput: '3100', driver: 'Mike Lee', truck: '427767' }
    ],
    'Para 1522166 - N HAZ': [{ id: '5', status: 'OPEN', eCode: 'VE', origCity: 'X', origSt: 'WI', destCity: 'FRESNO', destSt: 'CA', pickupTime: '12/01/2026 0700' }]
  };
  const ids = search => searchLoads(orders, search, day).results.map(({ load }) => load.id);
  assert.deepEqual(ids({ statuses: ['OPEN'], destStates: ['TX'], pickupDates: ['12/01/2026'] }), ['1', '3'], 'a pickup window that spans the day counts');
  assert.deepEqual(ids({ originStates: ['GA'] }), ['1', '2']);
  assert.deepEqual(ids({ equipment: 'reefer', destStates: ['fl'] }), ['2'], 'state codes in any case');
  assert.deepEqual(ids({ equipment: 'hazmat' }), ['4'], 'hazmat by equipment, not by the account name (VE is not hazmat)');
  assert.deepEqual(ids({ customer: 'REEFER' }), ['1', '2']);
  assert.deepEqual(ids({ customer: 'VAN' }), ['3', '4']);
  assert.deepEqual(ids({ driver: 'mike' }), ['4']);
  assert.deepEqual(ids({ driver: '427767' }), ['4'], 'a truck number');
  assert.deepEqual(ids({ minRate: '2000', sort: 'rate_high' }), ['4', '1']);
  assert.deepEqual(ids({ destCities: ['dal'] }), ['1']);
  assert.equal(searchLoads(orders, {}, day).count, 5, 'no filters: every current load');
});

test('review 2026-11-30: an action hits exactly the load named', () => {
  const orders = {
    'R X O 2429200 - VAN': [{ id: '12345', status: 'OPEN' }, { id: '12345-ALTA', status: 'OPEN' }],
    'R X O 2429200 - SNB': [{ id: '777', status: 'OPEN' }],
    'Para 1522166 - HAZ': [{ id: '777', status: 'OPEN', landstarLoadId: '191000999' }]
  };
  assert.equal(findActionLoad(orders, { loadId: '12345-ALTA' }).load.id, '12345-ALTA');
  assert.equal(findActionLoad(orders, { loadId: '12345' }).load.id, '12345');
  assert.equal(findActionLoad(orders, { loadId: '777', customer: 'Para 1522166 - HAZ' }).customer, 'Para 1522166 - HAZ');
  assert.equal(findActionLoad(orders, { loadId: '191000999' }).customer, 'Para 1522166 - HAZ', 'a Landstar #');
  assert.equal(findActionLoad(orders, { loadId: '999', customer: 'Para 1522166 - HAZ' }), null, 'a named customer is searched alone');
});

test('copy_load: the same load on other pickup days, dates moved together, never the driver or posting', async () => {
  const { planLoadCopies, nextCopyId, shiftDates, describeAction, needsConfirm, APP_ACTIONS } = await import('./assistantActions.js');
  assert.equal(needsConfirm('copy_load'), true);
  assert.ok(APP_ACTIONS.has('copy_load'));
  const load = { id: 'IMG-1-0', status: 'OPEN', origCity: 'BLYTHEVILLE', origSt: 'AR', destCity: 'PRINCE GEORGE', destSt: 'VA', eCode: 'F',
    pickupTime: '12/09/2026 0600 - 12/09/2026 2000', deliveryTime: '12/11/2026 0700 - 12/11/2026 1400', puDate: 'PU: 12/09/2026 0600',
    rateInput: '3800', weight: '44500 lbs', planningComment: '5 skidded coils', driver: 'Joe', truck: '42', landstarPosting: { key: 'k' }, landstarLoadId: '193' };
  const customerOrdersMap = { 'COOLM 698845': [load, { ...load, id: 'other', pickupTime: '12/15/2026 0600', driver: '' }] };
  const now = new Date(2026, 11, 9, 12).getTime();
  const dates = ['12/14/2026', '12/15/2026', '12/16/2026', '12/08/2026', '12/14/2026', 'Friday'];
  const { copies, skipped } = planLoadCopies(customerOrdersMap, { customer: 'COOLM 698845', load }, dates, now);
  assert.deepEqual(copies.map(copy => copy.date), ['12/14/2026', '12/16/2026']);
  assert.deepEqual(skipped.map(item => item.reason), ['a load on this lane already picks up that day', 'already past', 'not a date']);
  const monday = copies[0].fields;
  assert.equal(monday.pickupTime, '12/14/2026 0600 - 12/14/2026 2000');
  assert.equal(monday.deliveryTime, '12/16/2026 0700 - 12/16/2026 1400', 'same 2-day transit');
  assert.equal(monday.puDate, 'PU: 12/14/2026 0600');
  assert.equal(monday.rateInput, '3800');
  assert.equal(monday.driver, undefined);
  assert.equal(monday.landstarPosting, undefined);
  assert.equal(shiftDates('12/30/2026 0800 - 01/01/2027 1400', 3), '01/02/2027 0800 - 01/04/2027 1400');
  const taken = new Set(['IMG-1-0']);
  assert.equal(nextCopyId(load, '12/14/2026', taken), 'IMG-1-0-ALTA');
  taken.add('IMG-1-0-ALTA');
  assert.equal(nextCopyId(load, '12/15/2026', taken), 'IMG-1-0-ALTB');
  assert.equal(nextCopyId({ id: '1209BLY1' }, '12/15/2026', new Set(['1215BLY1'])), '1215BLY2', 'AMERI numbers get the new day');
  assert.match(describeAction({ type: 'copy_load', loadId: 'IMG-1-0', dates: ['12/14/2026', '12/15/2026'], post: true }, { customer: 'COOLM 698845', load }),
    /Copy load IMG-1-0 \(BLYTHEVILLE → PRINCE GEORGE\) to 2 pickup days \(Mon 12\/14, Tue 12\/15\) and post them on Landstar/);
});

test('copy_load ids are all different, even when a normalizer turns every -ALT id into the same digits (12/09)', async () => {
  const { nextCopyId } = await import('./assistantActions.js');
  const digitsOnly = id => String(id).replace(/\D/g, '');
  const taken = new Set([digitsOnly('IMG-1796837860894-0')]);
  const ids = [];
  for (let i = 0; i < 5; i += 1) {
    const id = nextCopyId({ id: 'IMG-1796837860894-0' }, '12/14/2026', taken, digitsOnly);
    ids.push(id);
    taken.add(digitsOnly(id));
  }
  assert.equal(new Set(ids).size, 5, ids.join(', '));
  const exact = new Set(['IMG-1-0']);
  const plain = [];
  for (let i = 0; i < 5; i += 1) { const id = nextCopyId({ id: 'IMG-1-0' }, '12/14/2026', exact); plain.push(id); exact.add(id.toUpperCase()); }
  assert.deepEqual(plain, ['IMG-1-0-ALTA', 'IMG-1-0-ALTB', 'IMG-1-0-ALTC', 'IMG-1-0-ALTD', 'IMG-1-0-ALTE']);
});

test('copy_load: a "PU: Today" label becomes the own pickup day of the copy', async () => {
  const { planLoadCopies } = await import('./assistantActions.js');
  const load = { id: 'M-1', origCity: 'MEMPHIS', origSt: 'TN', destCity: 'SAINT CHARLES', destSt: 'MO', puDate: 'PU: Today', pickupTime: '12/10/2026 0800 - 12/11/2026 1600' };
  const { copies } = planLoadCopies({ C: [load] }, { customer: 'C', load }, ['12/14/2026'], new Date(2026, 11, 9).getTime());
  assert.equal(copies[0].fields.puDate, 'PU: 12/14/2026');
  assert.equal(copies[0].fields.pickupTime, '12/14/2026 0800 - 12/15/2026 1600');
});

test('copy_load: delivery by miles, weekend counts as transit but never delivers (12/09)', async () => {
  const { planLoadCopies } = await import('./assistantActions.js');
  const load = { id: 'G-1', origCity: 'BLYTHEVILLE', origSt: 'AR', destCity: 'GRAPELAND', destSt: 'TX', miles: '508',
    pickupTime: '12/10/2026 0000 - 12/10/2026 2359', deliveryTime: '12/11/2026 0001 - 12/11/2026 2359' };
  const now = new Date(2026, 11, 9).getTime();
  const { copies } = planLoadCopies({ C: [load] }, { customer: 'C', load }, ['12/14/2026', '12/18/2026'], now);
  assert.equal(copies[0].fields.deliveryTime, '12/15/2026 0001 - 2359', 'Monday pickup, under 700 miles: Tuesday');
  assert.equal(copies[1].fields.deliveryTime, '12/21/2026 0001 - 2359', 'Friday pickup: Saturday -> Monday');
  assert.equal(copies[1].fields.delDate, 'DFL: 12/21/2026');
  const far = { ...load, id: 'P-1', miles: '1300', deliveryTime: '12/13/2026 0700 - 1400' };
  const farCopy = planLoadCopies({ C: [far] }, { customer: 'C', load: far }, ['12/16/2026'], now).copies[0];
  assert.equal(farCopy.fields.deliveryTime, '12/21/2026 0700 - 1400', 'Wednesday + 3 = Saturday -> Monday');
});

test('change_loads: the card says what happens to how many loads; booked loads are left as is (12/09)', async () => {
  const { describeBulkAction, needsConfirm, APP_ACTIONS } = await import('./assistantActions.js');
  assert.equal(needsConfirm('change_loads'), true);
  assert.ok(APP_ACTIONS.has('change_loads'));
  const found = [
    { customer: 'C', load: { id: '1', origCity: 'BLYTHEVILLE', destCity: 'DALLAS', pickupTime: '12/10/2026 0800', status: 'OPEN' } },
    { customer: 'C', load: { id: '2', origCity: 'BLYTHEVILLE', destCity: 'DALLAS', pickupTime: '12/11/2026 0800', status: 'OPEN' } },
    { customer: 'C', load: { id: '3', origCity: 'BLYTHEVILLE', destCity: 'DALLAS', pickupTime: '12/12/2026 0800', status: 'BOOKED' } }
  ];
  assert.equal(describeBulkAction({ bulk: 'set_rate', rate: '2,300' }, found),
    'Set the rate to $2300 on 2 loads: BLYTHEVILLE → DALLAS 12/10; BLYTHEVILLE → DALLAS 12/11. 1 booked load left as is');
  assert.match(describeBulkAction({ bulk: 'unpost' }, found.slice(0, 1)), /^Take 1 load off Landstar/);
});

// Daniel 2026-12-10: "My assistant does not look up the correct loads ... it says the loads are not there".
test('numbers the way they are said: with pauses, short load numbers, last digits, freight bills', async () => {
  const { spokenNumbers, searchLoads } = await import('./assistantActions.js');
  assert.deepEqual(spokenNumbers('open load 193 877 777'), { long: ['193877777'], short: [], trucks: [] });
  assert.deepEqual(spokenNumbers('who is the driver on load 45'), { long: [], short: ['45'], trucks: [] });
  assert.deepEqual(spokenNumbers('mark 2274611 booked with Mike truck 42 at 2900'), { long: ['2274611', '2900'], short: [], trucks: ['42'] });
  assert.deepEqual(spokenNumbers('order number 12').short, ['12']);
  assert.deepEqual(spokenNumbers('which load has truck 132 36'), { long: [], short: [], trucks: ['13236'] });
  assert.deepEqual(spokenNumbers('truck number 520 load 45'), { long: [], short: ['45'], trucks: ['520'] }, 'a truck number is not a load number');
  assert.deepEqual(spokenNumbers('what picks up 12/11/2026').long, [], 'a date is not a number');

  const day = new Date(2026, 11, 10, 13, 0);
  const loads = {
    'R X O 2429200 - REEFER': [
      // Booked: assigned, so it is off the board, but the driver still knows it by its Landstar #.
      { id: '24943649', status: 'BOOKED', driver: 'Steve', truck: '437029', origCity: 'MANSFIELD', origSt: 'TX', destCity: 'OCALA', destSt: 'FL',
        pickupTime: '12/11/2026 2000', deliveryTime: '12/15/2026 1500', landstarLoadId: '193877777', landstarOffBoardAt: '2026-12-10T18:20:00Z',
        landstarAssignment: { ok: true, landstarLoadId: '193877777' }, paramountTracking: { freightBill: '6990001' } },
      ...Array.from({ length: 300 }, (_, i) => ({ id: `3220${1000 + i}`, status: 'OPEN', origCity: 'DALLAS', origSt: 'TX', destCity: 'MIAMI', destSt: 'FL', pickupTime: '12/11/2026 0800' }))
    ],
    'COOLM 2698845 - FLAT': [
      { id: '45', status: 'BOOKED', driver: 'LAZERICK', truck: '433225', origCity: 'BLYTHEVILLE', origSt: 'AR', destCity: 'GRAPELAND', destSt: 'TX', pickupTime: '12/11/2026 0800', deliveryTime: '12/14/2026' },
      { id: '4500', status: 'OPEN', origCity: 'BLYTHEVILLE', origSt: 'AR', destCity: 'SAINT JAMES', destSt: 'MO', pickupTime: '12/11/2026 0800' }
    ]
  };
  const first = text => relevantLoads(loads, text, day, 5).lines[0];
  assert.match(first('open load 193 877 777'), /id=24943649 \| landstar=193877777 \| freightbill=6990001 \| status=BOOKED/, 'the Landstar # shows after booking too');
  assert.match(first('the one ending 77777'), /id=24943649/);
  assert.match(first('what is freight bill 6990001'), /id=24943649/);
  assert.match(first('who is the driver on load 45'), /id=45 \|/);
  assert.match(first('what is out of blightville'), /lane=BLYTHEVILLE, AR/, 'a city heard wrong still brings its loads first');

  // Acting on a load named by its last digits, its assigned Landstar # or its freight bill.
  assert.equal(findActionLoad(loads, { loadId: '77777' }).load.id, '24943649');
  assert.equal(findActionLoad(loads, { loadId: '193 877 777' }).load.id, '24943649');
  assert.equal(findActionLoad(loads, { loadId: '6990001' }).load.id, '24943649');
  assert.equal(findActionLoad(loads, { loadId: '45' }).load.id, '45', 'a short number is that load only');
  assert.equal(findActionLoad(loads, { loadId: '2201' }), null, 'last digits that fit several loads fit none');
  assert.equal(findActionLoad(loads, { loadId: '999' }), null);

  // Searching by a city heard wrong, and "Saint" / "St".
  const wrong = searchLoads(loads, { originCities: ['blightville'] }, day);
  assert.equal(wrong.count, 2);
  assert.deepEqual(wrong.cityFix, [{ said: 'blightville', used: ['Blytheville'] }]);
  assert.equal(searchLoads(loads, { originCities: ['Blytheville'] }, day).cityFix, undefined, 'said right: nothing to mention');
  assert.equal(searchLoads(loads, { destCities: ['St James'] }, day).count, 1);
  assert.equal(searchLoads(loads, { destCities: ['okala'] }, day).count, 1);
  assert.equal(searchLoads(loads, { originCities: ['Zzyzx'] }, day).count, 0, 'a city that is nowhere stays not found');
});

test('account names as they are said: CH Robinson, Coolmore, Paramount, RXO, the big list', async () => {
  const { accountsNamed, searchLoads } = await import('./assistantActions.js');
  const names = ['CH 593772- ATZ H \u2713', 'COOLM 2698845 - FLAT', 'COOLM 2698845 - VAN', 'Para 1522166 - HAZ', 'Para 1522166 - VAN', 'AMERI 18347- ATZ', 'AMERI 18347- ATZ - FLAT',
    'R X O 2429200 - VAN', 'R X O 2429200 - REEFER', 'R X O 2429200 - SNB', 'R X O 2429200 - Panels', 'Nolan 965974 - VAN'];
  const named = said => JSON.stringify([...(accountsNamed(said, names) || ['(every account)'])]);
  assert.equal(named('CH Robinson'), JSON.stringify([names[0]]), 'the account is saved as "CH"');
  assert.equal(named('Coolmore'), JSON.stringify(['COOLM 2698845 - FLAT', 'COOLM 2698845 - VAN']));
  assert.equal(named('Coolmore flatbed'), JSON.stringify(['COOLM 2698845 - FLAT']));
  assert.equal(named('Paramount hazmat'), JSON.stringify(['Para 1522166 - HAZ']));
  assert.equal(named('Americo'), JSON.stringify(['AMERI 18347- ATZ', 'AMERI 18347- ATZ - FLAT']));
  assert.equal(named('RXO'), JSON.stringify(names.filter(name => name.startsWith('R X O'))));
  assert.equal(named('R X O reefer'), JSON.stringify(['R X O 2429200 - REEFER']));
  assert.equal(named('the big list'), JSON.stringify(['R X O 2429200 - VAN']));
  assert.equal(named('panel list'), JSON.stringify(['R X O 2429200 - Panels']));
  assert.equal(named('SNB'), JSON.stringify(['R X O 2429200 - SNB']));
  assert.equal(named('Walmart'), '[]', 'an account that is not there finds nothing');
  assert.equal(named(''), JSON.stringify(['(every account)']));
  const day = new Date(2026, 11, 10, 13, 0);
  const loads = { [names[0]]: [{ id: '1', status: 'OPEN', pickupTime: '12/11/2026' }, { id: '2', status: 'BOOKED', pickupTime: '12/11/2026', deliveryTime: '12/12/2026' }], 'Para 1522166 - HAZ': [{ id: '3', status: 'OPEN', pickupTime: '12/11/2026' }] };
  assert.equal(searchLoads(loads, { customer: 'CH Robinson', statuses: ['OPEN'] }, day).count, 1);
  assert.equal(searchLoads(loads, { customer: 'Paramount' }, day).count, 1);
  assert.equal(searchLoads(loads, { customer: 'Walmart' }, day).count, 0);
});

// The check of 12/10 over all of Daniel's loads: what still was not found.
test('found too: a driver named Mark, a 3-digit truck, ids with letters, the whole number before a part of it', async () => {
  const day = new Date(2026, 11, 10, 13, 0);
  const filler = Array.from({ length: 200 }, (_, i) => ({ id: String(24800000 + i), status: 'OPEN', origCity: 'DALLAS', origSt: 'TX', destCity: 'MIAMI', destSt: 'FL', pickupTime: '12/11/2026 0800' }));
  const loads = {
    'R X O 2429200 - REEFER': [
      ...filler,
      { id: '24800026X', status: 'OFFER', driver: 'MARK', origCity: 'FORT WORTH', origSt: 'TX', destCity: 'SALEM', destSt: 'OR', pickupTime: '12/11/2026 0800' },
      { id: '24730160', status: 'BOOKED', driver: 'LAZERICK', truck: '13236', origCity: 'NORTH WILKESBORO', origSt: 'NC', destCity: 'CORPUS CHRISTI', destSt: 'TX', pickupTime: '12/11/2026', deliveryTime: '12/14/2026' },
      // Its Landstar # holds 4861 in the middle; the next load IS 4861.
      { id: '24999001', status: 'OPEN', landstarLoadId: '193486177', origCity: 'TULSA', origSt: 'OK', destCity: 'RENO', destSt: 'NV', pickupTime: '12/11/2026 0800' },
      { id: '4861', status: 'OPEN', origCity: 'OMAHA', origSt: 'NE', destCity: 'BOISE', destSt: 'ID', pickupTime: '12/11/2026 0800' }
    ],
    'AMERI 18347- ATZ': [
      { id: '2555768', status: 'BOOKED', driver: 'Ky', truck: '520', origCity: 'COLONY', origSt: 'WY', destCity: 'LOVELAND', destSt: 'CO', pickupTime: '12/11/2026', deliveryTime: '12/12/2026' },
      { id: '1214HER1', status: 'BOOKED', origCity: 'COLONY', origSt: 'WY', destCity: 'HERMISTON', destSt: 'OR', pickupTime: '12/14/2026', deliveryTime: '12/15/2026' },
      { id: '1214BUC1', status: 'OPEN', origCity: 'COLONY', origSt: 'WY', destCity: 'BUCKEYE', destSt: 'AZ', pickupTime: '12/14/2026' }
    ],
    'Nolan 965974 - VAN': [{ id: 'DEBBIE', status: 'OPEN', origCity: 'N COLLINS', origSt: 'NY', destCity: 'MIAMI', destSt: 'FL', pickupTime: '12/11/2026 0800' }]
  };
  const first = text => relevantLoads(loads, text, day, 5).lines[0];
  assert.match(first('what load is Mark on'), /id=24800026X/, '"mark" is a command word, and a name');
  assert.match(first('what load is Ky on'), /id=2555768/);
  assert.match(first('what load is Lazarick on'), /id=24730160/, 'a name heard wrong');
  assert.match(first('which load has truck 520'), /id=2555768/);
  assert.match(first('truck 132 36'), /id=24730160/);
  assert.match(first('open 1214HER1'), /id=1214HER1/);
  assert.match(first('open 1214buc1'), /id=1214BUC1/);
  assert.match(first('open DEBBIE'), /id=DEBBIE/);
  assert.match(first('what is the rate on 4861'), /id=4861 \|/, 'the load with that number, before one that only holds it');
  assert.equal(relevantLoads(loads, 'what does 4861 pay', day, 5).matched, 1, 'four digits inside a Landstar # (193486177) are no match');

  // Acting on them.
  assert.equal(findActionLoad(loads, { loadId: 'debbie' }).load.id, 'DEBBIE', 'an id without digits');
  assert.equal(findActionLoad(loads, { loadId: '1214her1' }).load.id, '1214HER1');
  assert.equal(findActionLoad(loads, { loadId: '12141' }), null, 'digits that fit two ids (1214HER1, 1214BUC1) fit none');
  // Last digits: Landstar numbers before order numbers. 86177 ends one Landstar # and no order number;
  // 0026 ends an order number only.
  assert.equal(findActionLoad(loads, { loadId: '86177' }).load.id, '24999001');
  const two = { A: [
    { id: '24911111', status: 'OPEN', landstarLoadId: '193555123' },
    { id: '77755123', status: 'OPEN' },
    // One Landstar # on two loads: the one still on the board.
    { id: '24922222', status: 'ENT', landstarLoadId: '193600900', landstarOffBoardAt: '2026-12-10T10:00:00Z' },
    { id: '24933333', status: 'OPEN', landstarLoadId: '193600900' }
  ] };
  assert.equal(findActionLoad(two, { loadId: '55123' }).load.id, '24911111', 'the Landstar # wins over an order number with the same ending');
  assert.equal(findActionLoad(two, { loadId: '193600900' }).load.id, '24933333');
  assert.equal(findActionLoad(two, { loadId: '600900' }).load.id, '24933333');
});

// Daniel 2026-12-10: "post my Blytheville Arkansas to Grapeland Texas for next week every day to deliver next
// day" (heard as "boost my livelihood Arkansas to gravel Texas"): five copies came out with five-day pickup
// windows, delivery a week later, at the raised $2,725 instead of Coolmore's $2,300.
test('copies: one pickup day each, delivery as said, the customer\'s rate, earlier assistant copies replaced', async () => {
  const { planLoadCopies, relevantLoads, describeAction } = await import('./assistantActions.js');
  const source = { id: 'DAT-12UD69C', status: 'OPEN', fromDat: true, eCode: 'F', origCity: 'BLYTHEVILLE', origSt: 'AR', destCity: 'GRAPELAND', destSt: 'TX', miles: '507',
    pickupTime: '12/06/2026 0800 - 12/11/2026 1600', deliveryTime: '12/14/2026 0800 - 1600', puDate: 'PU: 12/06/2026', rateInput: '2725', rateSource: 'user-entered',
    rateRaise: { from: 2300, to: 2725 }, landstarPosting: { key: 'k' } };
  const oldCopy = { ...source, id: 'DAT-12UD69C-ALTA', fromDat: undefined, rateRaise: undefined, manualEntry: true,
    pickupTime: '12/14/2026 0800 - 12/19/2026 1600', deliveryTime: '12/21/2026 0800 - 1600', planningComment: 'Copied from DAT-12UD69C by the assistant', landstarPosting: { key: 'a' } };
  const booked = { ...oldCopy, id: 'DAT-12UD69C-ALTB', pickupTime: '12/15/2026 0800 - 12/20/2026 1600', driver: 'Joe' };
  const map = { 'COOLM 2698845 - FLAT': [source, oldCopy, booked] };
  const now = new Date(2026, 11, 10, 18).getTime();
  const week = ['12/14/2026', '12/15/2026', '12/16/2026', '12/17/2026', '12/18/2026'];
  const { copies, skipped } = planLoadCopies(map, { customer: 'COOLM 2698845 - FLAT', load: source }, week, now, { deliveryDays: '1' });
  assert.deepEqual(copies.map(copy => copy.fields.pickupTime), ['12/14/2026 0800 - 1600', '12/16/2026 0800 - 1600', '12/17/2026 0800 - 1600', '12/18/2026 0800 - 1600']);
  assert.deepEqual(copies.map(copy => copy.fields.deliveryTime), ['12/15/2026 0800 - 1600', '12/17/2026 0800 - 1600', '12/18/2026 0800 - 1600', '12/21/2026 0800 - 1600'], 'next day; Friday delivers Monday');
  assert.ok(copies.every(copy => copy.fields.rateInput === '2300'), 'Coolmore\'s rate, not the raise');
  assert.deepEqual(copies[0].replaces, ['DAT-12UD69C-ALTA'], 'the earlier copy for Monday is replaced');
  assert.deepEqual(skipped.map(item => item.reason), ['a load on this lane already picks up that day'], 'a copy with a driver is left alone');
  // Not said: delivery by the miles, as before.
  assert.equal(planLoadCopies(map, { customer: 'COOLM 2698845 - FLAT', load: source }, ['12/16/2026', '12/17/2026'], now).copies[0].fields.deliveryTime, '12/17/2026 0800 - 1600');
  assert.match(describeAction({ type: 'copy_load', loadId: source.id, dates: week, post: true, deliveryDays: '1' }, { customer: 'COOLM 2698845 - FLAT', load: source }), /delivering the next day and post them/);
  // The places the assistant gets for "livelihood Arkansas to gravel Texas": the real lanes AR -> TX, with a load to act on.
  const { places } = relevantLoads(map, 'boost my livelihood Arkansas to gravel Texas', new Date(2026, 11, 10));
  assert.match(places[0], /Blytheville, AR -> Grapeland, TX \(3; customer=COOLM 2698845 - FLAT id=DAT-12UD69C\)/);
});

test('the question\'s own lane goes first; earlier messages count less (12/10: Lebanon->San Antonio hid Blytheville->Grapeland)', () => {
  const day = new Date(2026, 11, 10, 13, 0);
  const many = Array.from({ length: 120 }, (_, i) => ({ id: String(30000000 + i), status: 'OPEN', origCity: i % 2 ? 'SAN ANTONIO' : 'LEBANON', origSt: i % 2 ? 'TX' : 'TN', destCity: 'SAN ANTONIO', destSt: 'TX', pickupTime: '12/11/2026 0800' }));
  const map = { 'R X O 2429200 - VAN': many, 'COOLM 2698845 - FLAT': [{ id: 'DAT-12UD69C', status: 'OPEN', origCity: 'BLYTHEVILLE', origSt: 'AR', destCity: 'GRAPELAND', destSt: 'TX', pickupTime: '12/11/2026 0800' }] };
  const { lines } = relevantLoads(map, 'post my Blytheville to Grapeland every day next week', day, 80, 'Lebanon TN to San Antonio TX Found 2 loads from Lebanon, TN to San Antonio, TX.');
  assert.match(lines[0], /id=DAT-12UD69C/);
  // An earlier message still brings its loads in when the question names none ("book it").
  assert.match(relevantLoads(map, 'book it for Steve', day, 5, 'Blytheville to Grapeland').lines[0], /id=DAT-12UD69C/);
});

test('create_load: a new load per pickup day from what was said (12/10: "just create a load if I tell it to")', async () => {
  const { planNewLoads, describeAction, APP_ACTIONS } = await import('./assistantActions.js');
  assert.ok(APP_ACTIONS.has('create_load'));
  const action = { type: 'create_load', customer: 'COOLM 2698845 - FLAT', rate: '2300', dates: ['12/14/2026', '12/18/2026', '12/09/2026'], deliveryDays: '1', post: true,
    newLoad: { origCity: 'Blytheville', origSt: 'ar', destCity: 'Grapeland', destSt: 'TX', equipment: 'flatbed', weight: '', pickupHours: '', commodity: '' } };
  const { loads, problem } = planNewLoads(action, new Date(2026, 11, 10).getTime());
  assert.equal(problem, '');
  assert.deepEqual(loads.map(item => item.date), ['12/14/2026', '12/18/2026'], 'a past day is left out');
  assert.equal(loads[0].fields.pickupTime, '12/14/2026 0800 - 1600');
  assert.equal(loads[0].fields.deliveryTime, '12/15/2026 0800 - 1600');
  assert.equal(loads[1].fields.deliveryTime, '12/21/2026 0800 - 1600', 'Friday delivers Monday');
  assert.equal(loads[0].fields.eCode, 'F');
  assert.equal(loads[0].fields.rateInput, '2300');
  assert.equal(loads[0].fields.origSt, 'AR');
  assert.match(describeAction(action, null), /Create 3 new loads in COOLM 2698845 - FLAT: Blytheville, ar → Grapeland, TX, flatbed at \$2300/);
  assert.match(planNewLoads({ ...action, customer: '' }).problem, /Which customer/);
  assert.match(planNewLoads({ ...action, newLoad: { origCity: 'Blytheville' } }).problem, /city and state/);
});

test('near a city: loads within the miles asked, closest first; none in the city itself looks around it (12/11)', async () => {
  const { searchLoads } = await import('./assistantActions.js');
  const points = { 'MEMPHIS|TN': { lat: 35.15, lon: -90.05 }, 'W MEMPHIS|AR': { lat: 35.15, lon: -90.18 }, 'SOUTHAVEN|MS': { lat: 34.99, lon: -90.0 }, 'NASHVILLE|TN': { lat: 36.16, lon: -86.78 }, 'ATLANTA|GA': { lat: 33.75, lon: -84.39 } };
  const locate = ({ city, state }) => {
    const key = `${String(city || '').toUpperCase()}|${String(state || '').toUpperCase()}`;
    if (points[key]) return [points[key]];
    return state ? [] : Object.entries(points).filter(([name]) => name.startsWith(`${String(city).toUpperCase()}|`)).map(([, point]) => point);
  };
  const load = (id, origCity, origSt) => ({ id, status: 'OPEN', origCity, origSt, destCity: 'ATLANTA', destSt: 'GA', pickupTime: '12/14/2026 0800' });
  const map = { A: [load('1', 'SOUTHAVEN', 'MS'), load('2', 'W MEMPHIS', 'AR'), load('3', 'NASHVILLE', 'TN')] };
  const now = new Date(2026, 11, 11);
  const near = searchLoads(map, { originCities: ['Memphis'], originStates: ['TN'], radiusMiles: '50' }, now, { locate });
  assert.deepEqual(near.results.map(item => item.load.id), ['2', '1'], 'West Memphis (8 mi) before Southaven (11 mi); Nashville is 200 mi away');
  assert.deepEqual(near.nearby, { miles: 50, asked: true, cities: ['Memphis'] });
  const none = searchLoads(map, { originCities: ['Memphis'], originStates: ['TN'] }, now, { locate });
  assert.equal(none.count, 2, 'nothing in Memphis itself: 150 miles around it (75 until 12/16)');
  assert.equal(none.nearby.asked, false);
  assert.equal(searchLoads(map, { originCities: ['Memphis'], originStates: ['TN'] }, now).count, 0, 'without the ZIP data (the TMS page): as before');
});

test('a new load goes to the account the short name and the equipment mean (Daniel 2026-12-14: "COOLM and post that 2700")', async () => {
  const { accountForNewLoad, equipmentSection } = await import('./assistantActions.js');
  const names = ['COOLM 2698845 - VAN', 'COOLM 2698845 - FLAT', 'COOLM 2698845 - REEFER', 'COOLM 2698845 - HAZ', 'AMERI 18347- ATZ', 'AMERI 18347- ATZ - FLAT',
    'R X O 2429200 - VAN', 'R X O 2429200 - REEFER', 'R X O 2429200 - SNB', 'Para 1522166 - VAN', 'Para 1522166 - HAZ', 'Square 2570577 - ATZ'];
  const pick = (said, equipment) => accountForNewLoad(said, names, equipment).account;
  assert.equal(pick('COOLM 2698845', 'van'), 'COOLM 2698845 - VAN');
  assert.equal(pick('COOLM', ''), 'COOLM 2698845 - VAN');
  assert.equal(pick('Coolmore', 'reefer'), 'COOLM 2698845 - REEFER');
  assert.equal(pick('coolm', 'step deck'), 'COOLM 2698845 - FLAT');
  assert.equal(pick('square', 'hazmat'), 'Square 2570577 - ATZ', 'the only account of that name, whatever the equipment');
  assert.equal(pick('Americo', 'van'), 'AMERI 18347- ATZ', 'a van load and no VAN section: the plain account');
  assert.equal(pick('AMERI', 'flatbed'), 'AMERI 18347- ATZ - FLAT');
  assert.equal(pick('rxo', 'van'), 'R X O 2429200 - VAN');
  assert.equal(pick('COOLM 2698845 - HAZ', 'van'), 'COOLM 2698845 - HAZ', 'a full name is taken as said');
  assert.deepEqual(accountForNewLoad('para', names, 'flatbed'), { account: '', choices: ['Para 1522166 - VAN', 'Para 1522166 - HAZ'] }, 'no such section: it asks');
  assert.deepEqual(accountForNewLoad('Nolan', names, 'van'), { account: '', choices: [] });
  assert.deepEqual(['van', 'dry van', 'reefer', 'flatbed', 'step deck', 'hazmat van', ''].map(equipmentSection), ['van', 'van', 'reefer', 'flatbed', 'flatbed', 'hazmat', 'van']);
});
