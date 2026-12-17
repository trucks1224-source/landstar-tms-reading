import test from 'node:test';
import assert from 'node:assert/strict';
import { planDatSync, applyDatSync, DAT_GONE_WAIT_MS } from './datSync.js';

const lane = (id, origCity, destCity, day, extra = {}) => ({ id, origCity, origSt: 'AR', destCity, destSt: 'TX', pickupTime: `${day} 0800 - 1600`, status: 'OPEN', ...extra });
const now = Date.parse('2026-12-10T15:00:00Z');

test('only loads on a new lane and day are imported; loads already here are left alone (12/09: every run reset them to OPEN)', () => {
  const existing = [
    lane('DAT-A', 'BLYTHEVILLE', 'DALLAS', '12/10/2026', { fromDat: true, status: 'ON HOLD', pickupTime: '12/10/2026 0600 - 1000' }),
    lane('2294313', 'BARTOW', 'MIAMI', '12/10/2026')
  ];
  const datLoads = [
    lane('DAT-X', 'BLYTHEVILLE', 'DALLAS', '12/10/2026', { fromDat: true }),
    lane('DAT-Y', 'BARTOW', 'MIAMI', '12/10/2026', { fromDat: true }),
    lane('DAT-Z', 'OSCEOLA', 'DALLAS', '12/11/2026', { fromDat: true })
  ];
  const plan = planDatSync({ existing, datLoads, complete: true, now });
  assert.deepEqual(plan.fresh.map(load => load.id), ['DAT-Z']);
  assert.deepEqual(plan.gone, []);
  assert.deepEqual(plan.adopt, [], 'a list load with a real order number is never taken over');
  const { loads } = applyDatSync(existing, plan, { now });
  assert.deepEqual(loads, existing, 'ON HOLD and the typed times stay');
});

test('a DAT load that left DAT comes off after two checks 10 minutes apart; posted = off Landstar and covered, never posted = deleted', () => {
  const existing = [
    lane('DAT-POSTED', 'BLYTHEVILLE', 'DALLAS', '12/10/2026', { fromDat: true, landstarPosting: { originZip: '72315' }, landstarLoadId: '193' }),
    lane('DAT-NEW', 'OSCEOLA', 'DALLAS', '12/10/2026', { fromDat: true }),
    lane('DAT-OFFER', 'HELENA', 'DALLAS', '12/10/2026', { fromDat: true, status: 'OFFER' }),
    lane('DAT-DRIVER', 'WILSON', 'DALLAS', '12/10/2026', { fromDat: true, driver: 'Joe' }),
    lane('2294313', 'BARTOW', 'MIAMI', '12/10/2026')
  ];
  const datLoads = [lane('DAT-K', 'MEMPHIS', 'HOUSTON', '12/10/2026', { fromDat: true })];
  const first = planDatSync({ existing, datLoads, complete: true, now });
  assert.deepEqual(first.gone, [], 'the first miss only starts the clock');
  assert.deepEqual(Object.keys(first.missingSince).sort(), ['DAT-NEW', 'DAT-POSTED']);
  const second = planDatSync({ existing, datLoads, complete: true, missingSince: first.missingSince, now: now + DAT_GONE_WAIT_MS });
  assert.deepEqual(second.gone.sort(), ['DAT-NEW', 'DAT-POSTED']);
  const applied = applyDatSync(existing, second, { now });
  assert.deepEqual(applied.unpost, [{ loadId: 'DAT-POSTED', posting: { originZip: '72315' }, landstarLoadId: '193' }]);
  assert.deepEqual(applied.loads.map(load => `${load.id}:${load.status}`), ['DAT-POSTED:ENT', 'DAT-OFFER:OFFER', 'DAT-DRIVER:OPEN', '2294313:OPEN']);
  assert.equal(applied.loads[0].landstarRemoval.reason, 'covered');
  assert.ok(applied.loads[0].datGoneAt);
  assert.equal(applied.deleted, 1);
  const cutOff = planDatSync({ existing, datLoads, complete: false, missingSince: first.missingSince, now: now + DAT_GONE_WAIT_MS });
  assert.deepEqual(cutOff.gone, [], 'an incomplete DAT answer takes nothing off');
});

