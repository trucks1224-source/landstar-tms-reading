import test from 'node:test';
import assert from 'node:assert/strict';

test('renaming a booked load does not log a new booking per letter (12/11: 43 Nolan bookings)', async () => {
  const { addBookingEntry, summarizeBookings } = await import('./bookings.js');
  let log = [];
  const load = { id: 'DAT-1N5F4AR', bookedAt: '2026-12-11T17:24:51.927Z', rateInput: '5800', status: 'BOOKED', origCity: 'CITY OF INDUS', origSt: 'CA', destCity: 'HOUSTON', destSt: 'TX' };
  log = addBookingEntry(log, 'Nolan 965974 - FLAT', load);
  for (const id of ['DAT-1N5F4A', 'DAT-1N5F', 'D', 'D8', '9901774']) log = addBookingEntry(log, 'Nolan 965974 - FLAT', { ...load, id });
  assert.equal(log.length, 1);
  assert.equal(log[0].loadId, '9901774');
  assert.equal(summarizeBookings(log).weeks[0].loads, 1);
});
