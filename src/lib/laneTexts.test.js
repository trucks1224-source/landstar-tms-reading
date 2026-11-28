import test from 'node:test';
import assert from 'node:assert/strict';
import { driverLanes, laneDrivers, laneTextsDue, laneText, sentKey } from './laneTexts.js';

const now = new Date(2026, 10, 28, 10, 0);
const map = { A: [
  { id: '1', status: 'BOOKED', driver: 'Mike Lopez', driverPhone: '(555) 111-2222', origSt: 'TX', destSt: 'NJ' },
  { id: '2', status: 'BOOKED', driver: 'Ann', driverPhone: '5553334444', origSt: 'CA', destSt: 'NV' },
  { id: '3', status: 'OPEN', landstarLoadId: '1901', origCity: 'LAREDO', origSt: 'TX', destCity: 'EDISON', destSt: 'NJ', pickupTime: '11/30/2026 0800', rateInput: '3000' },
  { id: '4', status: 'OPEN', landstarLoadId: '1902', landstarOffBoardAt: 'x', origSt: 'TX', destSt: 'NJ', pickupTime: '11/30/2026 0800' },
  { id: '5', status: 'OPEN', landstarLoadId: '1903', origSt: 'TX', destSt: 'NJ', pickupTime: '11/20/2026 0800' },
  { id: '6', status: 'OPEN', origSt: 'TX', destSt: 'NJ', pickupTime: '11/30/2026 0800' }
] };

test("a driver's lanes come from the loads they hauled", () => {
  assert.deepEqual(driverLanes(map)['5551112222'], { name: 'Mike Lopez', lanes: { 'TX>NJ': 1 } });
  assert.deepEqual(laneDrivers(map, map.A[2]).map(item => item.name), ['Mike Lopez']);
});

test('only approved drivers, only loads live on Landstar with a future pickup, each load once', () => {
  assert.deepEqual(laneTextsDue(map, {}, {}, now), [], 'nobody approved: no texts');
  const due = laneTextsDue(map, { 5551112222: 'Mike Lopez', 5553334444: 'Ann' }, {}, now);
  assert.equal(due.length, 1, 'Ann has no live load on her lane');
  assert.equal(due[0].to, '+15551112222');
  assert.deepEqual(due[0].loads.map(load => load.id), ['3'], 'off the board, past pickup and no Landstar # are left out');
  assert.deepEqual(laneTextsDue(map, { 5551112222: 'Mike' }, { [sentKey('5551112222', map.A[2])]: '2026-11-28' }, now), []);
  const text = laneText('Mike Lopez', due[0].loads);
  assert.match(text, /^Hi Mike, Broski Transportation/);
  assert.match(text, /Landstar #1901 Laredo, TX -> Edison, NJ \(picks up 11\/30\)/);
  assert.doesNotMatch(text, /\$|3000/, 'never a rate');
});
