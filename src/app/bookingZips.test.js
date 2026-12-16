import test from 'node:test';
import assert from 'node:assert/strict';
import zipcodes from 'zipcodes';
import { withZipsFromCities, needsBookingRetry, MISSING_POSTING_NOTE } from './bookingZips.js';

test('a booked CH load gets its ZIPs from its cities; typed ZIPs stay', () => {
  const load = { origCity: 'PERHAM', origSt: 'MN', origZip: '', destCity: 'VAN BUREN TOWNSHIP', destSt: 'MI', destZip: '' };
  assert.deepEqual(withZipsFromCities(load, zipcodes), { ...load, origZip: '56573', destZip: '48111' });
  assert.equal(withZipsFromCities({ ...load, origZip: '56500', destZip: '48100' }, zipcodes).origZip, '56500');
});

test('only a recent booking that failed for missing ZIPs is sent again', () => {
  const now = Date.parse('2026-12-16T14:00:00Z');
  const load = { status: 'BOOKED', bookedAt: '2026-12-16T13:32:14.340Z', notes: `${MISSING_POSTING_NOTE}, and ZIPs ... Assign it by hand.` };
  assert.equal(needsBookingRetry(load, now), true);
  assert.equal(needsBookingRetry({ ...load, notes: '' }, now), false);
  assert.equal(needsBookingRetry({ ...load, status: 'OPEN' }, now), false);
  assert.equal(needsBookingRetry({ ...load, bookedAt: '2026-12-10T13:00:00Z' }, now), false);
});
