import test from 'node:test';
import assert from 'node:assert/strict';
import { describeComputerState } from './phoneBots.js';

test('the phone shows what the computer last reported', () => {
  const now = 1_000_000_000;
  assert.equal(describeComputerState({ enabled: true, botsUp: true, at: now - 30000 }, null, now).text, 'Bots on');
  assert.equal(describeComputerState({ enabled: true, botsUp: false, at: now - 30000 }, null, now).text, 'Bots starting…');
  assert.equal(describeComputerState({ enabled: false, botsUp: true, at: now - 30000 }, null, now).on, false);
  const silent = describeComputerState({ enabled: true, botsUp: true, at: now - 5 * 60000 }, { enabled: false }, now);
  assert.equal(silent.text, 'Computer not answering');
  assert.equal(silent.on, false, 'the button follows the last press while the computer is silent');
});
