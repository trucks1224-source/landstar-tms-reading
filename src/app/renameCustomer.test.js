import test from 'node:test';
import assert from 'node:assert/strict';
import { renameCustomerData } from './renameCustomer.js';

test('renaming a customer moves its rules, chat list names, lane rates, export history and rate history (12/09 COOLM)', () => {
  const laneKey = JSON.stringify(['COOLM 698845', 'BLYTHEVILLE', 'AR', 'DALLAS', 'TX', 'F']);
  const otherKey = JSON.stringify(['Para 1522166 - HAZ', 'A', 'B', 'C', 'D', 'V']);
  const moved = renameCustomerData({
    customerRules: { 'COOLM 698845': { screenshotInstructions: 'x' }, Other: { y: 1 } },
    chatSheetAccounts: { coolm: 'COOLM 698845', reefer: 'R X O 2429200 - ATZ R' },
    laneRates: { [laneKey]: { rate: '2300' }, [otherKey]: { rate: '1' }, plain: { rate: '2' } },
    exportedRegistry: { 'COOLM 698845': { ids: ['1'] }, Other: { ids: ['2'] } },
    rateHistory: [{ customer: 'COOLM 698845', rate: 1 }, { customer: 'Other', rate: 2 }]
  }, 'COOLM 698845', 'COOLM 2698845');
  assert.deepEqual(Object.keys(moved.customerRules).sort(), ['COOLM 2698845', 'Other']);
  assert.equal(moved.chatSheetAccounts.coolm, 'COOLM 2698845');
  assert.equal(moved.chatSheetAccounts.reefer, 'R X O 2429200 - ATZ R');
  assert.deepEqual(moved.laneRates[JSON.stringify(['COOLM 2698845', 'BLYTHEVILLE', 'AR', 'DALLAS', 'TX', 'F'])], { rate: '2300' });
  assert.deepEqual(moved.laneRates[otherKey], { rate: '1' });
  assert.deepEqual(moved.laneRates.plain, { rate: '2' });
  assert.deepEqual(Object.keys(moved.exportedRegistry).sort(), ['COOLM 2698845', 'Other']);
  assert.deepEqual(moved.rateHistory.map(entry => entry.customer), ['COOLM 2698845', 'Other']);
});