test('more than half of the DAT loads gone at once wait; they come off after 45 minutes of complete checks', async () => {
  const { DAT_HELD_BACK_MS } = await import('./datSync.js');
  const existing = Array.from({ length: 30 }, (_, index) => lane(`DAT-${index}`, `CITY${index}`, 'DALLAS', '12/10/2026', { fromDat: true }));
  const datLoads = existing.slice(0, 5);
  const since = Object.fromEntries(existing.map(load => [load.id, now - DAT_GONE_WAIT_MS]));
  const plan = planDatSync({ existing, datLoads, complete: true, missingSince: since, now });
  assert.equal(plan.heldBack, 25);
  assert.deepEqual(plan.gone, []);
  // 12/10: RXO's hazmat section had 27 of 48 loads gone from DAT (26 still posted) and kept them all, check after check.
  const later = planDatSync({ existing, datLoads, complete: true, missingSince: plan.missingSince, now: now - DAT_GONE_WAIT_MS + DAT_HELD_BACK_MS });
  assert.equal(later.heldBack, 0);
  assert.equal(later.gone.length, 25, 'missing on every check for 45 minutes: they are gone');
  // A cut-off answer in between starts the wait again.
  const cut = planDatSync({ existing, datLoads, complete: false, missingSince: plan.missingSince, now: now + 15 * 60 * 1000 });
  const after = planDatSync({ existing, datLoads, complete: true, missingSince: cut.missingSince, now: now - DAT_GONE_WAIT_MS + DAT_HELD_BACK_MS });
  assert.deepEqual(after.gone, []);
});

test('equipment DAT was not asked for is left alone (RXO 12/10: only hazmat is read from DAT)', async () => {
  const { isUnreadDatLoad } = await import('./datSync.js');
  const existing = [
    lane('DAT-VAN', 'DALLAS', 'MIAMI', '12/11/2026', { fromDat: true, datGroup: 'van', eCode: 'V' }),
    lane('DAT-VAN-POSTED', 'LAREDO', 'MIAMI', '12/11/2026', { fromDat: true, datGroup: 'van', eCode: 'V', landstarPosting: { originZip: '78040' } }),
    lane('DAT-HAZ-GONE', 'AKRON', 'YORK', '12/11/2026', { fromDat: true, datGroup: 'hazmat', eCode: 'VZ' }),
    lane('DAT-HAZ-HERE', 'CARSON', 'AUSTIN', '12/11/2026', { fromDat: true, datGroup: 'hazmat', eCode: 'VZ' })
  ];
  const datLoads = [lane('DAT-HAZ-HERE', 'CARSON', 'AUSTIN', '12/11/2026', { fromDat: true, datGroup: 'hazmat' })];
  const since = Object.fromEntries(existing.map(load => [load.id, now - DAT_GONE_WAIT_MS]));
  const plan = planDatSync({ existing, datLoads, allDatLoads: datLoads, groups: ['hazmat'], answered: ['hazmat'], complete: true, missingSince: since, now });
  assert.deepEqual(plan.gone, ['DAT-HAZ-GONE'], 'only the hazmat load that left DAT');
  assert.deepEqual([...plan.misfiled, ...plan.misfiledPosted], []);
  // Such an old DAT van does not stand in for a load DAT has now (it kept 8 hazmat loads out of RXO's Haz section).
  assert.equal(isUnreadDatLoad(existing[0], ['hazmat']), true);
  assert.equal(isUnreadDatLoad(existing[2], ['hazmat']), false, 'a hazmat load is read');
  assert.equal(isUnreadDatLoad({ ...existing[0], fromDat: false }, ['hazmat']), false, 'a list load always counts');
  assert.equal(isUnreadDatLoad(existing[0], null), false, 'everything is asked for: every load counts');
  // Asked for everything (the other customers): a van missing from the answer is gone, as before.
  const all = planDatSync({ existing, datLoads, allDatLoads: datLoads, groups: ['hazmat', 'van'], complete: true, missingSince: since, now });
  assert.deepEqual(all.gone.sort(), ['DAT-HAZ-GONE', 'DAT-VAN', 'DAT-VAN-POSTED']);
});

