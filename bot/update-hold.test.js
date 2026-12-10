const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { updateHoldActive, HOLD_MAX_MS } = require('./update-hold');

test('the bots start no new file while the updater waits, and a leftover hold never stops them', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hold-')), 'update-hold.json');
  const now = Date.now();
  assert.equal(updateHoldActive(now, file), false, 'no file');
  fs.writeFileSync(file, `{"at":${now - 5000}}\r\n`); // as PowerShell's Set-Content writes it
  assert.equal(updateHoldActive(now, file), true);
  fs.writeFileSync(file, `﻿{"at":${now - 5000}}`);
  assert.equal(updateHoldActive(now, file), true, 'a byte-order mark is fine');
  assert.equal(updateHoldActive(now + HOLD_MAX_MS + 1000, file), false, 'older than 15 minutes: ignored');
  fs.writeFileSync(file, 'not json');
  assert.equal(updateHoldActive(now, file), false);
  fs.writeFileSync(file, `{"at":${now + 3600000}}`);
  assert.equal(updateHoldActive(now, file), false, 'a time in the future is not a hold');
});
