const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'landstar-login-'));
process.env.LANDSTAR_LOGIN_FILE = path.join(dir, 'login.json');
process.env.LANDSTAR_LOGIN_STATE_FILE = path.join(dir, 'state.json');
process.env.LANDSTAR_LOGIN_LOCK_FILE = path.join(dir, 'login.lock');
const { isLandstarLoginUrl, autoLoginBlocked, readSavedLogin, trySavedLogin } = require('./landstar-login');

test('only Landstar\'s own login page counts', () => {
  assert.equal(isLandstarLoginUrl('https://www.landstaronline.com/public/login.aspx?TYPE=1&TARGET=-SM-https%3a%2f%2fwww'), true);
  assert.equal(isLandstarLoginUrl('https://www.landstaronline.com/Loads/Load/SearchResults'), false);
  assert.equal(isLandstarLoginUrl('http://www.landstaronline.com/public/login.aspx'), false, 'not https');
  assert.equal(isLandstarLoginUrl('https://www.landstaronline.com.evil.com/public/login.aspx'), false);
  assert.equal(isLandstarLoginUrl('https://evil.example/public/login.aspx?www.landstaronline.com'), false);
  assert.equal(isLandstarLoginUrl('not a url'), false);
});

test('a refused sign-in stops every bot until it is saved again; one try per 5 minutes', () => {
  const saved = { user: 'u', password: 'enc', savedAt: 1000 };
  assert.equal(autoLoginBlocked(null, {}, 0), 'no saved sign-in');
  assert.equal(autoLoginBlocked(saved, {}, 0, 5000), '');
  assert.match(autoLoginBlocked(saved, { refusedAt: 2000 }, 0, 5000), /refused/);
  assert.equal(autoLoginBlocked({ ...saved, savedAt: 3000 }, { refusedAt: 2000 }, 0, 5000), '', 'saved again after the refusal');
  assert.match(autoLoginBlocked(saved, {}, 4000, 4000 + 60 * 1000), /5 minutes/);
});

test('no saved sign-in, or not on the login page: nothing is typed', async () => {
  assert.equal(readSavedLogin(), null);
  let typed = false;
  const page = { url: () => 'https://www.landstaronline.com/public/login.aspx', evaluate: async () => 'https://www.landstaronline.com/siteminderagent/forms/login.fcc',
    locator: () => ({ fill: async () => { typed = true; }, click: async () => { typed = true; } }), waitForURL: async () => {} };
  assert.equal(await trySavedLogin(page), false);
  fs.writeFileSync(process.env.LANDSTAR_LOGIN_FILE, JSON.stringify({ user: 'u', password: 'x', savedAt: 1 }));
  assert.equal(await trySavedLogin({ ...page, url: () => 'https://other.example/login' }), false);
  assert.equal(await trySavedLogin({ ...page, evaluate: async () => 'https://other.example/steal' }), false, 'form must post to Landstar');
  assert.equal(typed, false);
});
