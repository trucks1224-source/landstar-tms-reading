import test from 'node:test';
import assert from 'node:assert/strict';
import { applyBoardSnapshot } from './boardPostings.js';

const keyOf = load => load.landstarPosting.key;
const now = Date.parse('2026-11-28T20:00:00Z');
const at = now - 60000;

test('loads on the board get their Landstar #; loads gone from the board are not posted any more', () => {
  const map = {
    A: [
      { id: '1', status: 'OPEN', landstarPosting: { key: 'k1' }, landstarExportedAt: '2026-11-28T15:00:00Z', landstarConfirmedAt: '2026-11-28T15:05:00Z' },
      { id: '2', status: 'OPEN', landstarPosting: { key: 'k2' }, landstarExportedAt: '2026-11-28T15:00:00Z', landstarConfirmedAt: '2026-11-28T15:05:00Z' },
      { id: '3', status: 'OPEN', landstarPosting: { key: 'k3' }, landstarExportedAt: new Date(now - 60000).toISOString() },
      { id: '4', status: 'OPEN' }
    ]
  };
  const snapshot = { at, postings: { k1: { loadId: '191163714' } } };
  const { orders, onBoard, changed } = applyBoardSnapshot(map, snapshot, keyOf, now);
  assert.equal(onBoard, 1);
  assert.equal(changed, 2);
  assert.equal(orders.A[0].landstarLoadId, '191163714');
  assert.ok(orders.A[1].landstarOffBoardAt, 'confirmed before, gone now: off the board');
  assert.equal(orders.A[2], map.A[2], 'just exported: the board may not show it yet');
  assert.equal(orders.A[3], map.A[3], 'never exported: untouched');
  assert.equal(applyBoardSnapshot(orders, snapshot, keyOf, now).changed, 0, 'second time: nothing changes');
});

test('a load back on the board loses its off-board mark; a stale snapshot is ignored', () => {
  const map = { A: [{ id: '1', landstarPosting: { key: 'k1' }, landstarExportedAt: '2026-11-28T15:00:00Z', landstarOffBoardAt: '2026-11-28T16:00:00Z' }] };
  const back = applyBoardSnapshot(map, { at, postings: { k1: { loadId: '9' } } }, keyOf, now);
  assert.equal(back.orders.A[0].landstarOffBoardAt, undefined);
  assert.equal(back.orders.A[0].landstarLoadId, '9');
  assert.equal(applyBoardSnapshot(map, { at: now - 20 * 60000, postings: {} }, keyOf, now).orders, map, 'older than 15 minutes: not trusted');
});

test('the TMS takes the rate the load is posted at on Landstar', () => {
  const now = Date.parse('2026-11-30T18:30:00Z');
  const keyOf = load => `${load.landstarPosting.originZip}|${load.landstarPosting.destZip}`;
  const load = { id: '24721788', status: 'OPEN', rateInput: '1762', rateSource: 'dat-api', landstarPosting: { originZip: '57301', destZip: '60134' }, landstarExportedAt: '2026-11-30T12:21:25Z' };
  const map = { 'R X O 2429200 - ATZ': [load], 'R X O 2429200 - SNB': [{ ...load, id: 'snb' }] };
  const snapshot = { at: now - 60000, postings: { '57301|60134': { loadId: '191000001', revenue: 1900 } } };
  const { orders } = applyBoardSnapshot(map, snapshot, keyOf, now, { skip: customer => /SNB$/.test(customer) });
  const updated = orders['R X O 2429200 - ATZ'][0];
  assert.equal(updated.rateInput, '1900');
  assert.equal(updated.rateSource, 'user-entered', 'a re-export posts exactly this rate');
  assert.deepEqual([updated.rateRaise.from, updated.rateRaise.to], [1762, 1900], 'the raise note shows what it replaced');
  assert.equal(updated.landstarLoadId, '191000001');
  assert.equal(orders['R X O 2429200 - SNB'], map['R X O 2429200 - SNB'], 'a skipped account is left alone');
  assert.equal(applyBoardSnapshot(orders, snapshot, keyOf, now).changed, 1, 'only the SNB copy (not skipped now) changes the second time');
  const same = applyBoardSnapshot({ a: [{ ...updated }] }, snapshot, keyOf, now);
  assert.equal(same.changed, 0, 'nothing changes when the rates already match');
});

