const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('fs');
const path = require('path');

// Daniel 2026-12-15 ("1 through 5"): the upload bot sat on Landstar's "Logging you in..." page 10:21-10:27 with
// exports waiting. That page asks nobody for anything; it is retried sooner and more often, and only a real
// login page waits for a person (the sign-in wait itself needs a live Landstar window to try).
const upload = fs.readFileSync(path.join(__dirname, 'upload.js'), 'utf8');
const rateCheck = fs.readFileSync(path.join(__dirname, 'rate-check.js'), 'utf8');

test('a hung "Logging you in" page is retried after 15 s, up to 6 times, without ACTION NEEDED', () => {
  assert.match(upload, /const CALLBACK_STUCK_MS = 15 \* 1000;/);
  assert.match(upload, /const CALLBACK_RETRIES = 6;/);
  assert.match(upload, /\} else if \(onCallback && unauthorizedTries < CALLBACK_RETRIES\) \{\s+\/\/[^\n]*\n\s+setStatus\('signing-in', 'Landstar is signing the bot in'\);\s+\} else if \(!asked\) \{/,
    'on the callback page nobody is asked to log in');
  assert.match(upload, /\(onLoginPage\(page\) \? SIGN_IN_RETRY_MS : QUIET_RETRY_MS\)/, 'only a real login page waits 2 minutes between tries');
  assert.match(rateCheck, /callbackSince > 15000/);
  assert.match(rateCheck, /unauthorizedTries < 6\)/);
});
