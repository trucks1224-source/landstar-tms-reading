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

import { UPS_WEIGHT, isUpsAccount, upsSchedule, upsDeliveryAfterPickup } from './upsRules.js';

test('UPS: 42,000 lbs, pickup 00:00-23:00, delivery 01:00-midnight (Daniel 2026-12-02)', () => {
  assert.equal(UPS_WEIGHT, 42000);
  assert.equal(isUpsAccount('R X O 2429200 - UPS'), true);
  assert.equal(isUpsAccount('R X O 2429200 - VAN'), false);
  const day = 46358; // 12/02/2026
  const t = upsSchedule(day + 10.25 / 24, day + 10.25 / 24);
  assert.deepEqual([t.pickupFrom, t.pickupThru], [day, day + 23 / 24]);
  assert.deepEqual([t.deliveryFrom, t.deliveryThru], [day + 1 / 24, day + 1439 / 1440]);
  const team = upsSchedule(day + 17 / 24, day + 1 + 21.6 / 24);
  assert.equal(team.deliveryFrom, day + 1 + 1 / 24, 'a next-day delivery keeps its own day');
  const late = upsDeliveryAfterPickup(t, day + 9 / 24);
  assert.ok(late.deliveryFrom > day + 9 / 24, 'delivery still starts after a pickup start moved to now');
});

import { isAmeriCustomer, getFixedLaneRate } from './laneRates.js';

test('AMERI 18347 rules and rate sheet apply to any spelling (ATZ "americo 18347", Daniel 2026-12-02)', () => {
  assert.equal(isAmeriCustomer('AMERI 18347- ATZ'), true);
  assert.equal(isAmeriCustomer('americo 18347'), true);
  assert.equal(isAmeriCustomer('AMERI 18347'), true);
  assert.equal(isAmeriCustomer('R X O 2429200 - VAN'), false);
  const load = { origCity: 'COLONY', origSt: 'WY', destCity: 'BENTONVILLE', destSt: 'AR' };
  const mine = getFixedLaneRate('AMERI 18347- ATZ', load);
  assert.equal(mine, '3000');
  assert.equal(getFixedLaneRate('americo 18347', load), '3000');
  assert.equal(getFixedLaneRate('AMERI 18347', load), '3000');
});
