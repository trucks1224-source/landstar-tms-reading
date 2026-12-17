import assert from 'node:assert/strict';
import test from 'node:test';
import { rateConToLoad, rateConEquipment, isRateConFile, RATE_CON_INSTRUCTIONS } from './rateConImport.js';

// What the AI reader gives for Daniel's 12/17 AMERI confirmation (order 2555415).
const ameri = {
  loadId: '2555415', equipment: 'Van (DAT)',
  origCity: 'Cedarburg', origState: 'WI', origZip: '53012',
  destCity: 'Brantford', destState: 'ON', destZip: 'N3P 0A1',
  pickupFrom: '12/28/2026 0700', pickupTo: '12/28/2026 0700',
  deliveryFrom: '12/29/2026 0700', deliveryTo: '12/29/2026 0700',
  weight: '39603.0', miles: '545.0', rate: '1500.00', onHold: false, hazmat: false,
  notes: 'Cat litter; BOL 65039759; GHL Intl Inc Pioneer Pet to Normerica Intl; PO CY4 TO BD2 12/3'
};

test('an AMERI rate confirmation becomes one open load that needs capacity, at the confirmation rate', () => {
  const now = Date.UTC(2026, 11, 17, 15);
  const { load, error } = rateConToLoad({ loads: [ameri] }, { now });
  assert.equal(error, undefined);
  assert.equal(load.id, '2555415');
  assert.equal(load.eCode, 'V');
  assert.equal(load.status, 'OPEN');
  assert.equal(load.needsCapacity, 'true');
  assert.equal(load.rateInput, '1500');
  assert.equal(load.rateSource, 'user-entered');
  assert.equal(load.origCity, 'CEDARBURG');
  assert.equal(load.destSt, 'ON');
  assert.equal(load.destZip, 'N3P 0A1', 'a Canadian postal code stays as written');
  assert.equal(load.weight, '39603 lbs');
  assert.equal(load.miles, '545');
  assert.equal(load.pickupTime, '12/28/2026 0700', 'one time, like the other AMERI loads');
  assert.equal(load.deliveryTime, '12/29/2026 0700');
  assert.equal(load.puDate, 'PU: 12/28/26 0700');
  assert.match(load.planningComment, /^From rate confirmation \(pre-booked\); Cat litter/);
  assert.equal(load.rateConAt, '2026-12-17T15:00:00.000Z');
});

test('no load or no order number adds nothing; a second load is mentioned, not added', () => {
  assert.match(rateConToLoad({ loads: [] }).error, /no load/);
  assert.match(rateConToLoad(null).error, /no load/);
  assert.match(rateConToLoad({ loads: [{ ...ameri, loadId: '' }] }).error, /order number/);
  const two = rateConToLoad({ loads: [ameri, { ...ameri, loadId: '2' }] });
  assert.equal(two.load.id, '2555415');
  assert.match(two.load.notes, /2 loads; only the first/);
});

test('trailer types and files', () => {
  assert.equal(rateConEquipment('Reefer'), 'R');
  assert.equal(rateConEquipment('Flatbed 48'), 'F');
  assert.equal(rateConEquipment('53 Dry Van'), 'V');
  assert.equal(rateConEquipment(''), 'V');
  assert.equal(isRateConFile({ type: 'application/pdf' }), true);
  assert.equal(isRateConFile({ type: '', name: '65193_Confirmation.PDF' }), true);
  assert.equal(isRateConFile({ type: 'image/png' }), true);
  assert.equal(isRateConFile({ type: 'text/plain', name: 'x.txt' }), false);
  assert.ok(RATE_CON_INSTRUCTIONS.length < 3000, 'the website reader keeps 3,000 characters of instructions');
});