test('a posted load that lost its posting link is linked again by lane and pickup day; covered ones go to removal', () => {
  const realKey = load => (load.landstarPosting ? `${load.landstarPosting.originZip}|${load.landstarPosting.destZip}|${load.landstarPosting.pickupThru}|${load.landstarPosting.weight}` : '');
  const map = {
    Panels: [
      { id: 'open', status: 'OPEN', origZip: '35673', destZip: '93608', pickupTime: '12/01/2026 0000', weight: '44000', rateInput: '5525' },
      { id: 'covered', status: 'ENT', origZip: '35673', destZip: '93608', pickupTime: '12/04/2026 0000', weight: '44000', coveredAt: '2026-11-28T19:00:00Z' },
      { id: 'other-day', status: 'ENT', origZip: '35673', destZip: '93608', pickupTime: '12/09/2026 0000' },
      { id: 'booked', status: 'BOOKED', origZip: '43443', destZip: '71671', pickupTime: '12/05/2026 0100' }
    ]
  };
  const snapshot = { at, postings: {
    '35673|93608|12/01/26 01:00|44000': { loadId: '191451459', revenue: 5525, postedAt: at - 3600000 },
    '35673|93608|12/04/26 01:00|44000': { loadId: '191451472', revenue: 5525, postedAt: at - 3600000 },
    '43443|71671|12/05/26 01:00|44000': { loadId: '191451473', revenue: 3425, postedAt: at - 3600000 }
  } };
  const { orders, strays } = applyBoardSnapshot(map, snapshot, realKey, now);
  assert.equal(orders.Panels[0].landstarLoadId, '191451459', 'the open load shows posted again');
  assert.equal(orders.Panels[0].landstarPosting.originZip, '35673');
  assert.equal(orders.Panels[1].landstarLoadId, '191451472');
  assert.equal(orders.Panels[1].rateInput, undefined, 'a covered load is not re-priced');
  assert.equal(orders.Panels[2], map.Panels[2], 'no posting for that day: untouched');
  assert.equal(orders.Panels[3], map.Panels[3], 'booked loads are never relinked');
  assert.deepEqual(strays.map(item => item.loadId), ['covered'], 'only the covered load comes off');
  // Already sent to removal 10 minutes ago: not sent again.
  const sent = { Panels: [{ ...orders.Panels[1], landstarRemoval: { state: 'queued', at: new Date(now - 600000).toISOString() } }] };
  assert.equal(applyBoardSnapshot(sent, snapshot, realKey, now).strays.length, 0);
  // Marked gone before this board read but still live: sent again.
  const gone = { Panels: [{ ...orders.Panels[1], landstarRemoval: { state: 'gone', at: new Date(at - 3600000).toISOString() } }] };
  assert.equal(applyBoardSnapshot(gone, snapshot, realKey, now).strays.length, 1);
  assert.equal(strays[0].landstarLoadId, '191451472', 'the Landstar # goes with it (the bot trusts its own export)');
  // The bot answered "not removed" an hour ago: wait 2 hours, not every board read (507 re-sends, 2026-12-05).
  const failed = { Panels: [{ ...orders.Panels[1], landstarRemoval: { state: 'failed', at: new Date(at - 3600000).toISOString() } }] };
  assert.equal(applyBoardSnapshot(failed, snapshot, realKey, now).strays.length, 0);
  const failedEarlier = { Panels: [{ ...orders.Panels[1], landstarRemoval: { state: 'failed', at: new Date(at - 3 * 3600000).toISOString() } }] };
  assert.equal(applyBoardSnapshot(failedEarlier, snapshot, realKey, now).strays.length, 1, 'tried again after 2 hours');
});

test('an open load gets the posting first when an open and a covered load share a lane and day', () => {
  const realKey = load => (load.landstarPosting ? `${load.landstarPosting.originZip}|${load.landstarPosting.destZip}|${load.landstarPosting.pickupThru}|${load.landstarPosting.weight}` : '');
  const map = { A: [
    { id: 'old', status: 'ENT', origZip: '1', destZip: '2', pickupTime: '12/01/2026 0800' },
    { id: 'new', status: 'OPEN', origZip: '00001', destZip: '00002', pickupTime: '12/01/2026 0800' }
  ] };
  const snapshot = { at, postings: { '00001|00002|12/01/26 08:00|40000': { loadId: '9', revenue: 1000 } } };
  const { orders, strays } = applyBoardSnapshot(map, snapshot, realKey, now);
  assert.equal(orders.A[1].landstarLoadId, '9');
  assert.equal(orders.A[0], map.A[0]);
  assert.equal(strays.length, 0);
});

