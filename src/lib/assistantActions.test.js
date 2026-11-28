import test from 'node:test';
import assert from 'node:assert/strict';
import { compactLoads, findActionLoad, applyAssistantAction, describeAction, needsConfirm } from './assistantActions.js';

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

test('changes: rate, booked with driver, note; open and none change nothing', () => {
  const booked = applyAssistantAction(map, { type: 'mark_booked', loadId: '191000777', driver: 'Ann', truck: '42', rate: '$2,900' }, now.getTime());
  const load = booked.orders['Para 1522166 - HAZ'][0];
  assert.equal(load.status, 'BOOKED');
  assert.equal(load.rateInput, '2900');
  assert.equal(load.driver, 'Ann');
  assert.equal(load.truck, '42');
  assert.equal(map['Para 1522166 - HAZ'][0].status, 'OPEN', 'the old map is not changed');
  const noted = applyAssistantAction(map, { type: 'add_note', loadId: '2274999', note: 'Driver running late' });
  assert.match(noted.orders['Para 1522166 - HAZ'][2].notes, /🎤 Driver running late/);
  assert.ok(applyAssistantAction(map, { type: 'set_rate', loadId: '2274611', rate: '' }).error);
  assert.ok(applyAssistantAction(map, { type: 'open_load', loadId: '2274611' }).error);
  assert.equal(needsConfirm('open_load'), false);
  assert.equal(needsConfirm('mark_booked'), true);
  assert.equal(needsConfirm('text_driver'), true);
  assert.match(describeAction({ type: 'set_rate', loadId: '2274611', rate: '3000' }, findActionLoad(map, { loadId: '2274611' })), /Set the rate on load 2274611 \(LAREDO → EDISON\) to \$3000/);
});
