import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { withAmeriSaturdayPickup } from './laneRates.js';
import { planNewLoads } from '../lib/assistantActions.js';

const colony = { origCity: 'COLONY', origSt: 'WY', destCity: 'HOPKINSVILLE', destSt: 'KY' };

describe('AMERI Colony Saturday pickup hours (Daniel 2026-12-17)', () => {
  it('a Saturday Colony pickup is 0800 - 1200', () => {
    assert.equal(withAmeriSaturdayPickup('AMERI 18347- ATZ', { ...colony, pickupTime: '12/19/2026 0800 - 1600' }).pickupTime, '12/19/2026 0800 - 1200');
  });
  it('weekdays, other origins, other customers and multi-day windows are left alone', () => {
    assert.equal(withAmeriSaturdayPickup('AMERI 18347- ATZ', { ...colony, pickupTime: '12/18/2026 0800 - 1600' }).pickupTime, '12/18/2026 0800 - 1600');
    assert.equal(withAmeriSaturdayPickup('AMERI 18347- ATZ', { ...colony, origCity: 'LOVELL', pickupTime: '12/19/2026 0800 - 1600' }).pickupTime, '12/19/2026 0800 - 1600');
    assert.equal(withAmeriSaturdayPickup('R X O 2429200 - VAN', { ...colony, pickupTime: '12/19/2026 0800 - 1600' }).pickupTime, '12/19/2026 0800 - 1600');
    assert.equal(withAmeriSaturdayPickup('AMERI 18347- ATZ', { ...colony, pickupTime: '12/18/2026 0800 - 12/19/2026 1600' }).pickupTime, '12/18/2026 0800 - 12/19/2026 1600');
  });
  it('a new Colony load the assistant creates on a Saturday gets 0800 - 1200', () => {
    const { loads } = planNewLoads({ customer: 'AMERI 18347- ATZ', rate: 3200, dates: ['12/19/2026'], newLoad: colony }, new Date(2026, 11, 17).getTime());
    assert.equal(loads[0].fields.pickupTime, '12/19/2026 0800 - 1200');
  });
});