test('AMERI loads exported without ZIPs: one live posting is not every same-day load (12/09 Lodi / $4,000 bug)', async () => {
  const { keyHasZips } = await import('./boardPostings.js');
  const blank = '||12/14/26 23:00|41500';
  assert.equal(keyHasZips(blank), false);
  assert.equal(keyHasZips('82710|95240|12/14/26 23:00|41500'), true);
  assert.equal(keyHasZips('00000|95240|12/14/26 23:00|41500'), false);
  const ameri = (id, rate, status = 'OPEN') => ({ id, status, rateInput: String(rate), landstarPosting: { key: blank },
    landstarExportedAt: '2026-11-28T15:00:00Z', landstarConfirmedAt: '2026-11-28T15:05:00Z' });
  const map = { 'AMERI 18347- ATZ': [ameri('1214SAI1', 2800), ameri('1214BEA1', 2500), ameri('1210LOD1', 0), ameri('1214MOU1', 2600, 'ENT')] };
  const snapshot = { at, postings: { [blank]: { loadId: '193136231', revenue: 4000 } } };
  const { orders, onBoard, changed, strays } = applyBoardSnapshot(map, snapshot, keyOf, now);
  assert.equal(onBoard, 0);
  assert.equal(changed, 0);
  assert.equal(orders, map, 'nothing changed: no $4,000, no $2,800 on Lodi, no off-board marks');
  assert.deepEqual(strays, [], 'a covered AMERI load never takes down another AMERI posting');
});

test('contract-rate accounts keep their rate even when the board matches', () => {
  const map = { 'AMERI 18347- ATZ': [{ id: '1', status: 'OPEN', rateInput: '2800', landstarPosting: { key: 'k1' }, landstarExportedAt: '2026-11-28T15:00:00Z' }] };
  const snapshot = { at, postings: { k1: { loadId: '9', revenue: 4000 } } };
  const { orders } = applyBoardSnapshot(map, snapshot, keyOf, now, { fixedRate: customer => /AMERI/.test(customer) });
  assert.equal(orders['AMERI 18347- ATZ'][0].rateInput, '2800');
  assert.equal(orders['AMERI 18347- ATZ'][0].landstarLoadId, '9', 'the Landstar # is still linked');
});

test("a Landstar link saved for another lane is ignored and dropped (12/09 Ranchester carried Ottawa's posting)", async () => {
  const { hasForeignPosting, dropForeignPosting } = await import('./boardPostings.js');
  const ottawaDetails = ['COLONY', 'WY', '', 'OTTAWA', 'KS', '', '12/10/2026 0600 - 2300'];
  const ranchester = { id: '1210LOV1', status: 'OPEN', origCity: 'RANCHESTER', destCity: 'LOVELL', rateInput: '1400',
    landstarPosting: { key: 'k1', refreshDetails: ottawaDetails }, landstarLoadId: '193574784', landstarExportedAt: '2026-11-28T15:00:00Z', landstarConfirmedAt: '2026-11-28T15:05:00Z' };
  const ottawa = { ...ranchester, id: '1210OTT1', origCity: 'COLONY', destCity: 'OTTAWA' };
  assert.equal(hasForeignPosting(ranchester), true);
  assert.equal(hasForeignPosting(ottawa), false);
  assert.equal(hasForeignPosting({ origCity: 'A', landstarPosting: { key: 'k' } }), false, 'old links without details are trusted');
  const cleaned = dropForeignPosting(ranchester);
  assert.equal(cleaned.landstarPosting, undefined);
  assert.equal(cleaned.landstarLoadId, undefined);
  assert.equal(cleaned.rateInput, '1400');
  const snapshot = { at, postings: { k1: { loadId: '193574784', revenue: 2400 } } };
  const { orders } = applyBoardSnapshot({ A: [ranchester] }, snapshot, keyOf, now);
  assert.equal(orders.A[0].rateInput, '1400', 'the board never copies Ottawa\'s $2,400 onto it');
});

