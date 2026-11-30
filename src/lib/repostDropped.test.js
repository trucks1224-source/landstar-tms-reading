import test from 'node:test';
import assert from 'node:assert/strict';
import { repostCandidates, applyRepostResults } from './repostDropped.js';

const now = new Date(2026, 10, 28, 16, 0).getTime();
const off = (id, extra = {}) => ({ id, status: 'OPEN', landstarLoadId: `19${id}`, landstarOffBoardAt: '2026-11-28T20:00:00Z', landstarExportedAt: '2026-11-28T15:00:00Z', pickupTime: '12/01/2026 0800 - 1000', ...extra });

test('only open loads that fell off, with a Landstar #, future pickup, allowed account, not asked lately', () => {
  const map = {
    'Para 1522166 - HAZ': [off('1'), off('2', { status: 'BOOKED' }), off('3', { pickupTime: '11/20/2026 0800' }), off('4', { repostCheckedAt: new Date(now - 30 * 60000).toISOString() }), { id: '5', status: 'OPEN' }],
    'R X O 2429200 - VAN': [off('6')]
  };
  const found = repostCandidates(map, { now, mayRepost: customer => !/R X O/.test(customer) });
  assert.deepEqual(found.map(item => item.id), ['1'], 'booked, past pickup, recently asked, never posted and RXO (stopped) are left out');
});

test('canceled or expired: exported again; booked on Landstar: flagged, never reposted; unclear: left alone', () => {
  const map = { 'Para 1522166 - HAZ': [off('1'), off('2'), off('3')] };
  const results = { 191: { verdict: 'repost', status: 'Cancelled', at: now }, 192: { verdict: 'booked', status: 'Promoted', freightBill: '5805226', at: now }, 193: { verdict: 'unknown', status: '', at: now } };
  const { orders, toExport, booked } = applyRepostResults(map, results, now);
  assert.deepEqual(toExport, { 'Para 1522166 - HAZ': ['1'] });
  assert.equal(orders['Para 1522166 - HAZ'][0].landstarExportedAt, undefined, 'posted marks cleared so it exports again');
  assert.deepEqual(booked.map(item => item.id), ['2']);
  assert.equal(orders['Para 1522166 - HAZ'][1].landstarBookedElsewhere.status, 'Promoted');
  assert.equal(orders['Para 1522166 - HAZ'][1].status, 'BOOKED', 'booked on Landstar: booked in the TMS too');
  assert.equal(orders['Para 1522166 - HAZ'][1].landstarFreightBill, '5805226');
  assert.match(orders['Para 1522166 - HAZ'][1].notes, /FB 5805226\)\. Add the truck and driver\./);
  assert.ok(orders['Para 1522166 - HAZ'][2].repostCheckedAt, 'unclear: only stamped as asked');
  assert.deepEqual(applyRepostResults(orders, results, now).toExport, {}, 'the same answer is not used twice');
});

test('an answer about a shared Landstar # never touches an account that may not repost (SNB)', () => {
  const now = Date.parse('2026-11-30T16:00:00Z');
  const load = id => ({ id, status: 'OPEN', landstarLoadId: '191000001', landstarOffBoardAt: '2026-11-30T15:00:00Z', landstarExportedAt: '2026-11-30T12:00:00Z' });
  const map = { 'R X O 2429200 - REEFER': [load('A')], 'R X O 2429200 - SNB': [load('B')] };
  const results = { 191000001: { verdict: 'repost', at: now - 1000 } };
  const mayRepost = customer => !/SNB$/.test(customer);
  const { orders, toExport } = applyRepostResults(map, results, now, { mayRepost });
  assert.deepEqual(toExport, { 'R X O 2429200 - REEFER': ['A'] });
  assert.equal(orders['R X O 2429200 - SNB'], map['R X O 2429200 - SNB'], 'SNB left exactly as it was');
  const bookedAnswer = applyRepostResults(map, { 191000001: { verdict: 'booked', at: now - 1000 } }, now, { mayRepost });
  assert.equal(bookedAnswer.orders['R X O 2429200 - SNB'][0].status, 'OPEN', 'not marked booked');
});
