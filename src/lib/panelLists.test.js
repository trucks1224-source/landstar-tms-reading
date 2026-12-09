import test from 'node:test';
import assert from 'node:assert/strict';
import { panelListOf, otherListLoads, tagPanelLists, PANELS_ACCOUNT_KEY } from './panelLists.js';
import { accountKey } from './accountAliases.js';
import { replaceImportedCustomerLoads } from '../app/importRules.js';

// A pickup a few days from today ("MM/DD/YYYY 0900"): fixed dates pass and the loads count as picked up.
const futurePickup = days => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return `${String(date.getMonth() + 1).padStart(2, '0')}/${String(date.getDate()).padStart(2, '0')}/${date.getFullYear()} 0900`;
};

test('the Panels account and its two list labels', () => {
  assert.equal(accountKey('R X O 2429200 - Panels'), PANELS_ACCOUNT_KEY);
  assert.equal(panelListOf('solar'), 'solar');
  assert.equal(panelListOf('Panels 11/30'), 'panels');
  assert.equal(panelListOf('solar panels'), 'solar');
  assert.equal(panelListOf('big list'), '');
});

test('the solar list no longer wipes the panels list (and the other way round)', () => {
  const row = (id, extra = {}) => ({ id, origCity: 'A', origSt: 'TX', destCity: `D${id}`, destSt: 'OK', eCode: 'V', pickupTime: futurePickup(3), rateInput: '1500', rateSource: 'dat-api', ...extra });
  const customer = 'R X O 2429200 - Panels';
  // The panels list comes in: 1, 2, 3 (3 is posted).
  const panels = [row('1'), row('2'), row('3')];
  let loads = tagPanelLists(replaceImportedCustomerLoads(customer, panels, []).loads, panels, 'panels');
  loads = loads.map(load => (load.id === '3' ? { ...load, landstarExportedAt: '2026-11-30T15:00:00Z', landstarPosting: { originZip: '1' } } : load));
  // The solar list comes in: 3 and 9.
  const solar = [row('3'), row('9')];
  const keep = otherListLoads(loads, solar, 'solar');
  assert.deepEqual(keep.map(load => load.id).sort(), ['1', '2']);
  const after = tagPanelLists(replaceImportedCustomerLoads(customer, [...solar, ...keep], loads).loads, solar, 'solar');
  const byId = Object.fromEntries(after.map(load => [load.id, load]));
  assert.deepEqual(Object.keys(byId).sort(), ['1', '2', '3', '9'], 'the panels loads stay');
  assert.equal(byId['1'].status, 'OPEN');
  assert.deepEqual(byId['3'].panelLists.sort(), ['panels', 'solar']);
  assert.ok(byId['3'].landstarPosting, 'the posted load on both lists stays posted');
  assert.deepEqual(byId['9'].panelLists, ['solar']);
  // A new panels list without 2 and 3: 2 goes, 3 stays (still on solar), solar's 9 stays.
  const panels2 = [row('1')];
  const keep2 = otherListLoads(after, panels2, 'panels');
  const after2 = tagPanelLists(replaceImportedCustomerLoads(customer, [...panels2, ...keep2], after).loads, panels2, 'panels');
  const ids2 = after2.filter(load => load.status === 'OPEN').map(load => load.id).sort();
  assert.deepEqual(ids2, ['1', '3', '9']);
  assert.deepEqual(after2.find(load => load.id === '3').panelLists, ['solar']);
});

test('review 2026-11-30: loads from before list tags are tagged with the other list, so it can remove them', () => {
  const loads = [{ id: 'old', status: 'OPEN' }, { id: 'on', status: 'OPEN' }];
  const tagged = tagPanelLists(loads, [{ id: 'on' }], 'solar');
  assert.deepEqual(tagged.find(load => load.id === 'old').panelLists, ['panels']);
  assert.deepEqual(otherListLoads(tagged, [{ id: 'x' }], 'panels').map(load => load.id), ['on'], 'the panels list no longer keeps it');
});
