// Teammates' rate-raise worker (Daniel 2026-11-28). Their posting bot (upload.js, launcher sets
// TEAM_AUTO_UPDATE=1) keeps rates.js --sweep-only running next to it: every 15 minutes it checks
// the teammate's own live PARA/RXO postings against other agencies on the same lane and pickup
// day and raises when outbid (+$25), like Daniel's rate worker. It uses its own browser window
// (sign in to Landstar there once) so posting never waits on it. Restarted a minute after it stops.
const { spawn } = require('child_process');
const path = require('path');

const RESTART_AFTER_MS = 60 * 1000;
let child = null;
let nextStartAt = 0;

function keepTeamRateWorker(now = Date.now(), { spawnWorker } = {}) {
  if (child || now < nextStartAt) return false;
  // --assist (2026-12-07): it also rate-checks waiting exports from the back of the list while the
  // posting bot uploads the front, so big exports post about twice as fast (rate-work.js).
  child = (spawnWorker || (() => spawn(process.execPath, [path.join(__dirname, 'rates.js'), '--assist'], { cwd: __dirname, stdio: 'ignore' })))();
  const restartLater = () => { child = null; nextStartAt = Date.now() + RESTART_AFTER_MS; };
  child.on('exit', restartLater);
  child.on('error', restartLater);
  return true;
}

function stopTeamRateWorker() {
  if (!child) return;
  try { child.kill(); } catch { /* already gone */ }
  child = null;
}

process.on('exit', stopTeamRateWorker);

module.exports = { keepTeamRateWorker, stopTeamRateWorker };
