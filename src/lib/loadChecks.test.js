import assert from 'node:assert/strict';
import test from 'node:test';
import { getLoadProblems, describeImportProblems } from './loadChecks.js';

const good = {
  id: '2294312', status: 'OPEN', origCity: 'BARTOW', origSt: 'FL', origZip: '33830', destCity: 'MADISONVILLE', destSt: 'TN', destZip: '37354',
  pickupTime: '12/09/2026 0700 - 12/09/2026 1400', deliveryTime: '12/10/2026 1000 - 12/10/2026 1000', weight: '37355 lbs', miles: '612', eCode: 'VZ'
};

test('a normal load has nothing to check', () => {
  assert.deepEqual(getLoadProblems(good, 'Para 1522166 - HAZ'), []);
});

test('Para #2294588 (225 lbs from the picture) is flagged; a delivery at the pickup time is fine (the export moves it)', () => {
  const load = { ...good, id: '2294588', origCity: 'ATLANTA', origSt: 'GA', origZip: '30337', destCity: 'ESTILL', destSt: 'SC', destZip: '29918',
    pickupTime: '12/07/2026 0800 - 12/07/2026 1600', deliveryTime: '12/07/2026 0800 - 12/08/2026 1700', weight: '225 lbs', miles: '233', status: 'BOOKED' };
  assert.deepEqual(getLoadProblems(load, 'Para 1522166 - HAZ'), ['weight 225 lbs looks too low']);
});

test('what the export would refuse is flagged in plain words', () => {
  const load = { ...good, weight: '', deliveryTime: '12/08/2026 0800 - 12/08/2026 1200', origZip: '', origSt: '', miles: '', eCode: 'XX?' };
  assert.deepEqual(getLoadProblems(load, 'R X O 2429200 - VAN'), [
    'weight missing', 'delivery starts before pickup', 'pickup state missing', 'miles missing', 'equipment not recognized'
  ]);
  assert.deepEqual(getLoadProblems({ ...good, pickupTime: 'TBD' }, 'R X O 2429200 - VAN'), ['pickup date/time can\'t be read']);
  assert.deepEqual(getLoadProblems({ ...good, destCity: '', destZip: '' }, 'R X O 2429200 - VAN'), ['delivery city missing']);
  assert.deepEqual(getLoadProblems({ ...good, origCity: '', origSt: '', origZip: '33830' }, 'R X O 2429200 - VAN'), [], 'a ZIP is enough');
});

test('account rules: UPS weight is not checked, CH may have no miles, covered loads are not checked', () => {
  assert.deepEqual(getLoadProblems({ ...good, weight: '2 lbs' }, 'R X O 2429200 - UPS'), []);
  assert.deepEqual(getLoadProblems({ ...good, miles: '' }, 'CH 593772 - ATZ H'), []);
  assert.deepEqual(getLoadProblems({ ...good, weight: '', status: 'ENT' }, 'R X O 2429200 - VAN'), []);
});

test('the note after an import names the loads to check', () => {
  const loads = [good, { ...good, id: 'A1', weight: '225' }, { ...good, id: 'A2', miles: '' }];
  assert.equal(describeImportProblems('Para 1522166 - HAZ', loads),
    '⚠ 2 imported loads in Para 1522166 - HAZ need a check before export:\n'
    + '• #A1 BARTOW → MADISONVILLE: weight 225 lbs looks too low\n'
    + '• #A2 BARTOW → MADISONVILLE: miles missing');
  assert.equal(describeImportProblems('Para 1522166 - HAZ', [good]), '');
});
