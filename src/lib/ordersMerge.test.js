import assert from 'node:assert/strict';
import test from 'node:test';
import { stampOrders, mergeOrders } from './ordersMerge.js';

const list = map => JSON.stringify(map);
const load = (text, id = '25021572') => JSON.parse(text)['R X O 2429200 - Flat'].find(item => item.id === id);

const offer = { id: '25021572', status: 'OFFER', driver: 'Greg' };
const booked = { ...offer, status: 'BOOKED', truck: '581822', bookedAt: '2026-12-17T13:01:00Z' };

test('a changed load is stamped when it goes up; an unchanged one keeps its stamps', () => {
  const base = list({ 'R X O 2429200 - Flat': [{ ...offer, syncAt: 100, syncBase: 0 }, { id: '2', status: 'OPEN', syncAt: 50, syncBase: 0 }] });
  const local = list({ 'R X O 2429200 - Flat': [booked, { id: '2', status: 'OPEN' }] });
  const up = JSON.parse(stampOrders(base, local, 200))['R X O 2429200 - Flat'];
  assert.deepEqual(up[0], { ...booked, syncAt: 200, syncBase: 100 });
  assert.deepEqual(up[1], { id: '2', status: 'OPEN', syncAt: 50, syncBase: 0 });
});

test('12/17 RXO 25021572: the session with the old copy takes the booking in instead of saving over it', () => {
  // Session B last saw the OFFER; its own unsaved change: the load came off the Landstar board.
  const base = list({ 'R X O 2429200 - Flat': [{ ...offer, syncAt: 100, syncBase: 0 }] });
  const local = list({ 'R X O 2429200 - Flat': [{ ...offer, landstarOffBoardAt: '2026-12-17T13:05:00Z' }] });
  // Session A's save: booked, made from the OFFER B also has.
  const remote = list({ 'R X O 2429200 - Flat': [{ ...booked, syncAt: 200, syncBase: 100 }] });
  const merged = mergeOrders({ baseText: base, localText: local, remoteText: remote });
  const result = load(merged.text);
  assert.equal(result.status, 'BOOKED');
  assert.equal(result.truck, '581822');
  assert.equal(result.landstarOffBoardAt, '2026-12-17T13:05:00Z');
  assert.equal(merged.kept, 1);
});

test('12/17 RXO 25021572: an older copy saved by the other session never un-books the load', () => {
  // Session A booked it (syncAt 200); B saved its copy made from the OFFER (syncBase 100) with its own change.
  const base = list({ 'R X O 2429200 - Flat': [{ ...booked, syncAt: 200, syncBase: 100 }] });
  const older = list({ 'R X O 2429200 - Flat': [{ ...offer, syncAt: 100, syncBase: 0 }] });
  const remote = list({ 'R X O 2429200 - Flat': [{ ...offer, landstarOffBoardAt: '2026-12-17T13:05:00Z', syncAt: 300, syncBase: 100 }] });
  const merged = mergeOrders({ baseText: base, localText: base, remoteText: remote, historyTexts: [older] });
  const result = load(merged.text);
  assert.equal(result.status, 'BOOKED');
  assert.equal(result.truck, '581822');
  assert.equal(result.bookedAt, '2026-12-17T13:01:00Z');
  assert.equal(result.landstarOffBoardAt, '2026-12-17T13:05:00Z');
  assert.notEqual(merged.text, remote, 'the booking goes up again');
});

test('a real un-book made from the booked load is taken as it is', () => {
  const base = list({ 'R X O 2429200 - Flat': [{ ...booked, syncAt: 200, syncBase: 100 }] });
  const remote = list({ 'R X O 2429200 - Flat': [{ ...offer, syncAt: 300, syncBase: 200 }] });
  const merged = mergeOrders({ baseText: base, localText: base, remoteText: remote });
  assert.equal(merged.text, remote);
  assert.equal(merged.kept, 0);
});

test('deletions: a load deleted by the other session goes, unless it was edited here and not saved yet', () => {
  const base = list({ A: [{ id: '1', note: 'x', syncAt: 10, syncBase: 0 }, { id: '2', note: 'y', syncAt: 10, syncBase: 0 }] });
  const local = list({ A: [{ id: '1', note: 'x' }, { id: '2', note: 'edited here' }, { id: '3', note: 'new here' }] });
  const remote = list({ A: [] });
  const merged = JSON.parse(mergeOrders({ baseText: base, localText: local, remoteText: remote }).text);
  assert.deepEqual(merged.A.map(item => item.id), ['2', '3']);
  assert.equal(merged.A[0].note, 'edited here');
});

test('nothing waiting here: the other session\'s newer list is taken letter for letter', () => {
  const base = list({ A: [{ id: '1', note: 'x', syncAt: 10, syncBase: 0 }] });
  const remote = list({ A: [{ id: '1', note: 'changed there', syncAt: 20, syncBase: 10 }, { id: '9', syncAt: 20, syncBase: 0 }] });
  const merged = mergeOrders({ baseText: base, localText: base, remoteText: remote });
  assert.equal(merged.text, remote);
});

test('both sessions changed different fields of one load: both changes stay', () => {
  const base = list({ A: [{ id: '1', rate: 1000, notes: '', syncAt: 10, syncBase: 0 }] });
  const local = list({ A: [{ id: '1', rate: 1200, notes: '' }] });
  const remote = list({ A: [{ id: '1', rate: 1000, notes: 'called driver', syncAt: 20, syncBase: 10 }] });
  const merged = JSON.parse(mergeOrders({ baseText: base, localText: local, remoteText: remote }).text);
  assert.equal(merged.A[0].rate, 1200);
  assert.equal(merged.A[0].notes, 'called driver');
});
