import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMatchesRateRaise } from './botResults.js';

// Daniel 2026-12-16: #32335314 had no saved posting link, so the raise to $2,325 never reached it.
test('a raise finds a load with no saved posting by its ZIPs, pickup end and weight', () => {
  const raise = { posting: { originZip: '30120', destZip: '28625', pickupThru: '12/16/26 16:00', weight: 1 }, from: 1144, to: 2325 };
  const load = { id: '32335314', origZip: '30120', destZip: '28625', pickupTime: '12/16/2026 0800 - 1600', weight: '1 lbs' };
  assert.equal(loadMatchesRateRaise(load, raise), true);
  assert.equal(loadMatchesRateRaise({ ...load, pickupTime: '12/17/2026 0800 - 1600' }, raise), false, 'another day');
  assert.equal(loadMatchesRateRaise({ ...load, weight: '42000 lbs' }, raise), false, 'another weight');
  // A saved posting still decides when there is one.
  assert.equal(loadMatchesRateRaise({ ...load, landstarPosting: { originZip: '30120', destZip: '28625', pickupThru: '12/16/26 18:00', weight: 1 } }, raise), false);
});
