import test from 'node:test';
import assert from 'node:assert/strict';
import { keepNewerDriverInfo, replaceImportedCustomerLoads } from './importRules.js';
// A pickup a few days from today ("MM/DD/YYYY 0900"): fixed dates pass and the loads count as picked up.
const futurePickup = days => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return `${String(date.getMonth() + 1).padStart(2, '0')}/${String(date.getDate()).padStart(2, '0')}/${date.getFullYear()} 0900`;
};


test('an import keeps driver info and an offer typed while it was running', () => {
  const imported = [{ id: '1', status: 'OPEN', tag: 'OPEN', rateInput: '1500' }, { id: '2', status: 'OPEN', tag: 'OPEN' }];
  const now = [
    { id: '1', status: 'OFFER', tag: 'OFFER', driver: 'Terry', driverPhone: '586-926-3292', offer: { rate: 1700 } },
    { id: '2', status: 'OPEN', tag: 'OPEN', driver: '' }
  ];
  const [one, two] = keepNewerDriverInfo(imported, now);
  assert.equal(one.driver, 'Terry');
  assert.equal(one.driverPhone, '586-926-3292');
  assert.deepEqual(one.offer, { rate: 1700 });
  assert.equal(one.status, 'OFFER', 'not turned back to OPEN');
  assert.equal(one.rateInput, '1500', 'the import still updates the load itself');
  assert.equal(two, imported[1], 'a load nobody touched is left as imported');
});

test('a load back on the list after being removed for dropping off posts again; a covered one stays removed', () => {
  const base = { origCity: 'A', origSt: 'TX', destCity: 'B', destSt: 'OK', pickupTime: '12/08/2026 0900', rateInput: '1500', rateSource: 'dat-api' };
  const existing = [
    { ...base, id: '1', status: 'OPEN', landstarExportedAt: '2026-11-30T15:00:00Z', landstarPosting: { originZip: '1' }, landstarRemoval: { state: 'gone', at: '2026-11-30T16:00:00Z' } },
    { ...base, id: '2', destCity: 'C', status: 'OPEN', landstarExportedAt: '2026-11-30T15:00:00Z', landstarPosting: { originZip: '1' }, landstarRemoval: { state: 'gone', reason: 'covered', at: '2026-11-30T16:00:00Z' } }
  ];
  const imported = [{ ...base, id: '1' }, { ...base, id: '2', destCity: 'C' }];
  const result = replaceImportedCustomerLoads('R X O 2429200 - REEFER', imported, existing);
  const back = result.loads.find(load => load.id === '1');
  const covered = result.loads.find(load => load.id === '2');
  assert.equal(back.landstarRemoval, undefined, 'removal mark cleared');
  assert.equal(back.landstarExportedAt, undefined, 'it exports again');
  assert.ok(covered.landstarRemoval, 'a covered load stays removed');
});

test('a new RXO REEFER list replaces the old one: loads not on it go, booked ones stay', () => {
  const base = { origCity: 'A', origSt: 'TX', destCity: 'B', destSt: 'OK', eCode: 'R', rateInput: '1500', rateSource: 'dat-api' };
  const existing = [
    { ...base, id: '100', status: 'OPEN', pickupTime: '12/08/2026 0900' },
    { ...base, id: '200', destCity: 'C', status: 'OPEN', pickupTime: '12/08/2026 0900' },
    { ...base, id: '300', destCity: 'D', status: 'BOOKED', pickupTime: '12/08/2026 0900' }
  ];
  const result = replaceImportedCustomerLoads('R X O 2429200 - REEFER', [{ ...base, id: '100', pickupTime: '12/08/2026 0900' }], existing);
  const ids = result.loads.map(load => String(load.id)).sort();
  assert.equal(result.additive, false, 'a full list, not merged');
  assert.deepEqual(ids, ['100', '300'], 'the old load not on the list is gone; booked stays');
});