test('back on DAT = live again; a customer list load on the same lane and day replaces the DAT copy; DAT screenshot loads are taken over', () => {
  const existing = [
    lane('DAT-BACK', 'BLYTHEVILLE', 'DALLAS', '12/10/2026', { fromDat: true, status: 'ENT', datGoneAt: 'x', coveredAt: 'x', landstarRemoval: { state: 'removed', reason: 'covered' }, landstarLoadId: '1' }),
    lane('DAT-TWIN', 'BARTOW', 'MIAMI', '12/10/2026', { fromDat: true }),
    lane('2294313', 'BARTOW', 'MIAMI', '12/10/2026'),
    lane('IMG-1796851985691-4', 'OSCEOLA', 'DALLAS', '12/10/2026'),
    lane('IMG-1-0-ALTA', 'HELENA', 'DALLAS', '12/10/2026', { manualEntry: true })
  ];
  const datLoads = [
    lane('DAT-1', 'BLYTHEVILLE', 'DALLAS', '12/10/2026'), lane('DAT-2', 'BARTOW', 'MIAMI', '12/10/2026'),
    lane('DAT-3', 'OSCEOLA', 'DALLAS', '12/10/2026'), lane('DAT-4', 'HELENA', 'DALLAS', '12/10/2026')
  ];
  const plan = planDatSync({ existing, datLoads, complete: true, now });
  assert.deepEqual(plan.restore, ['DAT-BACK']);
  assert.deepEqual(plan.superseded, ['DAT-TWIN']);
  assert.deepEqual(plan.adopt, [], 'a screenshot load is never taken over by DAT (12/10)');
  assert.deepEqual(plan.fresh, []);
  const applied = applyDatSync(existing, plan, { now });
  const back = applied.loads.find(load => load.id === 'DAT-BACK');
  assert.equal(back.status, 'OPEN');
  assert.equal(back.datGoneAt, undefined);
  assert.equal(back.landstarRemoval, undefined);
  assert.equal(applied.loads.some(load => load.id === 'DAT-TWIN'), false);
  assert.equal(applied.loads.find(load => load.id === 'IMG-1796851985691-4').fromDat, undefined, 'stays a screenshot load (12/10)');
});

test('each account takes its own equipment: by ⚙ Rules, else by its name; a plain account takes the rest', async () => {
  const { datGroupsFor, datGroupsFromName } = await import('./datSync.js');
  const customers = [
    { name: 'Nolan 965974 - VAN', datCompany: 'Nolan Transportation Group Inc' },
    { name: 'Nolan 965974 - HAZ', datCompany: 'nolan transportation group inc' },
    { name: 'Nolan 965974 - ATZ H', datCompany: 'Nolan Transportation Group Inc' },
    { name: 'Para 1522166 - HAZ', datCompany: 'Paramount', datLoads: ['hazmat', 'reefer'] },
    { name: 'COOLM 2698845', datCompany: 'Coolmore Logistics' }
  ];
  assert.deepEqual(datGroupsFor('Nolan 965974 - VAN', customers), ['van']);
  assert.deepEqual(datGroupsFor('Nolan 965974 - HAZ', customers), ['hazmat']);
  assert.deepEqual(datGroupsFor('Nolan 965974 - ATZ H', customers), ['reefer', 'flatbed']);
  assert.deepEqual(datGroupsFor('Para 1522166 - HAZ', customers), ['reefer', 'hazmat']);
  assert.deepEqual(datGroupsFor('COOLM 2698845', customers), ['van', 'reefer', 'flatbed', 'hazmat']);
  assert.deepEqual(datGroupsFromName('R X O 2429200 - Flat'), ['flatbed']);
});

test('Nolan takes its lowest posted DAT rate, locked; other customers are unchanged', async () => {
  const { applyDatRateRule } = await import('./datSync.js');
  const load = { id: 'DAT-1', rateInput: '2600', datRates: [2400, 2600] };
  assert.deepEqual(applyDatRateRule(load, 'Nolan 965974 - VAN'), { ...load, rateInput: '2400', rateSource: 'dat-screenshot', rateLocked: true });
  assert.equal(applyDatRateRule(load, 'COOLM 2698845'), load);
  assert.equal(applyDatRateRule({ id: 'x', datRates: [] }, 'Nolan 965974 - VAN').rateLocked, undefined);
});