test('a board copy leaves another agent\'s postings alone and puts its own code on what it finds live (12/14: Ivan\'s 15 live Coolmore vans were marked off the board by Daniel\'s copy)', async () => {
  const { applyBoardSnapshot, isForeignPosting, snapshotCodes, postingCodeOf } = await import('./boardPostings.js');
  const now = 1797253000000;
  const at = now - 60000;
  const old = new Date(at - 3600000).toISOString();
  const posting = (from, to, code) => ({ originZip: from, destZip: to, pickupThru: '12/15/26 16:00', weight: 40000, ...(code ? { code } : {}) });
  const keyOf = load => [load.landstarPosting.originZip, load.landstarPosting.destZip, load.landstarPosting.pickupThru, load.landstarPosting.weight].join('|');
  const base = { status: 'OPEN', pickupTime: '12/15/2026 0800 - 1600', weight: '40000', landstarExportedAt: old, landstarConfirmedAt: old };
  const orders = {
    'COOLM 2698845 - VAN': [
      { ...base, id: 'ivans', origZip: '72315', destZip: '76010', landstarLoadId: '194277836', landstarPosting: posting('72315', '76010', 'SNB') },
      { ...base, id: 'ivans-old', origZip: '72316', destZip: '76011', landstarLoadId: '194277837', landstarPosting: posting('72316', '76011') },
      { ...base, id: 'mine-gone', origZip: '72317', destZip: '76012', landstarLoadId: '194265028', landstarPosting: posting('72317', '76012', 'ANQ') }
    ],
    'COOLM 2698845 - FLAT': [
      { ...base, id: 'mine-live', origZip: '30301', destZip: '33101', landstarPosting: posting('30301', '33101') }
    ]
  };
  const snapshot = { at, codes: ['ANQ'], postings: { '30301|33101|12/15/26 16:00|40000': { loadId: '194300001', agency: 'ANQ', revenue: 0 } } };
  const ownCodes = snapshotCodes(snapshot, 'anq');
  assert.deepEqual(ownCodes, ['ANQ']);
  // The owner's TMS: loads with no code in the vans list are the teammate's.
  const foreign = (customer, load) => isForeignPosting(load, ownCodes, customer === 'COOLM 2698845 - VAN');
  const { orders: next, onBoard } = applyBoardSnapshot(orders, snapshot, keyOf, now, { foreign });
  const byId = Object.fromEntries(Object.values(next).flat().map(load => [load.id, load]));
  assert.equal(byId.ivans, orders['COOLM 2698845 - VAN'][0], 'posted under SNB: untouched');
  assert.equal(byId['ivans-old'], orders['COOLM 2698845 - VAN'][1], 'no code, in a list the teammate exports: untouched');
  assert.ok(byId['mine-gone'].landstarOffBoardAt, 'my own posting that left my board is still marked off the board');
  assert.equal(byId['mine-live'].landstarLoadId, '194300001');
  assert.equal(postingCodeOf(byId['mine-live']), 'ANQ', 'found live on my board: it takes my code');
  assert.equal(onBoard, 1);
  // Without the rule (as before 12/14) the teammate's live postings were marked off the board.
  const before = applyBoardSnapshot(orders, snapshot, keyOf, now).orders;
  assert.ok(before['COOLM 2698845 - VAN'][0].landstarOffBoardAt);
  // Once every load has its code, a second pass changes nothing (no back and forth between two TMS).
  assert.equal(applyBoardSnapshot(next, snapshot, keyOf, now, { foreign }).orders, next);
  // The teammate's side: Daniel's flatbed now carries ANQ, so Ivan's SNB board leaves it alone.
  const ivansSnapshot = { at, codes: ['SNB'], postings: { '72315|76010|12/15/26 16:00|40000': { loadId: '194277836', agency: 'SNB', revenue: 0 }, '72316|76011|12/15/26 16:00|40000': { loadId: '194277837', agency: 'SNB', revenue: 0 } } };
  const ivansCodes = snapshotCodes(ivansSnapshot, 'SNB');
  const ivans = applyBoardSnapshot(next, ivansSnapshot, keyOf, now, { foreign: (customer, load) => isForeignPosting(load, ivansCodes, customer === 'COOLM 2698845 - FLAT') }).orders;
  assert.equal(ivans['COOLM 2698845 - FLAT'][0], next['COOLM 2698845 - FLAT'][0]);
  assert.equal(postingCodeOf(ivans['COOLM 2698845 - VAN'][1]), 'SNB', 'his own old posting takes his code');
  assert.equal(ivans['COOLM 2698845 - VAN'][2], next['COOLM 2698845 - VAN'][2], "Daniel's ANQ posting is not his to judge");
});

test('whose posting: by its code, else by who exports the account', async () => {
  const { isForeignPosting, snapshotCodes } = await import('./boardPostings.js');
  assert.equal(isForeignPosting({ landstarPosting: { code: 'snb' } }, ['ANQ']), true);
  assert.equal(isForeignPosting({ landstarPosting: { code: 'ANQ' } }, ['ANQ'], true), false, 'its code wins over the account');
  assert.equal(isForeignPosting({ landstarPosting: {} }, ['ANQ'], true), true);
  assert.equal(isForeignPosting({ landstarPosting: {} }, ['ANQ'], false), false);
  assert.equal(isForeignPosting({}, ['ANQ']), false);
  assert.deepEqual(snapshotCodes({ postings: { a: { agency: 'qnx' }, b: { agency: 'ANQ' } } }, ' anq ', ''), ['QNX', 'ANQ']);
  assert.deepEqual(snapshotCodes(null), []);
});
