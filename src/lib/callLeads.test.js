import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePlace, matchLaneToLoads, findOfferedLoad, issueNote } from './callLeads.js';

test('places as drivers say them', () => {
  assert.deepEqual(parsePlace('Laredo, TX'), { city: 'laredo', state: 'TX' });
  assert.deepEqual(parsePlace('Texas'), { city: '', state: 'TX' });
  assert.deepEqual(parsePlace('laredo texas'), { city: 'laredo', state: 'TX' });
  assert.deepEqual(parsePlace('New Jersey'), { city: '', state: 'NJ' });
  assert.deepEqual(parsePlace('anywhere'), { city: '', state: '' });
});

const map = {
  'R X O 2429200 - VAN': [
    { id: '1', status: 'OPEN', origCity: 'LAREDO', origSt: 'TX', destCity: 'NEWARK', destSt: 'NJ' },
    { id: '2', status: 'OPEN', origCity: 'DALLAS', origSt: 'TX', destCity: 'EDISON', destSt: 'NJ' },
    { id: '3', status: 'BOOKED', origCity: 'LAREDO', origSt: 'TX', destCity: 'NEWARK', destSt: 'NJ' },
    { id: '4', status: 'OPEN', origCity: 'LAREDO', origSt: 'TX', destCity: 'MIAMI', destSt: 'FL' }
  ],
  'Para 1522166 - HAZ': [{ id: '24808328-ALTA', status: 'OPEN', origCity: 'X', origSt: 'GA' }]
};

test('a lane matches open loads, best fit first', () => {
  const found = matchLaneToLoads({ origin: 'Laredo, TX', destination: 'New Jersey' }, map);
  assert.deepEqual(found.map(item => item.load.id), ['1', '2'], 'Laredo first; booked and Florida loads left out');
  assert.equal(matchLaneToLoads({ origin: 'Texas', destination: 'anywhere' }, map).length, 3);
  assert.deepEqual(matchLaneToLoads({ origin: '', destination: 'NJ' }, map), [], 'no pickup area: no guess');
});

test('the load a caller offered on is found by its number', () => {
  assert.equal(findOfferedLoad('24808328', map).customer, 'Para 1522166 - HAZ');
  assert.equal(findOfferedLoad('999', map), null);
});

test("drivers' Landstar load numbers find the load; live loads come first in lane matches", () => {
  const map = { 'R X O 2429200 - VAN': [
    { id: '24808328', landstarLoadId: '191163714', status: 'OPEN', origCity: 'LAREDO', origSt: 'TX', destSt: 'NJ' },
    { id: '24800000', status: 'OPEN', origCity: 'LAREDO', origSt: 'TX', destSt: 'NJ' }
  ] };
  assert.equal(findOfferedLoad('191163714', map).load.id, '24808328');
  assert.equal(matchLaneToLoads({ origin: 'Texas', destination: 'NJ' }, map)[0].load.id, '24808328');
});

test('the note added to a load when its driver calls about a problem', () => {
  const note = issueNote({ created_at: '2026-11-28T21:40:00Z', urgent: true, issue: { kind: 'breakdown', details: 'Blown tire.', location: 'I-30 near Texarkana', canMove: 'no' } });
  assert.match(note, /^📞 .* driver called \(breakdown, URGENT\): Blown tire\. \(at I-30 near Texarkana; truck moves: no\)$/);
});
