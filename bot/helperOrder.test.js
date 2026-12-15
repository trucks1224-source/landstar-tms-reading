const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('fs');
const path = require('path');

// Daniel 2026-12-15 ("1 through 5"): the helper sat in Clarity passes while checked export files waited, so it
// almost never helped post. A waiting list now comes first; Clarity is never put off more than 20 minutes.
const helper = fs.readFileSync(path.join(__dirname, 'helper.js'), 'utf8');

test('a waiting export list comes before the next Clarity pass and the duplicate check, but not forever', () => {
  assert.match(helper, /const TRACKING_MAX_DELAY_MS = 20 \* 60 \* 1000;/);
  assert.match(helper, /Date\.now\(\) >= trackingDueAt && readTrackingWatch\(\)\.length\s+&& !\(helperUpload\.postingHelpWanted\(\) && Date\.now\(\) - trackingDueAt < TRACKING_MAX_DELAY_MS - TRACKING_CHECK_MS\)/);
  assert.match(helper, /readTrackingBills\(\)\.length && !helperUpload\.postingHelpWanted\(\)\)/);
  // A booked truck still comes first of all.
  assert.ok(helper.indexOf('dueAssignQueue().length && Date.now() >= assignRetryAt') < helper.indexOf('helperUpload.nextHelperUpload()) {'));
});
