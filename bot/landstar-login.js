// The bots sign in to Landstar by themselves (Daniel 2026-12-04: "keep my bots logged in at all
// times", option 3). The sign-in is saved by new-pc\save-login.ps1 in bot\landstar-login.json: the
// User-ID, and the password encrypted by Windows (DPAPI, this Windows account on this computer).
// Safety rules:
//   - Typed only into Landstar's own login page (www.landstaronline.com/public/login.aspx, whose
//     form posts to www.landstaronline.com), never anywhere else.
//   - One bot at a time (a lock file), and each bot at most once every 5 minutes.
//   - If Landstar refuses it once, every bot stops using it until it is saved again (no lockouts).
//   - The password is never logged or written anywhere else; it is unlocked only when needed.
// No saved sign-in (a teammate, or not set up): nothing changes, the bot asks a person as before.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const LOGIN_FILE = process.env.LANDSTAR_LOGIN_FILE || path.join(__dirname, 'landstar-login.json');
const STATE_FILE = process.env.LANDSTAR_LOGIN_STATE_FILE || path.join(__dirname, 'landstar-login-state.json');
const LOCK_FILE = process.env.LANDSTAR_LOGIN_LOCK_FILE || path.join(__dirname, 'landstar-login.lock');
const RETRY_AFTER_MS = 5 * 60 * 1000;
const LOCK_STALE_MS = 90 * 1000;
const LOGIN_HOST = 'www.landstaronline.com';

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };

function readSavedLogin(file = LOGIN_FILE) {
  const saved = readJson(file, null);
  if (!saved || !String(saved.user || '').trim() || !String(saved.password || '').trim()) return null;
  return { user: String(saved.user).trim(), password: String(saved.password), savedAt: Number(saved.savedAt) || 0 };
}

// Landstar's login page, by address.
function isLandstarLoginUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.host.toLowerCase() === LOGIN_HOST && /^\/public\/login\.aspx$/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

// May this bot try the saved sign-in now? -> '' (yes) or the reason it may not.
function autoLoginBlocked(saved, state, lastTryAt, now = Date.now()) {
  if (!saved) return 'no saved sign-in';
  if (Number(state?.refusedAt) > saved.savedAt) return 'Landstar refused the saved sign-in; save it again';
  if (lastTryAt && now - lastTryAt < RETRY_AFTER_MS) return 'tried less than 5 minutes ago';
  return '';
}

// Unlocks the Windows-encrypted password (only this Windows account on this computer can).
function unlockPassword(encrypted) {
  const script = '$s = ConvertTo-SecureString $env:LANDSTAR_LOGIN_ENC; $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); '
    + 'try { [Console]::Out.Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($b)) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }';
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, LANDSTAR_LOGIN_ENC: encrypted }, encoding: 'utf8', windowsHide: true, timeout: 30000
  });
  if (result.status !== 0 || !result.stdout) throw new Error('Windows could not unlock the saved Landstar password (saved on another computer or Windows account?).');
  return result.stdout;
}

function takeLock(now = Date.now()) {
  try {
    fs.writeFileSync(LOCK_FILE, String(now), { flag: 'wx' });
    return true;
  } catch {
    const since = Number(fs.readFileSync(LOCK_FILE, 'utf8')) || 0;
    if (now - since < LOCK_STALE_MS) return false;
    try { fs.unlinkSync(LOCK_FILE); } catch { /* another bot took it */ }
    try { fs.writeFileSync(LOCK_FILE, String(now), { flag: 'wx' }); return true; } catch { return false; }
  }
}
const releaseLock = () => { try { fs.unlinkSync(LOCK_FILE); } catch { /* gone */ } };

let lastTryAt = 0;
// Each reason the saved sign-in was not used is said once per bot run (12/14: the upload bot waited
// 15 minutes on the login page and its log did not say why the saved sign-in was not tried).
const saidWhy = new Set();
const sayOnce = (log, reason) => {
  if (saidWhy.has(reason)) return;
  saidWhy.add(reason);
  log(`  Saved Landstar sign-in not used: ${reason}.`);
};

// On Landstar's login page: signs in with the saved sign-in. -> true (left the login page),
// false (not tried, or refused). The caller keeps its own "ask a person" flow for false.
async function trySavedLogin(page, log = () => {}) {
  if (!isLandstarLoginUrl(page.url())) return false;
  const saved = readSavedLogin();
  const blocked = autoLoginBlocked(saved, readJson(STATE_FILE, {}), lastTryAt);
  if (blocked) {
    if (saved && /refused/.test(blocked)) log('  Saved Landstar sign-in not used: Landstar refused it earlier. Run "Save Landstar Sign-in" again.');
    else if (!saved) sayOnce(log, 'there is none on this computer (run "Save Landstar Sign-in")');
    return false;
  }
  // The form must send the sign-in to Landstar itself.
  const action = await page.evaluate(() => document.querySelector('form')?.action || '').catch(() => '');
  let actionHost = '';
  try { actionHost = new URL(action).host.toLowerCase(); } catch { /* none */ }
  if (actionHost !== LOGIN_HOST) {
    sayOnce(log, `the login page's form does not send to Landstar (${actionHost || 'no form found'})`);
    return false;
  }
  if (!takeLock()) return false; // another bot is signing in right now; try on the next pass
  lastTryAt = Date.now();
  try {
    const password = unlockPassword(saved.password);
    log('  Signing in to Landstar with the saved sign-in...');
    await page.locator('#USER').fill(saved.user, { timeout: 10000 });
    await page.locator('#PASSWORD').fill(password, { timeout: 10000 });
    await page.locator('#Submit').click({ timeout: 10000 });
    await page.waitForURL(url => !isLandstarLoginUrl(String(url)), { timeout: 30000 }).catch(() => {});
    await page.waitForLoadState('domcontentloaded').catch(() => {});
    // Refused = still on the login page, or a page that still asks for the password.
    const passwordBox = await page.locator('input#PASSWORD[type="password"]').count().catch(() => 0);
    if (isLandstarLoginUrl(page.url()) || passwordBox > 0) {
      // Still on the login page after a submit: refused (wrong or changed password). Stop everyone.
      fs.writeFileSync(STATE_FILE, JSON.stringify({ refusedAt: Date.now() }, null, 2));
      log('  ! Landstar refused the saved sign-in. The bots stop using it: sign in by hand, then run "Save Landstar Sign-in" again.');
      return false;
    }
    log('  Signed in with the saved sign-in.');
    return true;
  } catch (error) {
    log(`  ! Saved sign-in not used: ${error.message}`);
    return false;
  } finally {
    releaseLock();
  }
}

module.exports = { trySavedLogin, isLandstarLoginUrl, autoLoginBlocked, readSavedLogin, RETRY_AFTER_MS };