test('review 2026-11-30: a covered load back on the list starts fresh; a new pickup day is a new load', () => {
  const base = { origCity: 'A', origSt: 'TX', destCity: 'B', destSt: 'OK', eCode: 'V', rateInput: '1500', rateSource: 'dat-api' };
  const customer = 'Para 1522166 - HAZ';
  // Covered (dropped off a list) and back on it: no coveredAt, posted again.
  const covered = [{ ...base, id: '111', status: 'ENT', pickupTime: futurePickup(3), coveredAt: '2026-11-30T15:00:00Z', landstarExportedAt: '2026-11-29T15:00:00Z' }];
  const back = replaceImportedCustomerLoads(customer, [{ ...base, id: '111', pickupTime: futurePickup(3) }], covered).loads.find(load => load.id === '111');
  assert.equal(back.status, 'OPEN');
  assert.equal(back.coveredAt, undefined, 'the next drop is caught again');
  assert.equal(back.landstarExportedAt, undefined, 'it posts again (its old posting was taken down)');
  // Booked 333 with a driver; the list now has 333 on another pickup day.
  const booked = [{ ...base, id: '333', status: 'BOOKED', pickupTime: '12/01/2026 0900', driver: 'Joe', truck: '420', bookedAt: '2026-11-30T12:00:00Z',
    landstarPosting: { originZip: '1' }, landstarLoadId: '191' }];
  const result = replaceImportedCustomerLoads(customer, [{ ...base, id: '333', pickupTime: futurePickup(4) }], booked).loads;
  const ids = result.map(load => load.id);
  assert.equal(new Set(ids).size, ids.length, 'no two loads share an id');
  const fresh = result.find(load => load.status === 'OPEN');
  assert.ok(fresh && fresh.id !== '333', 'the new day gets its own id');
  assert.equal(fresh.driver, undefined);
  assert.equal(fresh.truck, undefined);
  assert.equal(fresh.landstarPosting, undefined);
  assert.equal(fresh.landstarLoadId, undefined);
  assert.equal(result.find(load => load.id === '333').driver, 'Joe', 'the booked load keeps its driver');
});

test('Para: a covered load leaves the account at the next list once it is off Landstar (Daniel 2026-12-01)', () => {
  const base = { origCity: 'A', origSt: 'TX', destCity: 'B', destSt: 'OK', eCode: 'VZ', rateInput: '1500', rateSource: 'user-entered', pickupTime: '12/08/2026 0900' };
  const now = Date.parse('2026-12-01T16:00:00Z');
  const existing = [
    { ...base, id: '1', status: 'OPEN' },
    { ...base, id: '2', destCity: 'C', status: 'ENT', coveredAt: '2026-12-01T12:00:00Z', landstarLoadId: '191', landstarRemoval: { state: 'gone' } },
    { ...base, id: '3', destCity: 'D', status: 'ENT', coveredAt: '2026-12-01T12:00:00Z' },
    { ...base, id: '4', destCity: 'E', status: 'ENT', coveredAt: '2026-12-01T12:00:00Z', landstarLoadId: '192', landstarRemoval: { state: 'queued' } }
  ];
  const keep = ids => replaceImportedCustomerLoads(ids.customer, [{ ...base, id: '1' }], existing, { now }).loads.map(load => load.id).sort();
  assert.deepEqual(keep({ customer: 'Para 1522166 - HAZ' }), ['1', '4'], 'off Landstar: gone; removal still running: stays');
  assert.deepEqual(keep({ customer: 'Para 1522166 - N HAZ' }), ['1', '4']);
  assert.deepEqual(keep({ customer: 'R X O 2429200 - REEFER' }), ['1', '2', '3', '4'], 'other customers keep covered loads 30 days');
});

test('AMERI numbers keep their letters: 1210LOV1 is not 1210OTT1 (12/09 Ranchester took Ottawa\'s posting)', async () => {
  const { normalizeLoadId } = await import('./importRules.js');
  assert.notEqual(normalizeLoadId('1210LOV1'), normalizeLoadId('1210OTT1'));
  assert.equal(normalizeLoadId('1210lov1'), normalizeLoadId('1210LOV1'));
  assert.equal(normalizeLoadId('#24822555'), '24822555', 'other customers still compare by digits');
  const ottawa = { id: '1210OTT1', status: 'OPEN', origCity: 'COLONY', origSt: 'WY', destCity: 'OTTAWA', destSt: 'KS', eCode: 'VR',
    pickupTime: futurePickup(1).replace(' 0900', ' 0600 - 2300'), rateInput: '2400', rateSource: 'user-entered',
    landstarPosting: { originZip: '82710', destZip: '66067' }, landstarLoadId: '193574784', inquiryToken: 'ottawa-token' };
  const ranchester = { id: '1210LOV1', status: 'OPEN', origCity: 'RANCHESTER', origSt: 'WY', destCity: 'LOVELL', destSt: 'WY', eCode: 'VR',
    pickupTime: ottawa.pickupTime, rateInput: '' };
  const result = replaceImportedCustomerLoads('AMERI 18347- ATZ', [ranchester], [ottawa], { additive: true }).loads;
  const byId = Object.fromEntries(result.map(load => [load.id, load]));
  assert.equal(byId['1210OTT1'].destCity, 'OTTAWA', 'Ottawa stays Ottawa');
  assert.equal(byId['1210OTT1'].landstarLoadId, '193574784');
  assert.equal(byId['1210LOV1'].destCity, 'LOVELL');
  assert.equal(byId['1210LOV1'].landstarLoadId, undefined, 'Ranchester gets no Landstar link of Ottawa');
  assert.equal(byId['1210LOV1'].inquiryToken, undefined);
});

