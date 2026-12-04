// Teammates' removal bot (Daniel 2026-12-04: "every teammate should have a removing bot"). Their
// posting bot (upload.js, launcher sets TEAM_AUTO_UPDATE=1) keeps removal.js running next to it, the
// same way it keeps the rate worker (team-rates.js): it takes loads that dropped off a list off
// Landstar, runs "Remove all", and cleans Bulk Postings error drafts, so posting never waits on
// removals. It uses its own browser window (sign in to Landstar there once). Restarted a minute
// after it stops. While it runs, the posting bot leaves removals to it (status-server removalActive).
const { spawn } = require('child_process');
const path = require('path');

const RESTART_AFTER_MS = 60 * 1000;
let child = null;
let nextStartAt = 0;

function keepTeamRemovalBot(now = Date.now(), { spawnWorker } = {}) {
  if (child || now < nextStartAt) return false;
  child = (spawnWorker || (() => spawn(process.execPath, [path.join(__dirname, 'removal.js')], { cwd: __dirname, stdio: 'ignore' })))();
  const restartLater = () => { child = null; nextStartAt = Date.now() + RESTART_AFTER_MS; };
  child.on('exit', restartLater);
  child.on('error', restartLater);
  return true;
}

function stopTeamRemovalBot() {
  if (!child) return;
  try { child.kill(); } catch { /* already gone */ }
  child = null;
}

process.on('exit', stopTeamRemovalBot);

module.exports = { keepTeamRemovalBot, stopTeamRemovalBot };
