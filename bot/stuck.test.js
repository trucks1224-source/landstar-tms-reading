const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { isBusy, isChatBusy, createStuckWatch, killTree, readStuckRestarts, recordStuckRestart } = require('./stuck');

const MIN = 60 * 1000;

test('busy statuses are jobs; waiting and sign-in statuses are not', () => {
  assert.equal(isBusy({ state: 'logged-in', message: 'Rate-checking R_X_O_2429200___ATZ_1of2' }), true);
  assert.equal(isBusy({ state: 'working', message: 'Removing 3 queued load(s)' }), true);
  assert.equal(isBusy({ state: 'uploading', message: 'Uploading Para 1of2' }), true);
  assert.equal(isBusy({ state: 'logged-in', message: 'Watching for exports · last upload 11:41 AM' }), false);
  assert.equal(isBusy({ state: 'logged-in', message: 'Waiting for queued removals' }), false);
  assert.equal(isBusy({ state: 'signing-in', message: 'Log in to Landstar in the bot window' }), false);
  assert.equal(isBusy({ state: 'blocked', message: 'Refresh pass failed: x' }), false);
  assert.equal(isChatBusy({ state: 'running', message: 'Watching Para lists · last check 1:21 PM' }), true);
  assert.equal(isChatBusy({ state: 'signing-in', message: 'Waiting for Google sign-in' }), false);
});

test('a busy status unchanged for the limit is stuck, once', () => {
  const check = createStuckWatch({ stuckMs: 60 * MIN });
  const status = { state: 'logged-in', message: 'Rate-checking R_X_O_2429200___ATZ_1of2', pid: 41 };
  assert.equal(check('bot', status, 0), null);
  assert.equal(check('bot', status, 59 * MIN), null);
  assert.deepEqual(check('bot', status, 60 * MIN), { key: 'bot', pid: 41, message: status.message, minutes: 60 });
  assert.equal(check('bot', status, 61 * MIN), null, 'not again right away');
  assert.ok(check('bot', status, 120 * MIN), 'again after another full limit');
});

test('a changing, waiting, restarted or stopped bot is never stuck', () => {
  const check = createStuckWatch({ stuckMs: 60 * MIN });
  assert.equal(check('bot', { state: 'logged-in', message: 'Rate-checking A', pid: 1 }, 0), null);
  assert.equal(check('bot', { state: 'logged-in', message: 'Rate-checking B', pid: 1 }, 50 * MIN), null);
  assert.equal(check('bot', { state: 'logged-in', message: 'Rate-checking B', pid: 1 }, 100 * MIN), null, 'B started at 50 min');
  assert.equal(check('bot', { state: 'logged-in', message: 'Rate-checking B', pid: 2 }, 111 * MIN), null, 'a new process starts over');
  const idle = { state: 'logged-in', message: 'Watching for exports', pid: 3 };
  assert.equal(check('idle', idle, 0), null);
  assert.equal(check('idle', idle, 600 * MIN), null);
  assert.equal(check('gone', { state: 'working', message: 'Checking Clarity', pid: 4 }, 0), null);
  assert.equal(check('gone', { state: 'off' }, 30 * MIN), null);
  assert.equal(check('gone', { state: 'working', message: 'Checking Clarity', pid: 4 }, 70 * MIN), null, 'off resets the clock');
});

test('killTree ends the whole process tree on Windows', async () => {
  const calls = [];
  const ok = await killTree(1234, { platform: 'win32', run: (cmd, args, opts, done) => { calls.push([cmd, ...args]); done(null); } });
  assert.equal(ok, true);
  assert.deepEqual(calls, [['taskkill', '/PID', '1234', '/T', '/F']]);
  assert.equal(await killTree(0), false);
});

test('restarts are recorded for the alert email', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'stuck-')), 'events.json');
  recordStuckRestart({ label: 'The rate worker', message: 'Rate-checking an export', minutes: 60 }, 1000, file);
  assert.deepEqual(readStuckRestarts(file), [{ label: 'The rate worker', message: 'Rate-checking an export', minutes: 60, at: 1000 }]);
});