// Daniel 2026-12-10: "When I import from DAT to any account it should not remove any load that I import in a different way".
test('a DAT import keeps every load imported another way, even ones other clean-ups would drop', () => {
  const pickup = futurePickup(2);
  const existing = [
    { id: '2294313', status: 'OPEN', origCity: 'BARTOW', origSt: 'FL', destCity: 'MIAMI', destSt: 'FL', pickupTime: pickup },
    { id: 'IMG-1796851985691-4', status: 'OPEN', origCity: 'LAREDO', origSt: 'TX', destCity: 'MONTERREY', destSt: 'NL', pickupTime: pickup },
    { id: '2290001', status: 'ENT', coveredAt: '2026-10-01T00:00:00Z', landstarExportedAt: '2026-10-01T00:00:00Z', origCity: 'A', origSt: 'GA', destCity: 'B', destSt: 'FL', pickupTime: pickup }
  ];
  const dat = [
    { id: '2294313', fromDat: true, status: 'OPEN', origCity: 'TAMPA', origSt: 'FL', destCity: 'OCALA', destSt: 'FL', pickupTime: pickup, rateInput: '900' },
    { id: 'DAT-NEW', fromDat: true, status: 'OPEN', origCity: 'DALLAS', origSt: 'TX', destCity: 'TULSA', destSt: 'OK', pickupTime: pickup }
  ];
  const result = replaceImportedCustomerLoads('Para 1522166 - VAN', dat, existing, { additive: true, allowGeneratedIds: true, reportDroppedPostings: false, keepOtherLoads: true });
  const byId = id => result.loads.filter(load => load.id === id);
  assert.equal(byId('2294313').length, 1);
  assert.equal(byId('2294313')[0].origCity, 'BARTOW', 'the list load is not overwritten by a DAT load with its number');
  assert.equal(byId('2294313')[0].fromDat, undefined);
  assert.equal(byId('IMG-1796851985691-4').length, 1, 'a Mexico screenshot load stays');
  assert.equal(byId('2290001').length, 1, 'an old covered load stays');
  assert.equal(byId('DAT-NEW').length, 1, 'the new DAT load comes in');
  // Without the DAT rule (a list import) the clean-ups still apply.
  const list = replaceImportedCustomerLoads('Para 1522166 - VAN', dat, existing, { additive: true, allowGeneratedIds: true, reportDroppedPostings: false });
  assert.equal(list.loads.some(load => load.id === 'IMG-1796851985691-4'), false);
});