test('a load of another account\'s equipment: never posted = removed, posted = left and reported; still on DAT = not gone', () => {
  const existing = [
    lane('DAT-V', 'BLYTHEVILLE', 'DALLAS', '12/10/2026', { fromDat: true, datGroup: 'van' }),
    lane('DAT-VP', 'OSCEOLA', 'DALLAS', '12/10/2026', { fromDat: true, datGroup: 'van', landstarExportedAt: 'x' }),
    lane('DAT-H', 'HELENA', 'DALLAS', '12/10/2026', { fromDat: true, datGroup: 'hazmat' })
  ];
  const all = existing.map(load => ({ ...load }));
  const plan = planDatSync({ existing, datLoads: [all[2]], allDatLoads: all, groups: ['hazmat'], complete: true, now });
  assert.deepEqual(plan.misfiled, ['DAT-V']);
  assert.deepEqual(plan.misfiledPosted, ['DAT-VP']);
  assert.deepEqual(plan.missingSince, {});
  assert.deepEqual(applyDatSync(existing, plan, { now }).loads.map(load => load.id), ['DAT-VP', 'DAT-H']);
});

test('RXO loads from DAT all stay with Daniel (12/14: "this is only on the big list")', async () => {
  const { splitRxoDatLoads } = await import('./datSync.js');
  const loads = [
    { id: 'a', origSt: 'AR', destSt: 'GA', miles: '600' },
    { id: 'c', origSt: 'AR', destSt: 'GA', miles: '300' }
  ];
  const split = splitRxoDatLoads('R X O 2429200 - VAN', loads, { snbAccount: 'R X O 2429200 - SNB', hasSnb: true, ahpAccount: 'R X O 2429200 - AHP', hasAhp: true });
  assert.deepEqual(split.mine.map(load => load.id), ['a', 'c']);
  assert.deepEqual([split.snb, split.ahp, split.forSnb, split.forAhp], [[], [], false, false]);
});

test.skip('(until 12/14) RXO loads from DAT split like the big list: 450-900 miles to SNB, Texas and the rest stay', async () => {
  const { splitRxoDatLoads } = await import('./datSync.js');
  const loads = [
    { id: 'a', origSt: 'AR', destSt: 'GA', miles: '600' },
    { id: 'b', origSt: 'TX', destSt: 'GA', miles: '600' },
    { id: 'c', origSt: 'AR', destSt: 'GA', miles: '300' },
    { id: 'd', origSt: 'AR', destSt: 'CA', miles: '1800' }
  ];
  const split = splitRxoDatLoads('R X O 2429200 - VAN', loads, { snbAccount: 'R X O 2429200 - SNB', hasSnb: true });
  assert.deepEqual(split.snb.map(load => load.id), ['a']);
  assert.deepEqual(split.mine.map(load => load.id), ['b', 'c', 'd']);
  assert.equal(splitRxoDatLoads('COOLM 2698845', loads, { snbAccount: 'R X O 2429200 - SNB', hasSnb: true }).snb.length, 0);
  assert.equal(splitRxoDatLoads('R X O 2429200 - VAN', loads, { snbAccount: 'R X O 2429200 - SNB', hasSnb: false }).snb.length, 0, 'no SNB list here: all stay');
});

test('a customer split by equipment gets its missing sections: VAN, FLAT (flatbed and step deck), REEFER, HAZ', async () => {
  const { missingDatAccounts } = await import('./datSync.js');
  const accounts = [
    { name: 'Nolan 965974 - VAN', datCompany: 'Nolan Transportation Group Inc' },
    { name: 'Para 1522166 - HAZ', datCompany: 'Paramount' },
    { name: 'COOLM 2698845', datCompany: 'Coolmore Logistics' }
  ];
  const made = missingDatAccounts(accounts, ['Nolan 965974 - VAN', 'Nolan 965974 - HAZ', 'Para 1522166 - HAZ', 'COOLM 2698845']);
  assert.deepEqual(made.map(item => `${item.name}${item.exists ? ' (exists)' : ''}`), [
    'Nolan 965974 - REEFER', 'Nolan 965974 - FLAT', 'Nolan 965974 - HAZ (exists)',
    'Para 1522166 - VAN', 'Para 1522166 - REEFER', 'Para 1522166 - FLAT'
  ]);
  assert.equal(made[0].from, 'Nolan 965974 - VAN');
});

