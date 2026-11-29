const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { shouldSupervise, afterExit, supervise, RESTART_DELAY_MS, PAUSE_AFTER_CRASHES_MS } = require('./team-watchdog');

test("only a teammate's launcher (auto-update, watch mode) gets the watchdog; never Daniel's bots or the child itself", () => {
  assert.equal(shouldSupervise({ TEAM_AUTO_UPDATE: '1' }, ['node', 'upload.js', '--watch']), true);
  assert.equal(shouldSupervise({}, ['node', 'upload.js', '--watch']), false, "Daniel's own bot");
  assert.equal(shouldSupervise({ TEAM_AUTO_UPDATE: '1', TEAM_SUPERVISED: '1' }, ['node', 'upload.js', '--watch']), false, 'the supervised child');
  assert.equal(shouldSupervise({ TEAM_AUTO_UPDATE: '1' }, ['node', 'upload.js']), false, 'one-off upload');
});

test('turned off: stop; update: hand back 75; crash: restart soon, crash loop: wait longer', () => {
  assert.deepEqual(afterExit(0, []), { action: 'exit', code: 0 });
  assert.deepEqual(afterExit(75, []), { action: 'exit', code: 75 });
  assert.deepEqual(afterExit(1, []), { action: 'restart', delayMs: RESTART_DELAY_MS });
  const now = Date.now();
  assert.deepEqual(afterExit(1, [now - 1000, now - 2000, now - 3000, now - 4000, now - 5000], now), { action: 'restart', delayMs: PAUSE_AFTER_CRASHES_MS });
  assert.deepEqual(afterExit(1, [now - 20 * 60000, now - 21 * 60000, now - 22 * 60000, now - 23 * 60000, now - 24 * 60000], now), { action: 'restart', delayMs: RESTART_DELAY_MS }, 'old crashes do not count');
});

test('the supervisor restarts a crashed bot and passes an update restart back to the launcher', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const children = [];
  const exits = [];
  const spawnBot = () => { const child = new EventEmitter(); child.kill = () => child.emit('exit', null); children.push(child); return child; };
  const handle = supervise([], { spawnBot, fetchStatus: async () => true, exit: code => exits.push(code), log: () => {} });
  assert.equal(children.length, 1);
  children[0].emit('exit', 1);
  t.mock.timers.tick(RESTART_DELAY_MS);
  assert.equal(children.length, 2, 'restarted after a crash');
  children[1].emit('exit', 75);
  assert.deepEqual(exits, [75], 'update: the launcher updates and starts again');
  handle.stop();
});
