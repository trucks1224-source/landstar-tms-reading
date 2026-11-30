import test from 'node:test';
import assert from 'node:assert/strict';
import { compactLoads, findActionLoad, applyAssistantAction, describeAction, needsConfirm, APP_ACTIONS, relevantLoads } from './assistantActions.js';

const now = new Date(2026, 10, 28, 10, 0);
const map = { 'Para 1522166 - HAZ': [
  { id: '2274611', status: 'OPEN', landstarLoadId: '191000777', origCity: 'LAREDO', origSt: 'TX', destCity: 'EDISON', destSt: 'NJ', pickupTime: '11/30/2026 0800', driverPhone: '5551112222' },
  { id: '2274000', status: 'OPEN', origCity: 'A', origSt: 'PA', destCity: 'B', destSt: 'OH', pickupTime: '11/01/2026 0800' },
  { id: '2274999', status: 'BOOKED', driver: 'Mike', origCity: 'C', origSt: 'PA', destCity: 'D', destSt: 'OH', pickupTime: '11/26/2026', deliveryTime: '11/27/2026', rateInput: '1800' }
] };

test('the assistant sees current loads, without phone numbers', () => {
  const lines = compactLoads(map, now);
  assert.equal(lines.length, 2, 'an old open load is left out');
  assert.match(lines[0], /id=2274611 \| landstar=191000777 \| status=OPEN/);
  assert.doesNotMatch(lines.join('\n'), /5551112222/);
});

test('loads are found by order # or Landstar #', () => {
  assert.equal(findActionLoad(map, { loadId: '191000777' }).load.id, '2274611');
  assert.equal(findActionLoad(map, { loadId: '2274999' }).load.driver, 'Mike');
  assert.equal(findActionLoad(map, { loadId: '1' }), null);
});

test('changes: rate, driver, note; open and none change nothing; booking runs the real Book Load', () => {
  const rated = applyAssistantAction(map, { type: 'set_rate', loadId: '191000777', rate: '$2,900' }, now.getTime());
  assert.equal(rated.orders['Para 1522166 - HAZ'][0].rateInput, '2900');
  const driven = applyAssistantAction(rated.orders, { type: 'set_driver', loadId: '191000777', driver: 'Ann', truck: '42' }, now.getTime());
  const load = driven.orders['Para 1522166 - HAZ'][0];
  assert.equal(load.driver, 'Ann');
  assert.equal(load.truck, '42');
  assert.equal(map['Para 1522166 - HAZ'][0].rateInput, undefined, 'the old map is not changed');
  assert.ok(applyAssistantAction(map, { type: 'mark_booked', loadId: '191000777', driver: 'Ann' }).error, 'booking is done by the TMS (Book Load), not here');
  for (const type of ['mark_booked', 'post_load', 'unpost_load', 'delete_load']) {
    assert.ok(APP_ACTIONS.has(type), type);
    assert.equal(needsConfirm(type), true, `${type} waits for the tap`);
  }
  assert.equal(needsConfirm('show_loads'), false);
  assert.match(describeAction({ type: 'delete_load', loadId: '2274611' }, findActionLoad(map, { loadId: '2274611' })), /Cancel load 2274611 \(LAREDO → EDISON\): take it off Landstar and delete it from the TMS/);
  const noted = applyAssistantAction(map, { type: 'add_note', loadId: '2274999', note: 'Driver running late' });
  assert.match(noted.orders['Para 1522166 - HAZ'][2].notes, /🎤 Driver running late/);
  assert.ok(applyAssistantAction(map, { type: 'set_rate', loadId: '2274611', rate: '' }).error);
  assert.ok(applyAssistantAction(map, { type: 'open_load', loadId: '2274611' }).error);
  assert.equal(needsConfirm('open_load'), false);
  assert.equal(needsConfirm('mark_booked'), true);
  assert.equal(needsConfirm('text_driver'), true);
  assert.match(describeAction({ type: 'set_rate', loadId: '2274611', rate: '3000' }, findActionLoad(map, { loadId: '2274611' })), /Set the rate on load 2274611 \(LAREDO → EDISON\) to \$3000/);
});

test('search: the loads matching what was said go first, out of thousands', () => {
  const many = { 'R X O 2429200 - VAN': Array.from({ length: 3000 }, (_, i) => ({ id: String(30000000 + i), status: 'OPEN', origCity: 'DALLAS', origSt: 'TX', destCity: 'MEMPHIS', destSt: 'TN', pickupTime: '11/29/2026 0800' })) };
  many['R X O 2429200 - VAN'].push({ id: '24813686', status: 'OPEN', landstarLoadId: '191259064', origCity: 'SAN ANTONIO', origSt: 'TX', destCity: 'LONGVIEW', destSt: 'TX', pickupTime: '11/29/2026 0800', driver: 'Calvin' });
  many['R X O 2429200 - VAN'].push({ id: '24785031', status: 'OPEN', origCity: 'ONTARIO', origSt: 'CA', destCity: 'PHOENIX', destSt: 'AZ', pickupTime: '11/29/2026 0800' });
  const byNumber = relevantLoads(many, 'cancel load 24813686', now);
  assert.match(byNumber.lines[0], /id=24813686/, 'the last of 3,002 loads is found by its number');
  assert.equal(byNumber.lines.length, 400);
  assert.match(relevantLoads(many, 'what is on Landstar 191259064', now).lines[0], /id=24813686/, 'by Landstar #');
  assert.match(relevantLoads(many, 'loads going to Phoenix', now).lines[0], /id=24785031/, 'by city');
  assert.match(relevantLoads(many, "what's open out of California", now).lines[0], /id=24785031/, 'by state name');
  assert.match(relevantLoads(many, 'what does Calvin have', now).lines[0], /driver=Calvin/, 'by driver');
  assert.deepEqual(relevantLoads(many, 'how many', now).totals, ['R X O 2429200 - VAN: 3002 OPEN'], 'totals count every load');
});
