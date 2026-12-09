import assert from 'node:assert/strict';
import test from 'node:test';
import { isDanielsBigListLoad, splitBigList, addToSnbList, isPriorityBigListLane } from './bigListSplit.js';

test('3-way split (12/09): Texas in or out and over 900 = Daniel, 450-900 = SNB, 0-450 = AHP (Daniel until AHP starts)', async () => {
  const { bigListShare } = await import('./bigListSplit.js');
  assert.equal(isDanielsBigListLoad({ origSt: 'TX', destSt: 'OK', miles: '120' }), true, 'out of Texas at any distance');
  assert.equal(bigListShare({ origSt: 'GA', destSt: 'tx', miles: '700' }), 'mine', 'into Texas too');
  assert.equal(bigListShare({ origSt: 'NV', destSt: 'CA', miles: '901' }), 'mine', 'over 900');
  assert.equal(bigListShare({ origSt: 'NV', destSt: 'CA', miles: '900' }), 'snb', '900 exactly is SNB');
  assert.equal(bigListShare({ origSt: 'NV', destSt: 'CA', miles: '1,240 miles' }), 'mine');
  assert.equal(bigListShare({ origSt: 'GA', destSt: 'NC', miles: '451' }), 'snb');
  assert.equal(bigListShare({ origSt: 'GA', destSt: 'NC', miles: '450' }), 'mine', '0-450 stays with Daniel until AHP starts');
  assert.equal(bigListShare({ origSt: 'GA', destSt: 'NC', miles: '450' }, { ahp: true }), 'ahp');
  assert.equal(bigListShare({ origSt: 'CA', destSt: 'NV', miles: '' }), 'mine', 'unknown miles stay with Daniel');
  assert.equal(bigListShare({ origSt: 'CA', destSt: 'NV', miles: '' }, { estimate: () => 700 }), 'snb', 'a ZIP estimate well inside the band');
  assert.equal(bigListShare({ origSt: 'CA', destSt: 'NV', miles: '' }, { estimate: () => 430 }), 'mine', 'too close to the 450 line');
  const { mine, snb, ahp } = splitBigList([{ id: 1, origSt: 'TX', miles: 80 }, { id: 2, origSt: 'GA', miles: 300 }, { id: 3, origSt: 'GA', miles: 600 }, { id: 4, origSt: 'GA', miles: 950 }], { ahp: true });
  assert.deepEqual(mine.map(load => load.id), [1, 4]);
  assert.deepEqual(snb.map(load => load.id), [3]);
  assert.deepEqual(ahp.map(load => load.id), [2]);
});

test('loads already in SNB are not added twice', () => {
  const { list, added } = addToSnbList([{ id: '24842607', note: 'old' }], [{ id: '24842607' }, { id: '24842608' }]);
  assert.equal(added, 1);
  assert.deepEqual(list.map(load => load.id), ['24842608', '24842607']);
  assert.equal(list[1].note, 'old');
});

test('priority lanes: into Texas, into Florida, out of Texas', () => {
  assert.equal(isPriorityBigListLane({ origSt: 'GA', destSt: 'TX' }), true);
  assert.equal(isPriorityBigListLane({ origSt: 'GA', destSt: 'fl' }), true);
  assert.equal(isPriorityBigListLane({ origSt: 'TX', destSt: 'OK' }), true);
  assert.equal(isPriorityBigListLane({ origSt: 'FL', destSt: 'GA' }), false, 'out of Florida is not a priority');
});
