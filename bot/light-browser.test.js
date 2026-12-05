const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { lightBrowserArgs } = require('./light-browser');

test('images are off unless full-browser.txt exists', () => {
  const offFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'light-')), 'full-browser.txt');
  assert.deepEqual(lightBrowserArgs(offFile), ['--blink-settings=imagesEnabled=false']);
  fs.writeFileSync(offFile, '');
  assert.deepEqual(lightBrowserArgs(offFile), []);
});
