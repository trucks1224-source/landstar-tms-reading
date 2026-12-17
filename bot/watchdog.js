require('./file-log')('watchdog'); // also writes this bot's output to bot/logs
// Watchdog: keeps the whole local Landstar stack running.
//
// Every few seconds it checks the local workers and restarts any that died:
//   - the TMS server (TMS Server.bat: built TMS + local API, http://127.0.0.1:5173)
//   - the upload bot      (bot/status-server.js on http://127.0.0.1:47615)
//   - the helper bot      (bot/helper-status.json, written every few seconds)
//   - the removal bot     (bot/removal-status.json, written every few seconds)
//   - the rate worker     (bot/rates-status.json, written every few seconds)
//   - the refresh bot     (bot/refresh-status.json: pause/unpause AMERI and hazmat postings)
//
// Run it and leave it open:   node watchdog.js
// (or double-click "Start Everything (watchdog).bat" in the project folder)
//
// It only restarts a piece after it has been down for a little while, so a slow
// login or a browser restart is not mistaken for a crash. Closing a bot's own
// browser window still turns that bot off - the watchdog brings it back on the
// next check unless you close the watchdog window first.

const { spawn, execFileSync } = require('child_process');
const net = require('net');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const BOT_DIR = __dirname;
const HELPER_STATUS_FILE = path.join(BOT_DIR, 'helper-status.json');
const { removalActive, readRatesStatus, readRefreshStatus, readRemovalStatus, readHelperStatus } = require('./status-server');
const { createStuckWatch, isBusy, isChatBusy, killTree, recordStuckRestart } = require('./stuck');
const { readBotControl } = require('./local-bot-control');
const { writeWatchdogHeartbeat, readEmailBotStatus, postingBotFromStatus } = require('./health');
const { readChatConfig, readChatStatus } = require('./chat-inbox');

const TMS_URL = 'http://127.0.0.1:5173';
const BOT_STATUS_URL = 'http://127.0.0.1:47615/status';

// How long a piece may be unreachable before we restart it (a slow login is fine).
const RESTART_AFTER_MS = 45 * 1000;
// Do not relaunch the same piece twice within this window (it may still be opening).
const RELAUNCH_COOLDOWN_MS = 90 * 1000;
// The TMS server prepares the TMS before it answers (TMS Server.bat, up to a minute or so).
const TMS_RELAUNCH_COOLDOWN_MS = 4 * 60 * 1000;
const CHECK_MS = 10 * 1000;

const downSince = { tms: 0, bot: 0, helper: 0, removal: 0, rates: 0, refresh: 0, emailbot: 0, chatbot: 0 };
const lastLaunch = { tms: 0, bot: 0, helper: 0, removal: 0, rates: 0, refresh: 0, emailbot: 0, chatbot: 0 };

const log = message => console.log(`[${new Date().toLocaleTimeString()}] ${message}`);

async function answers(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
    return response.ok;
  } catch {
    return false;
  }
}

// Is the posting bot itself answering on its address? { up, heldBy }.
let heldByLogged = '';
async function postingBotState() {
  let body = null;
  try {
    const response = await fetch(BOT_STATUS_URL, { signal: AbortSignal.timeout(3000) });
    if (response.ok) body = await response.json();
  } catch { /* not answering */ }
  const status = postingBotFromStatus(body);
  return {
    up: Boolean(status && status.state !== 'off'), heldBy: status?.heldBy || '',
    status: status && !status.heldBy ? { ...status, pid: body?.bot?.pid } : null
  };
}

function helperRunning() {
  try {
    const parsed = JSON.parse(fs.readFileSync(HELPER_STATUS_FILE, 'utf8'));
    return Date.now() - Number(parsed.at) < 90000;
  } catch {
    return false;
  }
}

