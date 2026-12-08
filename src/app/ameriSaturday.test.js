import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAmeriLoadDefaults } from './laneRates.js';
import { getPasteImportChoices } from './chatAccounts.js';

const colony = pickupTime => ({ origCity: 'COLONY', origSt: 'WY', destCity: 'BUCKEYE', destSt: 'AZ', pickupTime, deliveryTime: '12/16/2026 0900' });

// Daniel 2026-12-08: "colony loads on Saturday pick up anywhere from 8 to noon".
test('Colony pickups on a Saturday are 8 AM to noon; other days keep 6 AM to 11 PM', () => {
  assert.equal(applyAmeriLoadDefaults('AMERI 18347- ATZ', colony('12/12/2026 0600')).pickupTime, '12/12/2026 0800 - 1200');
  assert.equal(applyAmeriLoadDefaults('AMERI 18347- ATZ', colony('12/14/2026 0600')).pickupTime, '12/14/2026 0600 - 2300');
  // Another plant on a Saturday keeps its own hours.
  const eaton = { origCity: 'EATON', origSt: 'CO', destCity: 'COLONY', destSt: 'WY', pickupTime: '12/12/2026 0700', deliveryTime: '12/13/2026 0700' };
  assert.equal(applyAmeriLoadDefaults('AMERI 18347- ATZ', eaton).pickupTime, '12/12/2026 0700 - 1500');
});

test('a pasted screenshot can go into AMERI', () => {
  const choices = getPasteImportChoices([{ name: 'AMERI 18347- ATZ' }], { includeAmeri: true });
  assert.ok(choices.some(choice => choice.customer === 'AMERI 18347- ATZ'));
  assert.equal(getPasteImportChoices([]).some(choice => choice.customer === 'AMERI 18347- ATZ'), false, 'not offered for Para chat pictures');
});
