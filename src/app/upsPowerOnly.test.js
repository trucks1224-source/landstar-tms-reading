import assert from 'node:assert/strict';
import test from 'node:test';
import { getLandstarEquipmentCode, getLandstarEquipment2, isTeamLoad } from './equipment.js';
import { adjustSameTimeDelivery } from './excelHelpers.js';

test('UPS "POWER ONLY W/ TEAM" posts as POWR, team, with no van alternate (Daniel 2026-12-02)', () => {
  assert.equal(getLandstarEquipmentCode('POWER ONLY W/ TEAM'), 'POWR');
  assert.equal(getLandstarEquipmentCode('POWER ONLY'), 'POWR');
  const load = { eCode: 'POWER ONLY W/ TEAM' };
  assert.equal(isTeamLoad(load), true);
  assert.equal(getLandstarEquipment2(load), '');
  assert.equal(isTeamLoad({ eCode: 'POWER ONLY' }), false);
  assert.equal(getLandstarEquipment2({ eCode: 'VT' }), '53VN', 'team vans keep their 53\' van alternate');
});

test('a delivery at the very same time as the pickup moves after the drive', () => {
  const pu = 46358.427083333336; // 12/02/2026 10:15
  const moved = adjustSameTimeDelivery(pu, pu + 1 / 24, pu, pu, 219.1);
  assert.equal(moved.moved, true);
  assert.ok(Math.abs(moved.from - (pu + 1 / 24 + 219.1 / 50 / 24)) < 1e-9);
  assert.ok(Math.abs(moved.thru - (moved.from + 1 / 24)) < 1e-9);
  const short = adjustSameTimeDelivery(pu, pu + 1 / 24, pu, pu, 2);
  assert.ok(Math.abs(short.from - (pu + 2 / 24)) < 1e-9, 'at least an hour of drive');
  assert.equal(adjustSameTimeDelivery(pu, pu + 1 / 24, pu + 1, pu + 1.1, 500).moved, false, 'a real delivery time is kept');
});
