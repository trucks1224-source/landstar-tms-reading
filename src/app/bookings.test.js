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

test('total booked is what the customer pays; line haul is that minus fuel (12/14)', async () => {
  const { summarizeBookings, bookingAmounts } = await import('./bookings.js');
  const rates = { east: '0.7', west: '0.86', midwest: '0.69', newEngland: '0.78' };
  // Booked after 12/05: the rate already includes fuel.
  const now = { customer: 'AMERI 18347- ATZ', loadId: '2555927', at: '2026-12-14T16:54:13.000Z', lineHaul: 3800, miles: 1186, origSt: 'WY' };
  const week = summarizeBookings([now], rates).weeks[0];
  assert.equal(week.total, 3800);
  assert.equal(week.lineHaul, Math.round((3800 - 1186 * 0.86) * 100) / 100);
  assert.equal(week.potential, week.lineHaul * 0.05, 'pay is a share of the line haul');
  // Before 12/05 the log held the line haul; fuel went on top.
  const before = bookingAmounts({ at: '2026-11-20T10:00:00Z', lineHaul: 2000, miles: 1000 }, 0.88);
  assert.deepEqual(before, { total: 2880, lineHaul: 2000, fuel: 880 });
  // A booking Landstar already paid keeps its paid amount as the line haul.
  assert.equal(bookingAmounts({ at: '2026-12-10T10:00:00Z', lineHaul: 1500, paidGross: 1500, miles: 100 }, 0.7).lineHaul, 1500);
  // No fuel rates: both are the customer's pay.
  assert.deepEqual(bookingAmounts(now, null), { total: 3800, lineHaul: 3800, fuel: 0 });
});

test("a booking Landstar has paid uses Landstar's own gross and line haul (12/14)", async () => {
  const { summarizeBookings, addBookingEntry } = await import('./bookings.js');
  const log = addBookingEntry([], 'R X O 2429200 - VAN', { id: '1', rateInput: '1600', miles: '300', origSt: 'TX', bookedAt: '2026-12-08T10:00:00Z', landstarFreightBill: '1013422' });
  assert.equal(log[0].freightBill, '1013422');
  const paid = { 1013422: { gross: 1600, commissionRevenue: 1372.19 } };
  const week = summarizeBookings(log, { midwest: '0.69' }, paid).weeks[0];
  assert.equal(week.total, 1600);
  assert.equal(week.lineHaul, 1372.19);
  // Not paid yet: the fuel estimate.
  assert.equal(summarizeBookings(log, { midwest: '0.69' }, {}).weeks[0].lineHaul, Math.round((1600 - 300 * 0.69) * 100) / 100);
});