test('COOLM split: the main account keeps its picks (flatbeds), the others become - VAN, - REEFER, - HAZ', async () => {
  const { missingDatAccounts } = await import('./datSync.js');
  const made = missingDatAccounts([{ name: 'COOLM 2698845', datCompany: 'Coolmore Logistics', datLoads: ['flatbed'] }], ['COOLM 2698845']);
  assert.deepEqual(made.map(item => item.name), ['COOLM 2698845 - VAN', 'COOLM 2698845 - REEFER', 'COOLM 2698845 - HAZ']);
});

test('a posted load of another account\'s equipment comes off once it leaves DAT', () => {
  const existing = [lane('DAT-VP', 'OSCEOLA', 'DALLAS', '12/10/2026', { fromDat: true, datGroup: 'van', landstarPosting: { a: 1 } })];
  const first = planDatSync({ existing, datLoads: [], allDatLoads: [], groups: ['flatbed'], complete: true, now });
  const second = planDatSync({ existing, datLoads: [], allDatLoads: [], groups: ['flatbed'], complete: true, missingSince: first.missingSince, now: now + DAT_GONE_WAIT_MS });
  assert.deepEqual(second.gone, ['DAT-VP']);
});

test('one lane and day spelled two ways by DAT is one load (12/09 PLEASANT PR / PLEASANT PRAIRIE)', () => {
  const posted = lane('DAT-A', 'PLEASANT PRAIRIE', 'INDIANAPOLIS', '12/16/2026', { fromDat: true, origZip: '53158', destZip: '46201', landstarPosting: { a: 1 } });
  const copy = lane('DAT-B', 'PLEASANT PR', 'INDIANAPOLIS', '12/16/2026', { fromDat: true, origZip: '53158', destZip: '46201' });
  const plan = planDatSync({ existing: [posted, copy], datLoads: [{ ...copy, id: 'DAT-C' }], complete: true, now });
  assert.deepEqual(plan.fresh, []);
  assert.deepEqual(plan.superseded, ['DAT-B']);
  assert.deepEqual(plan.missingSince, {});
});

test('DAT loads saved without a group are sorted by their equipment (COOLM before the split)', () => {
  const van = lane('DAT-OLDV', 'OSCEOLA', 'DALLAS', '12/10/2026', { fromDat: true, eCode: 'V' });
  const flat = lane('DAT-OLDF', 'HELENA', 'DALLAS', '12/10/2026', { fromDat: true, eCode: 'FD' });
  const plan = planDatSync({ existing: [van, flat], datLoads: [flat], allDatLoads: [van, flat], groups: ['flatbed'], complete: true, now });
  assert.deepEqual(plan.misfiled, ['DAT-OLDV']);
});

test('DAT spellings with different ZIPs are the same lane and day (PLEASANT PR / PLEASANT PRAIRIE, N BRUNSWICK, VLG)', async () => {
  const { sameLaneDay, laneDayFinder } = await import('./datSync.js');
  const a = lane('A', 'PLEASANT PRAIRIE', 'OAKWOOD VILLAGE', '12/16/2026', { origZip: '53158', destZip: '44146' });
  const b = lane('B', 'PLEASANT PR', 'OAKWOOD VLG', '12/16/2026', { origZip: '53104', destZip: '44147' });
  assert.equal(sameLaneDay(a, b), true);
  assert.equal(sameLaneDay(lane('C', 'N BRUNSWICK', 'DALLAS', '12/16/2026'), lane('D', 'NORTH BRUNSWICK', 'DALLAS', '12/16/2026')), true);
  assert.equal(sameLaneDay(a, lane('E', 'PLEASANT PRAIRIE', 'OAKWOOD VILLAGE', '12/17/2026')), false, 'another day');
  assert.equal(sameLaneDay(lane('F', 'PARIS', 'DALLAS', '12/16/2026'), lane('G', 'PARISH', 'DALLAS', '12/16/2026')), false, 'short names must match whole');
  assert.deepEqual(laneDayFinder([a])(b).map(load => load.id), ['A']);
  const plan = planDatSync({ existing: [{ ...a, fromDat: true, landstarPosting: { x: 1 } }], datLoads: [b], complete: true, now });
  assert.deepEqual(plan.fresh, []);
});

