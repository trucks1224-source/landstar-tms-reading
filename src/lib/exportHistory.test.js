import test from 'node:test';
import assert from 'node:assert/strict';
import { pruneExportedRegistry } from './exportHistory.js';

const now = new Date(2026, 11, 4, 15, 0).getTime();
const day = (d, lane = ['GREENRIVER', 'WY', 'BAYTOWN', 'TX']) => JSON.stringify([...lane, d]);

test('keeps current accounts, their loads and future pickup days; drops the rest', () => {
  const registry = {
    'R X O 2429200 - VAN': { ids: ['24896653', '1111', '24896654-ALTA'], laneDays: [day('2026-12-03'), day('2026-12-04'), day('2026-12-07')] },
    'R X O 2429200 - ATZ': { ids: ['1', '2'], laneDays: [day('2026-12-09')] },
    'AMERI 18347- ATZ': { ids: ['1208PLA1'], laneDays: ['not json'] }
  };
  const orders = {
    'R X O 2429200 - VAN': [{ id: '24896653' }, { id: '24896654' }],
    'AMERI 18347- ATZ': [{ id: '1208PLA1' }]
  };
  const pruned = pruneExportedRegistry(registry, orders, now);
  assert.deepEqual(Object.keys(pruned), ['R X O 2429200 - VAN', 'AMERI 18347- ATZ'], 'old account name dropped');
  assert.deepEqual(pruned['R X O 2429200 - VAN'].ids, ['24896653', '24896654-ALTA'], 'ids of loads still listed (base id counts)');
  assert.deepEqual(pruned['R X O 2429200 - VAN'].laneDays, [day('2026-12-04'), day('2026-12-07')], 'today and later');
  assert.deepEqual(pruned['AMERI 18347- ATZ'].laneDays, ['not json'], 'unreadable day kept');
});

test('nothing to trim returns the same object; an empty TMS trims nothing', () => {
  const registry = { A: { ids: ['1'], laneDays: [day('2026-12-05')] } };
  assert.equal(pruneExportedRegistry(registry, { A: [{ id: '1' }] }, now), registry);
  assert.equal(pruneExportedRegistry(registry, {}, now), registry, 'TMS still loading: keep everything');
});
