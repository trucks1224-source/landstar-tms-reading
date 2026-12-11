import test from 'node:test';
import assert from 'node:assert/strict';
import { otherLoadsForTruck, landstarAssignmentWarning } from './truckGuard.js';

test('one truck, one freight bill: a truck already booked nearby is found; Remove capacity warns about Landstar (12/11)', () => {
  const map = {
    'R X O 2429200 - Flat': [{ id: '24972030', status: 'BOOKED', truck: '581311', origCity: 'CANTON', destCity: 'YORK', pickupTime: '12/14/2026 1100 - 1200' }],
    'R X O 2429200 - REEFER': [
      { id: '32317719', status: 'OPEN', truck: '581311', origCity: 'LOUISVILLE', destCity: 'ATLANTA', pickupTime: '12/14/2026 0800 - 1600' },
      { id: 'later', status: 'BOOKED', truck: '581311', pickupTime: '12/30/2026 0800' }
    ]
  };
  const found = otherLoadsForTruck(map, 'R X O 2429200 - REEFER', map['R X O 2429200 - REEFER'][0]);
  assert.deepEqual(found.map(item => item.load.id), ['24972030'], 'the same truck on another load that week; a load weeks later does not count');
  assert.deepEqual(otherLoadsForTruck(map, 'R X O 2429200 - REEFER', { id: 'x', truck: '999' }), []);
  assert.match(landstarAssignmentWarning({ landstarAssignment: { ok: true, truck: '581311', landstarLoadId: '194069338' } }), /ASSIGNED ON LANDSTAR \(load #194069338\)/);
  assert.equal(landstarAssignmentWarning({ landstarAssignment: { ok: false } }), '');
});
