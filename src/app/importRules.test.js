import test from 'node:test';
import assert from 'node:assert/strict';
import { keepNewerDriverInfo, replaceImportedCustomerLoads } from './importRules.js';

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