test('a DAT load here takes its reference ID as its number; a posted one keeps its number with the reference in the notes', () => {
  const free = lane('DAT-AAA', 'OSCEOLA', 'DALLAS', '12/10/2026', { fromDat: true });
  const live = lane('DAT-BBB', 'HELENA', 'DALLAS', '12/10/2026', { fromDat: true, landstarPosting: { a: 1 }, notes: 'x' });
  const dat = [lane('R1', 'OSCEOLA', 'DALLAS', '12/10/2026', { datReference: 'R1' }), lane('R2', 'HELENA', 'DALLAS', '12/10/2026', { datReference: 'R2' })];
  const plan = planDatSync({ existing: [free, live], datLoads: dat, complete: true, now });
  assert.deepEqual(plan.renames, [{ id: 'DAT-AAA', to: 'R1', reference: 'R1' }, { id: 'DAT-BBB', to: '', reference: 'R2' }]);
  const applied = applyDatSync([free, live], plan, { now });
  assert.deepEqual(applied.loads.map(load => load.id), ['R1', 'DAT-BBB']);
  assert.equal(applied.loads[1].notes, 'x · DAT reference ID R2');
  assert.equal(applied.changed.get('DAT-AAA').id, 'R1');
  const again = planDatSync({ existing: applied.loads, datLoads: dat, complete: true, now });
  assert.deepEqual(again.renames, [], 'done once');
});

test('sections of one customer number are sisters (RXO Panels and SNB lists count for DAT dedupe)', async () => {
  const { sisterAccounts, customerNumberKey } = await import('./datSync.js');
  const names = ['R X O 2429200 - VAN', 'R X O 2429200 - Panels', 'R X O 2429200 - SNB', 'RXO 2429200 - UPS', 'Nolan 965974 - VAN', 'AMERI 18347- ATZ', 'AMERI 18347- ATZ - FLAT'];
  assert.deepEqual(sisterAccounts('R X O 2429200 - VAN', names), ['R X O 2429200 - Panels', 'R X O 2429200 - SNB', 'RXO 2429200 - UPS']);
  assert.deepEqual(sisterAccounts('AMERI 18347- ATZ - FLAT', names), ['AMERI 18347- ATZ']);
  assert.equal(customerNumberKey('Square 2570577'), 'SQUARE2570577');
  assert.deepEqual(sisterAccounts('No number', names), []);
});

// Daniel 2026-12-10: "The only loads I want ... into the RXO account are the hazmat loads from DAT the
// other ones I don't need them anymore I get the list and it's a huge list".
test('RXO sections each take their own equipment from DAT again (12/10, after hazmat only)', async () => {
  const { datGroupsFor, datGroupsOfCompany, missingDatAccounts } = await import('./datSync.js');
  const rxo = 'RXO/Coyote Logistics';
  const customers = [
    { name: 'R X O 2429200 - Haz', datCompany: rxo }, { name: 'R X O 2429200 - VAN', datCompany: rxo },
    { name: 'R X O 2429200 - REEFER', datCompany: rxo }, { name: 'R X O 2429200 - Flat', datCompany: rxo, datLoads: ['flatbed', 'van'] },
    { name: 'Nolan 965974 - VAN', datCompany: 'Nolan Transportation Group Inc' }, { name: 'Nolan 965974 - HAZ', datCompany: 'Nolan Transportation Group Inc' }
  ];
  assert.deepEqual(datGroupsFor('R X O 2429200 - Haz', customers), ['hazmat']);
  assert.deepEqual(datGroupsFor('R X O 2429200 - VAN', customers), ['van']);
  assert.deepEqual(datGroupsFor('R X O 2429200 - REEFER', customers), ['reefer']);
  assert.deepEqual(datGroupsFor('R X O 2429200 - Flat', customers), ['van', 'flatbed'], 'its Rules picks');
  assert.deepEqual(datGroupsOfCompany(rxo, customers), ['van', 'reefer', 'flatbed', 'hazmat']);
  assert.deepEqual(datGroupsOfCompany('nolan transportation group inc', customers), ['van', 'hazmat']);
  assert.deepEqual(missingDatAccounts(customers.slice(0, 4), customers.map(item => item.name)), [], 'the sections are all there: none is made again');
  // Other customers are as before.
  assert.deepEqual(datGroupsFor('Nolan 965974 - VAN', customers), ['van']);
});

