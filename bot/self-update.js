// Daniel's own computer updates itself (Daniel 2026-12-05, step 6: teammates' bots already do;
// his still needed a double-click on "Update Landstar TMS"). The watchdog asks every minute (12/14:
// "Auto-update"; it was every 30 minutes, so he still ran the update by hand about ten times a day);
// when GitHub has newer code it runs that same updater (new-pc/update.ps1: download, install
// packages, restart the bots and the TMS server only when their files changed).
// It never updates when:
//   - this computer has changes of its own (edited files or its own commits): someone may be
//     working on the code here; the watchdog says so and "Update Landstar TMS" still works,
//   - this copy is not on the main branch,
//   - the upload bot is uploading or busy on a job (it waits and asks again in 2 minutes),
//   - bot/no-auto-update.txt exists (an empty file turns this off on this computer).
// Tested in self-update.test.js.
const fs = require('fs');
const path = require('path');
const { execFile, spawn } = require('child_process');

const ROOT = process.env.SELF_UPDATE_ROOT || path.resolve(__dirname, '..'); // tests use a scratch copy
const OFF_FILE = path.join(__dirname, 'no-auto-update.txt');
const UPDATER = path.join(ROOT, 'new-pc', 'update.ps1');
const CHECK_EVERY_MS = 60 * 1000;
const BUSY_RETRY_MS = 60 * 1000;
const ERROR_RETRY_MS = 5 * 60 * 1000; // GitHub not reachable: not every minute

// What to do: { action: 'none' | 'skip' | 'wait' | 'update', reason } (pure, for the tests).
function planUpdate({ off, branch, behind, ahead, dirty, busy }) {
  if (off) return { action: 'none', reason: 'turned off on this computer (bot/no-auto-update.txt)' };
  if (!behind) return { action: 'none', reason: 'up to date' };
  if (branch !== 'main') return { action: 'skip', reason: `this copy is on the "${branch}" branch, not main` };
  if (ahead) return { action: 'skip', reason: `this computer has ${ahead} commit(s) of its own` };
  if (dirty) return { action: 'skip', reason: 'files were changed on this computer' };
  if (busy) return { action: 'wait', reason: 'the upload bot is busy' };
  return { action: 'update', reason: `${behind} new change(s) on GitHub` };
}

function gitCommand() {
  const installed = 'C:\\Program Files\\Git\\cmd\\git.exe';
  return process.platform === 'win32' && fs.existsSync(installed) ? installed : 'git';
}
const git = args => new Promise((resolve, reject) => {
  execFile(gitCommand(), args, { cwd: ROOT, windowsHide: true, timeout: 120000 }, (error, stdout) => (error ? reject(error) : resolve(String(stdout).trim())));
});

let nextCheckAt = Date.now() + 2 * 60 * 1000; // not right at start-up
let running = false;
let lastSkipReason = '';
let lastError = '';

// One pass (the watchdog calls it every 10 seconds; it works at most every minute).
async function checkForUpdate({ log = console.log, busy = false, now = Date.now(), runUpdater = startUpdater } = {}) {
  if (running || now < nextCheckAt) return null;
  running = true;
  nextCheckAt = now + CHECK_EVERY_MS;
  try {
    const off = fs.existsSync(OFF_FILE);
    let facts = { off };
    if (!off) {
      await git(['fetch', '--quiet', 'origin', 'main']);
      facts = {
        off,
        branch: await git(['rev-parse', '--abbrev-ref', 'HEAD']),
        behind: Number(await git(['rev-list', '--count', 'HEAD..origin/main'])) || 0,
        ahead: Number(await git(['rev-list', '--count', 'origin/main..HEAD'])) || 0,
        dirty: Boolean(await git(['status', '--porcelain', '--untracked-files=no'])),
        busy
      };
    }
    lastError = '';
    const plan = planUpdate(facts);
    if (plan.action === 'skip' && plan.reason !== lastSkipReason) {
      log(`A TMS update is on GitHub, but it is not installed by itself: ${plan.reason}. Double-click "Update Landstar TMS" when ready.`);
    }
    lastSkipReason = plan.action === 'skip' ? plan.reason : '';
    if (plan.action === 'wait') nextCheckAt = now + BUSY_RETRY_MS;
    if (plan.action === 'update') {
      log(`Installing a TMS update (${plan.reason}). The bots and TMS server restart if their files changed.`);
      runUpdater();
    }
    return plan;
  } catch (error) {
    nextCheckAt = now + ERROR_RETRY_MS;
    if (lastError !== error.message) log(`Could not check for a TMS update (tried again every 5 minutes): ${error.message}`);
    lastError = error.message;
    return null;
  } finally {
    running = false;
  }
}

// In its own minimized window: the updater may restart this watchdog too.
function startUpdater() {
  const child = spawn('cmd.exe', ['/c', `start "Landstar update" /min powershell -NoProfile -ExecutionPolicy Bypass -File "${UPDATER}"`], {
    cwd: ROOT, detached: true, stdio: 'ignore', windowsVerbatimArguments: true
  });
  child.on('error', () => {});
  child.unref();
}

module.exports = { planUpdate, checkForUpdate, OFF_FILE, CHECK_EVERY_MS };
