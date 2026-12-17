import test from 'node:test';
import assert from 'node:assert/strict';
import { planVanReset, nextVanResetStep, REIMPORT_AFTER_MS } from './vanReset.js';

// Daniel 2026-12-16: remove the RXO and Para van loads (not booked ones) and re-import the big list.
test('the van reset takes every open load off the four lists, keeps booked loads and loads with a truck', () => {
  const posting = { originZip: '1' };
  const map = {
    'R X O 2429200 - VAN': [{ id: 'a', status: 'OPEN', landstarPosting: posting }, { id: 'b', status: 'BOOKED' }, { id: 'c', status: 'OFFER', truck: '58' }],
    'R X O 2429200 - SNB': [{ id: 'd', status: 'OPEN', landstarPosting: posting }, { id: 'e', status: 'ENT', landstarPosting: posting, landstarRemoval: { state: 'queued' } }],
    'R X O 2429200 - AHP': [{ id: 'f', status: 'OPEN' }],
    'Para 1522166 - VAN': [{ id: 'g', status: 'OPEN', landstarPosting: posting }],
    'R X O 2429200 - REEFER': [{ id: 'h', status: 'OPEN', landstarPosting: posting }],
    'Para 1522166 - HAZ': [{ id: 'i', status: 'OPEN' }]
  };
  const plan = planVanReset(map);
  assert.deepEqual(Object.fromEntries(Object.entries(plan.remove).map(([k, v]) => [k, [...v]])), {
    'R X O 2429200 - VAN': ['a'], 'R X O 2429200 - SNB': ['d', 'e'], 'R X O 2429200 - AHP': ['f'], 'Para 1522166 - VAN': ['g']
  });
  assert.deepEqual(plan.unpost.map(item => item.load.id), ['a', 'd', 'g'], 'posted ones go to the removal bot (not one already on its way)');
  assert.equal(plan.removed, 5);
  assert.equal(plan.kept, 2);
});

test('the big list is re-imported only after the removals are done', () => {
  const at = 1000;
  assert.equal(nextVanResetStep(null), 'start');
  assert.equal(nextVanResetStep({ phase: 'removing', at }, { now: at + 60000, removalIdle: true, idleChecks: 5 }), 'wait', 'not before 3 minutes');
  assert.equal(nextVanResetStep({ phase: 'removing', at }, { now: at + REIMPORT_AFTER_MS, removalIdle: false, idleChecks: 0 }), 'wait', 'removal bot still busy');
  assert.equal(nextVanResetStep({ phase: 'removing', at }, { now: at + REIMPORT_AFTER_MS, removalIdle: true, idleChecks: 1 }), 'wait');
  assert.equal(nextVanResetStep({ phase: 'removing', at }, { now: at + REIMPORT_AFTER_MS, removalIdle: true, idleChecks: 2 }), 'reimport');
  assert.equal(nextVanResetStep({ phase: 'reimported', at }), 'done');
});
