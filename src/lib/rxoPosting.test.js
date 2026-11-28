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