test('RXO export: a DAT load needs a reference ID (12/10)', async () => {
  const { isDatLoadWithoutReference } = await import('./datSync.js');
  assert.equal(isDatLoadWithoutReference({ id: 'DAT-1TVI5JK', fromDat: true }), true);
  assert.equal(isDatLoadWithoutReference({ id: '32309099', fromDat: true, datReference: '32309099' }), false);
  assert.equal(isDatLoadWithoutReference({ id: 'DAT-1TVI5JK', fromDat: true, datReference: '32309099' }), false, 'posted under its old number, reference in the notes');
  assert.equal(isDatLoadWithoutReference({ id: '24951577', status: 'OPEN' }), false, 'list loads always have their order number');
});

test.skip('(until 12/14) AHP: RXO DAT loads of 0-450 miles outside Texas go to AHP once his list is here', async () => {
  const { splitRxoDatLoads } = await import('./datSync.js');
  const loads = [
    { id: 'a', origSt: 'TN', destSt: 'GA', miles: '380' },
    { id: 'b', origSt: 'TN', destSt: 'NY', miles: '700' },
    { id: 'c', origSt: 'TX', destSt: 'OK', miles: '200' },
    { id: 'd', origSt: 'TN', destSt: 'CA', miles: '1900' }
  ];
  const ids = list => list.map(load => load.id);
  const both = splitRxoDatLoads('R X O 2429200 - VAN', loads, { snbAccount: 'R X O 2429200 - SNB', hasSnb: true, ahpAccount: 'R X O 2429200 - AHP', hasAhp: true });
  assert.deepEqual([ids(both.mine), ids(both.snb), ids(both.ahp)], [['c', 'd'], ['b'], ['a']]);
  const noAhp = splitRxoDatLoads('R X O 2429200 - VAN', loads, { snbAccount: 'R X O 2429200 - SNB', hasSnb: true, ahpAccount: 'R X O 2429200 - AHP', hasAhp: false });
  assert.deepEqual([ids(noAhp.mine), ids(noAhp.snb), ids(noAhp.ahp)], [['a', 'c', 'd'], ['b'], []], 'no AHP list yet: his share stays with Daniel');
  assert.deepEqual(ids(splitRxoDatLoads('R X O 2429200 - AHP', loads, { ahpAccount: 'R X O 2429200 - AHP', hasAhp: true }).mine), ['a', 'b', 'c', 'd'], 'AHP\'s own list is not split');
});

test('a load DAT dropped that was booked afterwards is never opened again when DAT shows the lane again (12/11 Coolmore Blytheville -> Arlington)', () => {
  const now = Date.parse('2026-12-11T19:40:00Z');
  const existing = [
    lane('IMG-1796851797685-7', 'BLYTHEVILLE', 'ARLINGTON', '12/14/2026', { fromDat: true, status: 'BOOKED', datGoneAt: '2026-12-11T15:30:00.000Z', coveredAt: '2026-12-11T15:30:00.000Z', driver: 'Carlos', truck: '580948', bookedAt: '2026-12-11T16:06:38.730Z', landstarLoadId: '194113575', landstarExportedAt: '2026-12-11T16:07:00.000Z' }),
    lane('DAT-GONE', 'OSCEOLA', 'DALLAS', '12/14/2026', { fromDat: true, status: 'ENT', datGoneAt: 'x', coveredAt: 'x', landstarLoadId: '2' })
  ];
  const datLoads = [lane('DAT-9', 'BLYTHEVILLE', 'ARLINGTON', '12/14/2026'), lane('DAT-8', 'OSCEOLA', 'DALLAS', '12/14/2026')];
  const plan = planDatSync({ existing, datLoads, complete: true, now });
  assert.deepEqual(plan.restore, ['DAT-GONE'], 'only the load nobody is on');
  assert.deepEqual(plan.fresh, []);
  const applied = applyDatSync(existing, plan, { now });
  const booked = applied.loads.find(load => load.id === 'IMG-1796851797685-7');
  assert.equal(booked.status, 'BOOKED');
  assert.equal(booked.landstarLoadId, '194113575', 'its Landstar load stays');
  assert.equal(applied.loads.find(load => load.id === 'DAT-GONE').status, 'OPEN');
  // Even a plan that names it (made before the booking) leaves a booked load alone.
  const forced = applyDatSync(existing, { ...plan, restore: ['IMG-1796851797685-7'] }, { now });
  assert.equal(forced.loads.find(load => load.id === 'IMG-1796851797685-7').status, 'BOOKED');
  assert.equal(forced.restored, 0);
});

