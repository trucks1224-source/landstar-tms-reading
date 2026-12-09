import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { rateLockKey, rateLockKeysOf } from './rateLocks.js';

const require = createRequire(import.meta.url);
const bot = require('../../bot/rate-locks.js');

test('the TMS and the bots build the same lock key from the board, the export file and the load', () => {
  const fromLoad = rateLockKey('78041', '65265', '12/11/2026 0800 - 1600', '45000 lbs');
  assert.equal(fromLoad, '78041|65265|12/11/26|45000');
  assert.equal(bot.rateLockKey('78041', '65265', '12/11/26 16:00', 45000), fromLoad, 'board posting');
  assert.equal(bot.rateLockKey('78041-1234', '65265', '12/11/2026', '45000'), fromLoad, 'export file');
});

test('only locked loads with ZIPs, a pickup day and a weight are sent to the bots', () => {
  const keys = rateLockKeysOf({
    'R X O 2429200 - Flat': [
      { id: '24949800', rateLocked: true, pickupTime: '12/11/2026 0800', weight: '45000 lbs', landstarPosting: { originZip: '78041', destZip: '65265', weight: 45000 } },
      { id: '2', rateLocked: false, pickupTime: '12/11/2026', origZip: '1', destZip: '2', weight: '1' },
      { id: '3', rateLocked: true, pickupTime: '', origZip: '', destZip: '', weight: '' }
    ]
  });
  assert.deepEqual(keys, ['78041|65265|12/11/26|45000']);
});
