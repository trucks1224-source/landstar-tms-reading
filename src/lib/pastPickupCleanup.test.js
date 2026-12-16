import test from 'node:test';
import assert from 'node:assert/strict';
import { isPastPickupLoad, removePastPickupLoads } from './pastPickupCleanup.js';

const now = new Date(2026, 10, 27, 21, 0).getTime();

test('open, ENT and on-hold loads whose pickup day is gone are removed', () => {
  assert.equal(isPastPickupLoad({ status: 'OPEN', pickupTime: '11/26/2026 0800 - 1500' }, now), true);
  assert.equal(isPastPickupLoad({ status: 'ENT', pickupTime: '11/20/26 0800' }, now), true);
  assert.equal(isPastPickupLoad({ status: 'ON HOLD', puDate: 'PU: 11/25/2026 0800' }, now), true);
});

test('booked loads, loads with a truck, today and multi-day windows stay', () => {
  assert.equal(isPastPickupLoad({ status: 'BOOKED', pickupTime: '11/20/2026 0800' }, now), false);
  assert.equal(isPastPickupLoad({ status: 'OPEN', truck: '427021', pickupTime: '11/20/2026 0800' }, now), false);
  assert.equal(isPastPickupLoad({ status: 'OPEN', pickupTime: '11/27/2026 0800 - 1500' }, now), false);
  assert.equal(isPastPickupLoad({ status: 'OPEN', pickupTime: '11/26/2026 0800 - 11/28/2026 1500' }, now), false);
  assert.equal(isPastPickupLoad({ status: 'OPEN', pickupTime: '' }, now), false, 'no date: kept');
});

test('removing counts per customer and keeps the map when nothing changes', () => {
  const map = {
    A: [{ id: '1', status: 'OPEN', pickupTime: '11/20/2026 0800' }, { id: '2', status: 'OPEN', pickupTime: '12/01/2026 0800' }],
    B: [{ id: '3', status: 'BOOKED', pickupTime: '11/20/2026 0800' }]
  };
  const { orders, removed } = removePastPickupLoads(map, now);
  assert.deepEqual(orders.A.map(load => load.id), ['2']);
  assert.equal(orders.B, map.B);
  assert.deepEqual(removed, { A: 1 });
  const again = removePastPickupLoads(orders, now);
  assert.equal(again.orders, orders);
});

test('a load read off a customer list today stays until tomorrow (AMERI early pickup day)', async () => {
  const { isPastPickupLoad } = await import('./pastPickupCleanup.js');
  const now = new Date(2026, 11, 4, 9, 0).getTime();
  const load = { status: 'OPEN', pickupTime: '12/03/2026 0600 - 2300' };
  assert.equal(isPastPickupLoad(load, now), true);
  assert.equal(isPastPickupLoad({ ...load, listedAt: new Date(2026, 11, 4, 8, 30).toISOString() }, now), false);
  assert.equal(isPastPickupLoad({ ...load, listedAt: new Date(2026, 11, 3, 8, 30).toISOString() }, now), true, 'listed yesterday: goes');
});

test('an offer that was never booked goes two days after its pickup day; a booked load never (12/14)', async () => {
  const { isPastPickupLoad } = await import('./pastPickupCleanup.js');
  const now = new Date(2026, 11, 14, 18).getTime();
  const offer = pickupTime => ({ id: '1', status: 'OFFER', truck: '583737', driver: 'MIKE', pickupTime });
  assert.equal(isPastPickupLoad(offer('12/01/2026 0800'), now), true);
  assert.equal(isPastPickupLoad(offer('12/11/2026 0800'), now), true, 'three days ago');
  assert.equal(isPastPickupLoad(offer('12/12/2026 0800'), now), false, 'two days ago: still kept');
  assert.equal(isPastPickupLoad(offer('12/13/2026 0800'), now), false);
  assert.equal(isPastPickupLoad(offer('12/14/2026 0800'), now), false);
  assert.equal(isPastPickupLoad({ ...offer('12/01/2026 0800'), status: 'BOOKED' }, now), false);
  assert.equal(isPastPickupLoad({ id: '2', status: 'OPEN', truck: '583737', pickupTime: '12/01/2026 0800' }, now), false, 'an open load with a truck stays, as before');
});

test('old loads leave the TMS: list loads 48 h after their list last showed them, covered 48 h, booked with paperwork 30 days (Daniel 12/16)', async () => {
  const { isOldLoad, shouldDeleteLoad } = await import('./pastPickupCleanup.js');
  const now = Date.parse('2026-12-16T21:00:00Z');
  const hoursAgo = h => new Date(now - h * 3600 * 1000).toISOString();
  const future = '12/30/2026 0800';
  assert.equal(isOldLoad({ status: 'OPEN', listedAt: hoursAgo(49), pickupTime: future }, now), true);
  assert.equal(isOldLoad({ status: 'OPEN', listedAt: hoursAgo(47), pickupTime: future }, now), false, 'still on a recent list');
  assert.equal(isOldLoad({ status: 'OPEN', listedAt: hoursAgo(49), needsCapacity: 'true', pickupTime: future }, now), false, 'Needs capacity stays');
  assert.equal(isOldLoad({ status: 'OPEN', listedAt: hoursAgo(49), manualEntry: true, pickupTime: future }, now), false, 'typed by hand stays');
  assert.equal(isOldLoad({ status: 'OPEN', fromDat: true, listedAt: hoursAgo(49), pickupTime: future }, now), false, 'DAT loads go when DAT drops them');
  assert.equal(isOldLoad({ status: 'ENT', coveredAt: hoursAgo(50), fromDat: true, pickupTime: future }, now), true, 'covered 2 days ago');
  assert.equal(isOldLoad({ status: 'BOOKED', truck: '1', paperworkDone: true, paperworkReceivedAt: hoursAgo(31 * 24) }, now), true);
  assert.equal(isOldLoad({ status: 'BOOKED', truck: '1', paperworkDone: true, paperworkReceivedAt: hoursAgo(29 * 24) }, now), false);
  assert.equal(isOldLoad({ status: 'BOOKED', truck: '1', bookedAt: hoursAgo(40 * 24) }, now), false, 'paperwork not in: stays');
  assert.equal(shouldDeleteLoad({ status: 'OPEN', pickupTime: '12/01/2026 0800' }, now), true, 'pickup passed, as before');
});