// Launch a .bat in its own window so it keeps running on its own and can be closed.
// Is something still listening on this port? A TMS that answers slowly (a busy computer) is
// not down: starting another one only left a dead window behind (2026-11-27: 23 of them).
function portOpen(port, host = '127.0.0.1') {
  return new Promise(resolve => {
    const socket = net.createConnection({ port, host });
    const done = open => { socket.destroy(); resolve(open); };
    socket.setTimeout(1500, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

// The script each start file runs. A bot whose node process is still alive is only slow to
// report: a second copy cannot open the same browser profile and its window just stays open
// (2026-11-27: 15 upload bot and 16 chat bot windows piled up).
const BOT_SCRIPTS = {
  'Start Landstar Bot.bat': 'upload.js', 'Start Helper Bot.bat': 'helper.js', 'Start Removal Bot.bat': 'removal.js',
  'Start Rate Worker.bat': 'rates.js', 'Start Refresh Bot.bat': 'refresh-bot.js', 'Start Email Bot.bat': 'email-bot.js',
  'Start Chat Bot.bat': 'chat-bot.js'
};
function scriptRunning(script) {
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-Command',
      "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | ForEach-Object { $_.CommandLine }"],
    { encoding: 'utf8', timeout: 15000, windowsHide: true });
    return out.split(/\r?\n/).some(line => new RegExp(`(^|[\\\\/\\s"])${script.replace('.', '\\.')}(\\s|"|$)`).test(line));
  } catch {
    return false;
  }
}
const stillRunningLogged = {};
// The Chat bot only (12/14: frozen 11 minutes, "slow to answer but still running", until an update restarted
// it): when it has been running without a sign of life for FROZEN_KILL_MS, it is closed and started again.
// It closes itself after 5 minutes stuck (chat-bot.js stuck guard); this is for a freeze so hard it cannot.
const FROZEN_KILL_MS = 10 * 60 * 1000;
const frozen = {};
function frozenLongEnough(batFile, now = Date.now(), state = frozen, limit = FROZEN_KILL_MS) {
  const seen = state[batFile];
  // A new episode when it was last seen frozen more than 5 minutes ago.
  if (!seen || now - seen.last > 5 * 60 * 1000) { state[batFile] = { since: now, last: now }; return false; }
  seen.last = now;
  return now - seen.since >= limit;
}
function stopScript(script) {
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-Command',
      `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match '${script.replace('.', '\\.')}' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`],
    { timeout: 20000, windowsHide: true });
  } catch { /* tried again on the next round */ }
}

function launch(batFile, title) {
  const script = BOT_SCRIPTS[batFile];
  if (script === 'chat-bot.js' && scriptRunning(script) && frozenLongEnough(batFile)) {
    log(`${title} has been running without a sign of life for 10 minutes - closing it and starting it again.`);
    stopScript(script);
    delete frozen[batFile];
  }
  if (script && scriptRunning(script)) {
    if (!stillRunningLogged[batFile] || Date.now() - stillRunningLogged[batFile] > 10 * 60 * 1000) {
      log(`${title} is slow to answer but still running (${script}) - not starting a second copy.`);
      stillRunningLogged[batFile] = Date.now();
    }
    return;
  }
  const launcher = path.join(BOT_DIR, batFile);
  const child = spawn('cmd.exe', ['/c', `start "${title}" "${launcher}"`], {
    cwd: BOT_DIR, detached: true, stdio: 'ignore', windowsVerbatimArguments: true
  });
  child.on('error', error => log(`Could not start ${batFile}: ${error.message}`));
  child.unref();
}

async function launchTms() {
  if (await portOpen(5173)) {
    log('The TMS server is slow to answer but still running on port 5173 - not starting a second copy.');
    return;
  }
  const child = spawn('cmd.exe', ['/c', 'start "Landstar TMS" "TMS Server.bat"'], {
    cwd: ROOT, detached: true, stdio: 'ignore', windowsVerbatimArguments: true
  });
  child.on('error', error => log(`Could not start the TMS: ${error.message}`));
  child.unref();
}

// Restart a piece only after it has stayed down long enough, and not too often.
function maybeRestart(key, isUp, start, label) {
  const now = Date.now();
  if (isUp) { downSince[key] = 0; return; }
  if (!downSince[key]) { downSince[key] = now; return; }
  if (now - downSince[key] < RESTART_AFTER_MS) return;
  if (now - lastLaunch[key] < (key === 'tms' ? TMS_RELAUNCH_COOLDOWN_MS : RELAUNCH_COOLDOWN_MS)) return;
  lastLaunch[key] = now;
  downSince[key] = 0;
  log(`${label} is down - restarting it.`);
  start();
}

