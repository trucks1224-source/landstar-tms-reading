import test from 'node:test';
import assert from 'node:assert/strict';
import { laneStats, rateWarning, topLanes } from './laneHistory.js';

const booked = (city, rate, driver, bookedAt) => ({ status: 'BOOKED', origCity: city, origSt: 'TX', destCity: 'EDISON', destSt: 'NJ', rateInput: String(rate), driver, bookedAt });
const map = { A: [
  booked('LAREDO', 3200, 'Rodney', '2026-11-20T10:00:00Z'),
  booked('LAREDO', 3000, 'Mike', '2026-11-25T10:00:00Z'),
  booked('DALLAS', 2600, 'Ann', '2026-11-22T10:00:00Z'),
  { status: 'OPEN', origCity: 'LAREDO', origSt: 'TX', destCity: 'EDISON', destSt: 'NJ', rateInput: '2500' }
] };

test("a load's lane history: same city pair first, otherwise the same states", () => {
  const open = map.A[3];
  const stats = laneStats(map, open);
  assert.equal(stats.scope, 'city');
  assert.equal(stats.count, 2);
  assert.equal(stats.average, 3100);
  assert.equal(stats.lowest, 3000);
  assert.deepEqual(stats.last, { rate: 3000, driver: 'Mike', truck: '', bookedAt: '2026-11-25T10:00:00Z' });
  const other = laneStats(map, { origCity: 'HOUSTON', origSt: 'TX', destCity: 'NEWARK', destSt: 'NJ' });
  assert.equal(other.scope, 'state');
  assert.equal(other.count, 3);
  assert.equal(laneStats(map, { origSt: 'CA', destSt: 'NV' }), null);
});

test('a rate more than 10% under what drivers took is flagged with a suggestion', () => {
  const stats = laneStats(map, map.A[3]);
  assert.deepEqual(rateWarning({ rateInput: '2500' }, stats), { low: true, percent: 19, suggested: 3100 });
  assert.deepEqual(rateWarning({ rateInput: '3000' }, stats), { low: false });
  assert.deepEqual(topLanes(map)[0].lane, 'TX → NJ');
});
