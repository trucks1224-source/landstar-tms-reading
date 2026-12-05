// Stuck bots (Daniel 2026-12-05: freightmover05's bot sat on "Rate-checking ..." for 3.5 hours and
// nothing restarted it). A bot that is running but frozen keeps answering with the same busy status,
// so the watchdog only saw "running". This notices a busy status that has not changed for STUCK_MS
// and restarts that bot (bot/watchdog.js on Daniel's computer, bot/team-watchdog.js on teammates').
// Waiting statuses ("Watching for exports", "Waiting ...", a Landstar sign-in) are never "stuck":
// a sign-in needs a person, and alerts.js tells Daniel about it. Tested in stuck.test.js.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

// The longest a single busy step may take before it counts as stuck. Generous on purpose: a big
// mass unpost or rate sweep can take a while, and a wrong restart costs more than a late one.
const STUCK_MS = 60 * 60 * 1000;
const BUSY_MESSAGE = /^(Rate-checking|Checking|Assigning|Removing|Filling|Opening Bulk|Reading|Preparing|Refreshing|Mass unpost)/i;

// A Landstar bot doing a job right now (its message stays the same until the step ends).
function isBusy(status) {
  if (!status) return false;
  if (status.state === 'working' || status.state === 'uploading') return true;
  return status.state === 'logged-in' && BUSY_MESSAGE.test(String(status.message || ''));
}

// The Google Chat bot's "running" message carries the time of its last check, so an unchanged
// message means it stopped checking.
const isChatBusy = status => status?.state === 'running';

// Remembers each bot's last status and since when; check() returns { key, pid, message, minutes }
// once a busy status has stayed the same for stuckMs (then not again until another stuckMs).
function createStuckWatch({ stuckMs = STUCK_MS } = {}) {
  const seen = {};
  return function check(key, status, now = Date.now(), busy = isBusy) {
    if (!status || status.state === 'off') { delete seen[key]; return null; }
    const previous = seen[key];
    const same = previous && previous.pid === status.pid && previous.state === status.state && previous.message === status.message;
    if (!same) { seen[key] = { pid: status.pid, state: status.state, message: status.message, since: now }; return null; }
    if (!busy(status) || now - previous.since < stuckMs) return null;
    const minutes = Math.round((now - previous.since) / 60000);
    previous.since = now;
    return { key, pid: status.pid, message: String(status.message || ''), minutes };
  };
}

// Ends the bot and the Chrome it opened (a Chrome left behind keeps its profile locked, and the
// restarted bot could not open it).
function killTree(pid, { platform = process.platform, run = execFile, kill = process.kill } = {}) {
  return new Promise(resolve => {
    if (!pid) return resolve(false);
    if (platform === 'win32') {
      run('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, error => resolve(!error));
      return;
    }
    try { kill(pid); resolve(true); } catch { resolve(false); }
  });
}

// Restarts are written down so alerts.js can email Daniel about them.
const EVENTS_FILE = process.env.STUCK_EVENTS_FILE || path.join(__dirname, 'stuck-restarts.json');
function readStuckRestarts(file = EVENTS_FILE) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
function recordStuckRestart(event, now = Date.now(), file = EVENTS_FILE) {
  const events = readStuckRestarts(file).filter(item => now - Number(item.at || 0) < 24 * 60 * 60 * 1000).slice(-19);
  events.push({ ...event, at: now });
  try {
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(events, null, 1));
    fs.renameSync(temp, file);
  } catch { /* the restart itself matters more than the note */ }
}

module.exports = { STUCK_MS, isBusy, isChatBusy, createStuckWatch, killTree, readStuckRestarts, recordStuckRestart };
