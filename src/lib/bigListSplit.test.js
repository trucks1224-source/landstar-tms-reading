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

test('only vans from the big list go to SNB and AHP; reefers, flatbeds and hazmat stay with Daniel (12/14)', async () => {
  const { bigListShare, isAgentVanLoad } = await import('./bigListSplit.js');
  const load = (eCode, miles, extra = {}) => ({ origSt: 'TN', destSt: 'GA', eCode, miles: String(miles), ...extra });
  assert.equal(bigListShare(load('V,R', 600), { ahp: true }), 'snb');
  assert.equal(bigListShare(load('V', 300), { ahp: true }), 'ahp');
  assert.equal(bigListShare(load('', 300), { ahp: true }), 'ahp', 'blank equipment is a van');
  assert.equal(bigListShare(load('R', 600), { ahp: true }), 'mine', 'reefer');
  assert.equal(bigListShare(load('R', 300), { ahp: true }), 'mine');
  for (const flat of ['F', 'FLCS', 'SD', 'D-ST', 'DROP DECK, LANDOLL']) assert.equal(bigListShare(load(flat, 600), { ahp: true }), 'mine', flat);
  assert.equal(bigListShare(load('V,R', 600, { hazmat: 'true' }), { ahp: true }), 'mine', 'hazmat');
  assert.equal(bigListShare(load('VZ', 300), { ahp: true }), 'mine', 'hazmat van code');
  assert.equal(bigListShare(load('V', 600, { planningComment: 'HAZMAT class 3' }), { ahp: true }), 'mine');
  assert.equal(isAgentVanLoad(load('R,V', 1)), true, 'a combination with a van in it');
  assert.equal(isAgentVanLoad(load('53VN', 1)), true);
});

test('an order already on one of Daniel\'s own RXO lists (panels...) stays his (12/14 "I keep the panels loads")', async () => {
  const { splitBigList, danielsRxoOrderIds } = await import('./bigListSplit.js');
  const keepIds = danielsRxoOrderIds({
    'R X O 2429200 - Panels': [{ id: '24916476' }],
    'R X O 2429200 - REEFER': [{ id: '24900001-ALTA' }],
    'R X O 2429200 - VAN': [{ id: '24999999' }],
    'R X O 2429200 - SNB': [{ id: '24888888' }],
    'COOLM 2698845 - VAN': [{ id: '24777777' }]
  }, ['R X O 2429200 - SNB', 'R X O 2429200 - AHP']);
  assert.deepEqual([...keepIds].sort(), ['24900001', '24916476']);
  const van = (id, miles) => ({ id, origSt: 'TN', destSt: 'GA', eCode: 'V', miles: String(miles) });
  const split = splitBigList([van('24916476', 600), van('24900001', 300), van('24999999', 600), van('24888888', 300)], { ahp: true, keepIds });
  assert.deepEqual(split.mine.map(load => load.id), ['24916476', '24900001']);
  assert.deepEqual(split.snb.map(load => load.id), ['24999999']);
  assert.deepEqual(split.ahp.map(load => load.id), ['24888888']);
});
