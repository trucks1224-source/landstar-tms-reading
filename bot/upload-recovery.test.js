const assert = require('node:assert/strict');
const test = require('node:test');
const { recoveryStep, noteNoWindow, noteUploadOk, currentStreak } = require('./upload-recovery');

test('upload window will not open: reopen, clear saved pages, fresh window, then spaced-out tries (Daniel 12/16)', () => {
  assert.deepEqual(recoveryStep(1), { action: 'reopen', waitMs: 30000 });
  assert.deepEqual(recoveryStep(2), { action: 'clear-cache', waitMs: 30000 });
  assert.deepEqual(recoveryStep(3), { action: 'fresh-window', waitMs: 30000 });
  assert.deepEqual(recoveryStep(4), { action: 'reopen', waitMs: 5 * 60000 });
  assert.deepEqual(recoveryStep(5), { action: 'reopen', waitMs: 10 * 60000 });
  assert.deepEqual(recoveryStep(6), { action: 'reopen', waitMs: 15 * 60000 });
  assert.equal(recoveryStep(9).action, 'fresh-window', 'a fresh window again every 6th try');
  assert.equal(recoveryStep(40).waitMs, 15 * 60000, 'never more than 15 minutes apart');
});

test('a night like 12/16 (5.5 hours without an upload window) is about 25 tries, not 153', () => {
  let waited = 0;
  let tries = 0;
  // Each try itself took about 2 minutes that night.
  while (waited < 5.5 * 60 * 60000) { tries += 1; waited += 2 * 60000 + recoveryStep(tries).waitMs; }
  assert.ok(tries < 30, `${tries} tries`);
});

test('a file that goes up starts the count over', () => {
  noteUploadOk();
  assert.equal(noteNoWindow().action, 'reopen');
  assert.equal(noteNoWindow().action, 'clear-cache');
  assert.equal(currentStreak(), 2);
  noteUploadOk();
  assert.equal(noteNoWindow().action, 'reopen');
  noteUploadOk();
});
