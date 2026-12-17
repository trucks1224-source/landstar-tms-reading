const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { claimRateWatch, refreshBotHasRateWatch } = require('./rate-watch-owner');

test('the rate worker leaves the board check to the refresh bot while it runs, and takes it back after 10 quiet minutes', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rwo-')), 'owner.json');
  assert.equal(refreshBotHasRateWatch(0, file), false, 'nobody claimed it');
  claimRateWatch(123, 1000, file);
  assert.equal(refreshBotHasRateWatch(1000 + 9 * 60000, file), true);
  assert.equal(refreshBotHasRateWatch(1000 + 10 * 60000, file), false, 'refresh bot stopped: the rate worker checks again');
});
