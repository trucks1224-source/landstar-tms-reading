const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { keepTeamRateWorker, stopTeamRateWorker } = require('./team-rates');

test("teammates' rate worker is kept running, and started again a minute after it stops", () => {
  const started = [];
  const spawnWorker = () => { const child = new EventEmitter(); child.kill = () => {}; started.push(child); return child; };
  const now = Date.now();
  assert.equal(keepTeamRateWorker(now, { spawnWorker }), true);
  assert.equal(keepTeamRateWorker(now, { spawnWorker }), false, 'already running');
  started[0].emit('exit', 1);
  assert.equal(keepTeamRateWorker(Date.now() + 1000, { spawnWorker }), false, 'waits a minute');
  assert.equal(keepTeamRateWorker(Date.now() + 61000, { spawnWorker }), true);
  assert.equal(started.length, 2);
  stopTeamRateWorker();
});
