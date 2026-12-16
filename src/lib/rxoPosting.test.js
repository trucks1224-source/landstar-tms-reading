import test from 'node:test';
import assert from 'node:assert/strict';
import { clearPostedMarks, countOpenLoads } from './rxoPosting.js';

test('after a mass unpost the RXO loads lose their posted marks; booked loads and other customers keep theirs', () => {
  const map = {
    'R X O 2429200 - REEFER': [
      { id: '1', status: 'OPEN', landstarExportedAt: 'x', landstarPosting: { a: 1 }, landstarConfirmedAt: 'y' },
      { id: '2', status: 'BOOKED', landstarExportedAt: 'x' },
      { id: '3', status: 'OPEN' }
    ],
    'CH 593772- ATZ H': [{ id: '9', status: 'OPEN', landstarExportedAt: 'x' }]
  };
  const { orders, cleared } = clearPostedMarks(map, name => /R X O/.test(name));
  assert.equal(cleared, 1);
  assert.deepEqual(orders['R X O 2429200 - REEFER'][0], { id: '1', status: 'OPEN' });
  assert.equal(orders['R X O 2429200 - REEFER'][1].landstarExportedAt, 'x', 'booked keeps it');
  assert.equal(orders['CH 593772- ATZ H'], map['CH 593772- ATZ H'], 'other customers untouched');
  assert.equal(clearPostedMarks(orders, name => /R X O/.test(name)).orders, orders, 'nothing left to clear: same map');
});

test('open loads per account for the resume question', () => {
  assert.deepEqual(countOpenLoads({ A: [{ status: 'OPEN' }, { status: 'ENT' }], B: [] }, ['A', 'B']), [{ account: 'A', open: 1 }, { account: 'B', open: 0 }]);
});

test('Leaving office: every account but Para and SNB comes off; Back posts the same loads again (2026-12-08)', async () => {
  const { officeAwayAccounts, officePostedLoads, markAwayRepost, backInOfficeIds, clearAwayRepost } = await import('./rxoPosting.js');
  const brokers = ['Para 1522166 - HAZ', 'Para 1522166 - ATZ', 'R X O 2429200 - REEFER', 'R X O 2429200 - SNB', 'Square 2570577- ATZ', 'AMERI 18347- ATZ'];
  const accounts = officeAwayAccounts(brokers);
  assert.deepEqual(accounts, ['R X O 2429200 - REEFER', 'Square 2570577- ATZ', 'AMERI 18347- ATZ']);
  const posting = { originZip: '30301' };
  const map = {
    'Para 1522166 - HAZ': [{ id: 'P1', status: 'OPEN', landstarExportedAt: 'x', landstarPosting: posting }],
    'R X O 2429200 - REEFER': [
      { id: 'R1', status: 'OPEN', landstarExportedAt: 'x', landstarPosting: posting },
      { id: 'R2', status: 'OPEN' },
      { id: 'R3', status: 'BOOKED', landstarExportedAt: 'x', landstarPosting: posting }
    ],
    'R X O 2429200 - SNB': [{ id: 'S1', status: 'OPEN', landstarExportedAt: 'x', landstarPosting: posting }]
  };
  assert.deepEqual(officePostedLoads(map, accounts).map(item => item.loadId), ['R1']);
  const { orders, marked } = markAwayRepost(map, accounts);
  assert.equal(marked, 1);
  assert.equal(orders['R X O 2429200 - REEFER'][0].awayRepost, true);
  assert.equal(orders['R X O 2429200 - REEFER'][0].landstarPosting, undefined);
  assert.equal(orders['R X O 2429200 - REEFER'][2].landstarPosting, posting, 'booked load untouched');
  assert.equal(orders['Para 1522166 - HAZ'][0].landstarPosting, posting, 'Para stays posted');
  const ids = backInOfficeIds(orders, accounts);
  assert.deepEqual(ids, { 'R X O 2429200 - REEFER': ['R1'] }, 'only what was up; not R2, never booked');
  const back = clearAwayRepost(orders, ids);
  assert.equal(back['R X O 2429200 - REEFER'][0].awayRepost, undefined);
  // Posted marks left from a removal done another way also count.
  assert.deepEqual(backInOfficeIds(map, accounts), { 'R X O 2429200 - REEFER': ['R1'] });
});

test("Leaving office keeps AHP's list up (Daniel 12/16: AHP gets his list even when Daniel is not working)", async () => {
  const { officeAwayAccounts } = await import('./rxoPosting.js');
  assert.deepEqual(officeAwayAccounts(['R X O 2429200 - VAN', 'R X O 2429200 - AHP', 'R X O 2429200 - SNB', 'Para 1522166 - VAN']), ['R X O 2429200 - VAN']);
});
