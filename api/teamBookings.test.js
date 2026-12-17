import test from 'node:test';
import assert from 'node:assert/strict';
import { bookedTeamLoads, processTeamBookingsRequest } from './_lib/teamBookings.js';
import { getBookingCustomerGroup, addBookingEntry, summarizeBookings } from '../src/app/bookings.js';

const now = Date.parse('2026-12-07T20:00:00Z');
const row = (customer, id, status, bookedAt, rate = '2500') => ({
  customer, load_id: id,
  data: JSON.stringify({ id, status, bookedAt, rateInput: rate, miles: '500', origCity: 'TOLEDO', origSt: 'OH', destCity: 'AKRON', destSt: 'OH', eCode: 'V' })
});

test("Olga's (ANP) booked loads join Daniel's own report, under the same customers (Daniel 2026-12-07)", () => {
  const loads = bookedTeamLoads([
    row('R X O 2429200 - ATZ', '24900001', 'BOOKED', '2026-12-07T15:00:00Z'),
    row('R X O 2429200 - ATZ', '24900002', 'OPEN', ''),
    row('R X O 2429200 - VAN', '24900003', 'BOOKED', '2026-12-07T15:00:00Z'),
    row('Para 1522166 - ATZ H', '2290001', 'BOOKED', '2026-06-01T15:00:00Z')
  ], 'ANP', ['R X O 2429200 - VAN'], now);
  assert.deepEqual(loads.map(load => load.customer), ['R X O 2429200 - ATZ'], 'booked, recent, not a shared customer');
  assert.equal(getBookingCustomerGroup(loads[0].customer), 'R X O 2429200');
  const log = loads.reduce((entries, load) => addBookingEntry(entries, load.customer, load), []);
  const week = summarizeBookings(log).weeks[0];
  assert.deepEqual(week.customers.map(line => [line.customer, line.loads, line.lineHaul]), [['R X O 2429200', 1, 2500]]);
});

test('only the signed-in owner gets teammates\' bookings', async () => {
  const client = { auth: { getUser: async token => ({ data: { user: { id: token } } }) } };
  const call = token => processTeamBookingsRequest({ authorization: `Bearer ${token}` }, { getClient: () => client, isOwner: id => id === 'owner' });
  assert.equal((await call('olga')).status, 403);
  assert.equal((await processTeamBookingsRequest({}, { getClient: () => client, isOwner: () => true })).status, 401);
});

test("Ivan's (SNB) own bookings go to his tab under the customer's SNB name (12/10: his CH booking was in no report)", async () => {
  const { bookedTeamLoads, snbReportName, REPORT_TEAM_CODES } = await import('./_lib/teamBookings.js');
  assert.ok(REPORT_TEAM_CODES.includes('SNB'));
  assert.equal(snbReportName('CH 593772- Atz H'), 'CH 593772 - SNB');
  assert.equal(snbReportName('R X O 2429200 - VAN'), 'R X O 2429200 - SNB');
  const now = Date.parse('2026-12-10T12:00:00Z');
  const loads = bookedTeamLoads([{ customer: 'CH 593772- Atz H', load_id: '577865358', data: { id: '577865358', status: 'BOOKED', rateInput: '1510', bookedAt: '2026-12-08T15:00:00Z' } },
    { customer: 'R X O 2429200 - SNB', load_id: '1', data: { id: '1', status: 'BOOKED', bookedAt: '2026-12-08T15:00:00Z' } }], 'SNB', ['R X O 2429200 - SNB'], now);
  assert.equal(loads.length, 1, 'shared SNB loads are already in the log');
  assert.equal(loads[0].customer, 'CH 593772 - SNB');
});
