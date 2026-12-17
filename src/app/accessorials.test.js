import test from 'node:test';
import assert from 'node:assert/strict';
import { ACCESSORIAL_NAMES, addAccessorial, setAccessorialAmount, removeAccessorial, readAccessorials, accessorialsTotal, getDueAccessorials } from './accessorials.js';

test("MercuryGate's 85 charge names, each once, in its order", () => {
  assert.equal(ACCESSORIAL_NAMES.length, 85);
  assert.equal(new Set(ACCESSORIAL_NAMES).size, 85);
  assert.equal(ACCESSORIAL_NAMES[0], '53Ft');
  assert.equal(ACCESSORIAL_NAMES.at(-1), 'Yard Pull');
  assert.ok(ACCESSORIAL_NAMES.includes('Detention at Origin') && ACCESSORIAL_NAMES.includes('Sat/Sun/Holiday PU or DLVR'));
});

test('charges are added once, take an amount and come off', () => {
  let load = { id: '1' };
  load = addAccessorial(load, 'Loading');
  load = addAccessorial(load, 'Loading');
  load = addAccessorial(load, 'Not a MercuryGate name');
  assert.deepEqual(readAccessorials(load), [{ name: 'Loading', amount: '' }]);
  load = setAccessorialAmount(addAccessorial(load, 'Detention'), 'Loading', '$1,50.5x');
  load = setAccessorialAmount(load, 'Detention', '75');
  assert.equal(accessorialsTotal(load), 225.5);
  load = removeAccessorial(load, 'Detention');
  assert.deepEqual(readAccessorials(load), [{ name: 'Loading', amount: '150.5' }]);
});

test('the MercuryGate job: booked with a freight bill, charges with an amount, once per set of charges', () => {
  const load = { status: 'BOOKED', accessorials: [{ name: 'Loading', amount: '150' }, { name: 'Detention', amount: '' }] };
  assert.equal(getDueAccessorials({ ...load, status: 'OPEN' }, '7785171'), null);
  assert.equal(getDueAccessorials(load, ''), null);
  const due = getDueAccessorials(load, '7785171');
  assert.deepEqual(due, { key: 'accessorials:Loading=150', charges: [{ name: 'Loading', amount: 150 }] });
  assert.equal(getDueAccessorials({ ...load, mercurygate: { [due.key]: 'x' } }, '7785171'), null);
  const changed = getDueAccessorials({ ...load, mercurygate: { [due.key]: 'x' }, accessorials: [{ name: 'Loading', amount: '200' }] }, '7785171');
  assert.equal(changed.key, 'accessorials:Loading=200');
});
