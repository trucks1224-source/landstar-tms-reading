import test from 'node:test';
import assert from 'node:assert/strict';
import { ownerSharedRules, applySharedRules } from './sharedRules.js';

const coolm = { screenshotInstructions: 'blocks of lines; DAT tables too' };

test('Daniel publishes only the rules of customers he shares and owns', () => {
  const shared = { 'COOLM 2698845': { isOwner: true }, 'R X O 2429200 - SNB': { isOwner: true }, 'Other': { isOwner: false } };
  assert.deepEqual(ownerSharedRules({ 'COOLM 2698845': coolm, 'Para 1522166 - HAZ': { x: 1 }, Other: { y: 2 } }, shared), { 'COOLM 2698845': coolm });
});

test('a teammate takes the published rules for customers shared with them; their own customers stay', () => {
  const shared = { 'COOLM 2698845': { isOwner: false } };
  const mine = { 'Para 1522166 - ATZ': { z: 1 }, 'COOLM 2698845': { screenshotInstructions: 'old' } };
  const { rules, changed } = applySharedRules(mine, { 'COOLM 2698845': coolm, 'Not shared with me': { q: 1 } }, shared);
  assert.deepEqual(changed, ['COOLM 2698845']);
  assert.deepEqual(rules['COOLM 2698845'], coolm);
  assert.deepEqual(rules['Para 1522166 - ATZ'], { z: 1 });
  assert.equal(rules['Not shared with me'], undefined);
  assert.deepEqual(applySharedRules(rules, { 'COOLM 2698845': coolm }, shared).changed, [], 'no change: nothing written');
});