test('Para: a load that was on Para\'s own list goes when a full list no longer has it, also when DAT shows it too (12/11 #2296654)', () => {
  const customer = 'Para 1522166 - HAZ';
  const pickup = futurePickup(3);
  const posted = { landstarPosting: { originZip: '49444' }, landstarExportedAt: '2026-12-11T16:27:15.433Z', landstarLoadId: '194118872' };
  const base = { eCode: 'VZ', status: 'OPEN', pickupTime: pickup };
  const existing = [
    // On Para's morning picture (its comment is the picture's), and DAT showed it too.
    { ...base, ...posted, id: '2296654', fromDat: true, origCity: 'MUSKEGON', origSt: 'MI', destCity: 'POPLAR BLUFF', destSt: 'MO', planningComment: '$2000 UN1789 .; driving miles calculated by Google Routes' },
    // Only DAT ever brought this one.
    { ...base, ...posted, landstarLoadId: '194118999', id: '2297095', fromDat: true, origCity: 'MEDLEY', origSt: 'FL', destCity: 'MCDONOUGH', destSt: 'GA', planningComment: 'Imported from DAT search (Paramount Transportation Logistics Services Llc); driving miles calculated by Google Routes' },
    { ...base, id: '2295053', origCity: 'LOS ANGELES', origSt: 'CA', destCity: 'NEVILLE ISLAND', destSt: 'PA' }
  ];
  const list = [
    { ...base, id: '2295053', origCity: 'LOS ANGELES', origSt: 'CA', destCity: 'NEVILLE ISLAND', destSt: 'PA' },
    { ...base, id: '2296422', eCode: 'RE', origCity: 'GREENVILLE', origSt: 'SC', destCity: 'CINCINNATI', destSt: 'OH' }
  ];
  const now = Date.now();
  const result = replaceImportedCustomerLoads(customer, list, existing, { keepManualEnt: true, now });
  const byId = Object.fromEntries(result.loads.map(load => [load.id, load]));
  assert.equal(byId['2296654'].status, 'ENT', 'on the list before, not on it now: covered');
  assert.deepEqual(result.droppedPostings.map(item => item.loadId), ['2296654'], 'and its posting comes off Landstar');
  assert.equal(byId['2297095'].status, 'OPEN', 'a load only DAT brought still follows DAT');
  assert.equal(byId['2296422'].onCustomerList, true, 'list loads are marked');
  assert.equal(byId['2295053'].onCustomerList, true);
  // Off Landstar an hour later: the covered card stays (a day), so the DAT search does not bring the load straight back.
  const offBoard = result.loads.map(load => (load.id === '2296654' ? { ...load, landstarRemoval: { state: 'removed' } } : load));
  const hourLater = replaceImportedCustomerLoads(customer, list, offBoard, { keepManualEnt: true, now: now + 60 * 60 * 1000 });
  assert.ok(hourLater.loads.some(load => load.id === '2296654' && load.status === 'ENT'));
  const nextDay = replaceImportedCustomerLoads(customer, list, offBoard, { keepManualEnt: true, now: now + 25 * 60 * 60 * 1000 });
  assert.equal(nextDay.loads.some(load => load.id === '2296654'), false, 'after a day it leaves the account');
  // A load marked as on the list (new imports) goes the same way, whatever its comment says.
  const marked = existing.map(load => (load.id === '2297095' ? { ...load, onCustomerList: true } : load));
  assert.equal(replaceImportedCustomerLoads(customer, list, marked, { keepManualEnt: true, now }).loads.find(load => load.id === '2297095').status, 'ENT');
  // Other customers: a load DAT brought is still only DAT's to take off.
  const other = replaceImportedCustomerLoads('TEST 123456 - HAZ', list, existing.map(load => ({ ...load })), { additive: false, keepManualEnt: true, now });
  assert.equal(other.loads.find(load => load.id === '2296654').status, 'OPEN');
});

test('two AMERI picture rows on the same lane and day with different order numbers are two loads (12/14)', async () => {
  const { replaceImportedCustomerLoads } = await import('./importRules.js');
  const row = (id, order) => ({
    id, origCity: 'COLONY', origSt: 'WY', destCity: 'HOLIDAY CITY', destSt: 'OH', pickupTime: '12/14/2026 0600 - 2300',
    deliveryTime: '12/17/2026 0700 - 2100', status: 'OPEN', eCode: 'VR', planningComment: order ? `AMERI order ${order}` : ''
  });
  const now = new Date(2026, 11, 14, 8).getTime();
  // One already here from DAT: the first row takes it, the second is a new load.
  const fromDat = { ...row('DAT-XK6FEA', ''), fromDat: true };
  const result = replaceImportedCustomerLoads('AMERI 18347- ATZ', [row('1214HOL1', '2555594'), row('1214HOL2', '2555595')], [fromDat], { now });
  const ids = result.loads.filter(load => load.destCity === 'HOLIDAY CITY').map(load => load.id).sort();
  assert.deepEqual(ids, ['1214HOL2', 'DAT-XK6FEA']);
  assert.equal(result.laneDayDuplicateCount, 0);
  // The same order twice, or rows with no order number: still one load.
  assert.equal(replaceImportedCustomerLoads('AMERI 18347- ATZ', [row('1214HOL1', '2555594'), row('1214HOL2', '2555594')], [], { now }).laneDayDuplicateCount, 1);
  assert.equal(replaceImportedCustomerLoads('AMERI 18347- ATZ', [row('1214HOL1', ''), row('1214HOL2', '')], [], { now }).laneDayDuplicateCount, 1);
});