test('the DAT check stays fast at Nolan VAN size (12/14: about 2 seconds of frozen screen every 15 minutes)', () => {
  const make = (i, extra = {}) => ({
    id: `DAT-${i}`, origCity: `CITY${(i * 7) % 400}`, origSt: 'TX', origZip: String(10000 + ((i * 7) % 400) * 37),
    destCity: `CITY${(i * 13 + 5) % 400}`, destSt: 'OH', destZip: String(10000 + ((i * 13 + 5) % 400) * 37),
    pickupTime: `12/1${4 + (i % 3)}/2026 0800 - 1600`, status: 'OPEN', fromDat: 'true', eCode: 'V', ...extra
  });
  const existing = Array.from({ length: 1150 }, (_, i) => make(i));
  const datLoads = Array.from({ length: 1100 }, (_, i) => make(i + 60, { datReference: `REF${i}` }));
  const started = Date.now();
  const plan = planDatSync({ existing, datLoads, allDatLoads: datLoads, groups: ['van'], answered: ['van'], complete: true, now: 1 });
  assert.equal(plan.fresh.length, 10);
  // About 80 ms alone; well under the old 1.9 s even when every test file runs at once.
  assert.ok(Date.now() - started < 1500, `took ${Date.now() - started} ms`);
});

test('RXO loads from DAT come in only with a load number as their reference ID; other customers all (12/14)', async () => {
  const { keepRxoDatLoads } = await import('./datSync.js');
  const loads = [{ id: '24950817', datReference: '24950817' }, { id: 'DAT-7FIM78' }, { id: 'ABC12', datReference: 'LANDJA' }, { id: '32331234' }];
  assert.deepEqual(keepRxoDatLoads('R X O 2429200 - VAN', loads).map(load => load.id), ['24950817', '32331234']);
  assert.equal(keepRxoDatLoads('Nolan 965974 - VAN', loads).length, 4);
});

test('RXO DAT loads without a load number already in a list are found for removal, untouched ones only (12/14)', async () => {
  const { rxoLoadsWithoutNumber } = await import('./datSync.js');
  const loads = [
    { id: 'DAT-101DTAA', fromDat: true, status: 'OPEN' },
    { id: '4STOPS', fromDat: true, datReference: '4DROPS', status: 'OPEN' },
    { id: '24978908', fromDat: true, datReference: '24978908', status: 'OPEN' },
    { id: 'DAT-2', fromDat: true, datReference: 'load 24978999', status: 'OPEN' },
    { id: 'DAT-3', fromDat: true, status: 'BOOKED' },
    { id: 'DAT-4', fromDat: true, status: 'OPEN', truck: '583737' },
    { id: 'DAT-5', fromDat: true, status: 'OPEN', landstarLoadId: '194000001' },
    { id: 'DAT-6', fromDat: true, status: 'OFFER', offer: { rate: 2000 } },
    { id: 'IMG-7', status: 'OPEN' }
  ];
  assert.deepEqual(rxoLoadsWithoutNumber('R X O 2429200 - VAN', loads), ['DAT-101DTAA', '4STOPS']);
  assert.deepEqual(rxoLoadsWithoutNumber('R X O 2429200 - SNB', loads), ['DAT-101DTAA', '4STOPS']);
  assert.deepEqual(rxoLoadsWithoutNumber('Nolan 965974 - VAN', loads), [], 'any other customer: nothing');
  assert.deepEqual(rxoLoadsWithoutNumber('R X O 2429200 - VAN', null), []);
});