let alertsLoadedAt = 0;
async function check() {
  // Heartbeat for the TMS system check (bot/health.js).
  try { writeWatchdogHeartbeat(); } catch (error) { log(`Could not write the watchdog heartbeat: ${error.message}`); }
  // Email Daniel when something needs him (bot/alerts.js; at most once a minute, never blocks).
  // An updated bot/alerts.js counts right away (the watchdog runs for days; Daniel 2026-11-28).
  try {
    const alertsFile = require.resolve('./alerts');
    const changedAt = fs.statSync(alertsFile).mtimeMs;
    if (alertsLoadedAt && changedAt !== alertsLoadedAt) delete require.cache[alertsFile];
    alertsLoadedAt = changedAt;
  } catch { /* keep the loaded copy */ }
  void require('./alerts').checkAlerts({ log }).catch(() => {});
  const [tmsUp, posting] = await Promise.all([answers(TMS_URL), postingBotState()]);
  maybeRestart('tms', tmsUp, launchTms, 'The TMS server');
  // Google Chat bot: only once it is turned on in bot/chat-bot-config.json. It keeps running even while
  // the bots are paused (Daniel 2026-12-09): the big list still comes in and SNB gets its part.
  if (readChatConfig().enabled) {
    maybeRestart('chatbot', readChatStatus().state !== 'off', () => launch('Start Chat Bot.bat', 'Landstar Google Chat Bot'), 'The Google Chat bot');
  }
  if (!readBotControl()) return;
  const postingEnabled = JSON.parse(fs.readFileSync(path.join(BOT_DIR, 'automation-policy.json'), 'utf8')).automaticPostingEnabled !== false;
  if (posting.heldBy) {
    // Another program holds the posting bot's address: a new posting bot could not take it, so
    // starting one would only pile up copies. Say so once; the System check tells Daniel.
    if (heldByLogged !== posting.heldBy) log(`The posting bot's address is held by ${posting.heldBy}. Close it and the posting bot is started again.`);
    heldByLogged = posting.heldBy;
    downSince.bot = 0;
  } else {
    heldByLogged = '';
    if (postingEnabled) maybeRestart('bot', posting.up, () => launch('Start Landstar Bot.bat', 'Landstar Bot'), 'The upload bot');
  }
  maybeRestart('helper', helperRunning(), () => launch('Start Helper Bot.bat', 'Landstar Helper Bot'), 'The helper bot');
  maybeRestart('removal', removalActive(), () => launch('Start Removal Bot.bat', 'Landstar Removal Bot'), 'The removal bot');
  const rates = readRatesStatus();
  maybeRestart('rates', rates.state !== 'off', () => launch('Start Rate Worker.bat', 'Landstar Rate Worker'), 'The rate worker');
  maybeRestart('refresh', readRefreshStatus().state !== 'off', () => launch('Start Refresh Bot.bat', 'Landstar Refresh Bot'), 'The refresh bot');
  maybeRestart('emailbot', readEmailBotStatus().state !== 'off', () => launch('Start Email Bot.bat', 'Landstar Email Bot'), 'The email bot');
  await restartStuckBots(posting.status, rates);
  // GitHub has newer code: install it by itself when nothing here would be lost (bot/self-update.js).
  void require('./self-update').checkForUpdate({ log, busy: posting.status?.state === 'uploading' || isBusy(posting.status) }).catch(() => {});
}

// A bot that is running but frozen on one job (bot/stuck.js): end it, and the checks above start
// it again once it is down. Written down for the alert email (bot/alerts.js).
const stuckWatch = createStuckWatch();
async function restartStuckBots(postingStatus, ratesStatus) {
  const bots = [
    ['bot', 'The upload bot', postingStatus],
    ['helper', 'The helper bot', readHelperStatus()],
    ['removal', 'The removal bot', readRemovalStatus()],
    ['rates', 'The rate worker', ratesStatus],
    ['refresh', 'The refresh bot', readRefreshStatus()],
    ['chatbot', 'The Google Chat bot', readChatConfig().enabled ? readChatStatus() : null, isChatBusy]
  ];
  for (const [key, label, status, busy] of bots) {
    const stuck = stuckWatch(key, status, Date.now(), busy);
    if (!stuck) continue;
    log(`${label} has shown "${stuck.message}" for ${stuck.minutes} minutes - it looks stuck. Restarting it.`);
    recordStuckRestart({ label, message: stuck.message, minutes: stuck.minutes });
    if (!(await killTree(stuck.pid))) log(`${label} could not be stopped (process ${stuck.pid}); it is tried again later.`);
  }
}

log('Watchdog on. Keeping the TMS, posting, helper, removal, rate, refresh workers and email bot running.');
// The update check lives in this process (bot/self-update.js), so a change to it only counts once the
// watchdog itself restarts (12/14: the one-minute check was installed, but the running watchdog kept the
// old 30-minute one). new-pc/update.ps1 now restarts the watchdog when self-update.js changes too.
log(`It looks for a TMS update on GitHub every ${Math.round(require('./self-update').CHECK_EVERY_MS / 1000)} seconds.`);
log('Close this window to turn the watchdog off.');

// At sign-in the TMS is usually not running yet: start it right away instead of
// waiting out RESTART_AFTER_MS, so the TMS window opens without "refused to connect".
(async () => {
  if (!(await answers(TMS_URL))) {
    lastLaunch.tms = Date.now();
    log('The TMS server is not running - starting it now.');
    launchTms();
  }
  void check().catch(error => log(`Check failed: ${error.message}`));
})();
// A locked or half-written file must not end the watchdog (review 2026-11-30).
setInterval(() => { check().catch(error => log(`Check failed: ${error.message}`)); }, CHECK_MS);
