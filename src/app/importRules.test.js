import test from 'node:test';
import assert from 'node:assert/strict';
import { keepNewerDriverInfo } from './importRules.js';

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
