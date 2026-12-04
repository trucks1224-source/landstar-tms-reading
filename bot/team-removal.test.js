const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

test('a teammate posting bot keeps one removal bot running and restarts it a minute after it stops', () => {
  const { keepTeamRemovalBot, stopTeamRemovalBot } = require('./team-removal');
  const started = [];
  const spawnWorker = () => { const child = new EventEmitter(); child.kill = () => {}; started.push(child); return child; };
  assert.equal(keepTeamRemovalBot(1000, { spawnWorker }), true);
  assert.equal(keepTeamRemovalBot(2000, { spawnWorker }), false, 'already running');
  started[0].emit('exit');
  assert.equal(keepTeamRemovalBot(Date.now(), { spawnWorker }), false, 'waits a minute');
  assert.equal(keepTeamRemovalBot(Date.now() + 61 * 1000, { spawnWorker }), true, 'restarted');
  assert.equal(started.length, 2);
  stopTeamRemovalBot();
});
