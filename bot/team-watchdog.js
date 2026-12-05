// Teammates' watchdog (Daniel 2026-11-28: "give teammates the auto-restart watchdog"). A teammate's
// "Start Landstar Bot" runs upload.js with TEAM_AUTO_UPDATE=1; upload.js then hands over to this
// supervisor, which runs the real posting bot as a child and:
//   - restarts it when it crashes (Daniel's own bots have bot/watchdog.js for this),
//   - restarts it when it stops answering (its status address, 47615, silent for 3 minutes),
//   - restarts it when it is stuck on one job (the same busy status for an hour, bot/stuck.js),
//   - passes an update restart (exit 75) back to the launcher, which updates and starts again,
//   - stops when the bot is turned off on purpose (exit 0).
// Closing the black bot window still turns everything off. Tested in team-watchdog.test.js.
const { spawn } = require('child_process');
const path = require('path');
const { createStuckWatch, killTree } = require('./stuck');

const RESTART_DELAY_MS = 20 * 1000;
const HUNG_AFTER_MS = 3 * 60 * 1000;
const CHECK_MS = 30 * 1000;
const START_GRACE_MS = 3 * 60 * 1000; // a fresh bot may sit on the Landstar login for a while
const CRASH_WINDOW_MS = 10 * 60 * 1000;
const CRASHES_BEFORE_PAUSE = 5;
const PAUSE_AFTER_CRASHES_MS = 5 * 60 * 1000;

const shouldSupervise = (env = process.env, argv = process.argv) =>
  env.TEAM_AUTO_UPDATE === '1' && env.TEAM_SUPERVISED !== '1' && argv.includes('--watch');

// What to do after the bot exits: { action: 'exit', code } or { action: 'restart', delayMs }.
function afterExit(code, crashes, now = Date.now()) {
  if (code === 0) return { action: 'exit', code: 0 };
  if (code === 75) return { action: 'exit', code: 75 };
  const recent = crashes.filter(at => now - at < CRASH_WINDOW_MS);
  return { action: 'restart', delayMs: recent.length >= CRASHES_BEFORE_PAUSE ? PAUSE_AFTER_CRASHES_MS : RESTART_DELAY_MS };
}

const time = () => new Date().toLocaleTimeString();

function supervise(args = process.argv.slice(2), { spawnBot, fetchStatus, exit = code => process.exit(code), log = console.log } = {}) {
  const startBot = spawnBot || (() => spawn(process.execPath, [path.join(__dirname, 'upload.js'), ...args], {
    cwd: __dirname, stdio: 'inherit', env: { ...process.env, TEAM_SUPERVISED: '1' }
  }));
  // The bot's status ({ state, message }), true when it answered without one, false when silent.
  const ping = fetchStatus || (() => fetch('http://127.0.0.1:47615/status', { signal: AbortSignal.timeout(10000) })
    .then(response => (response.ok ? response.json().catch(() => true) : false)));
  const stuckWatch = createStuckWatch();
  const crashes = [];
  let child = null;
  let startedAt = 0;
  let lastAnswer = 0;
  let stopping = false;

  const launch = () => {
    child = startBot();
    startedAt = Date.now();
    lastAnswer = Date.now();
    child.on('exit', code => {
      child = null;
      if (stopping) return;
      const next = afterExit(code, crashes);
      if (next.action === 'exit') { exit(next.code); return; }
      crashes.push(Date.now());
      log(`\n[${time()}] The Landstar bot stopped unexpectedly (code ${code}). Starting it again in ${Math.round(next.delayMs / 1000)} seconds...`);
      setTimeout(() => { if (!stopping) launch(); }, next.delayMs);
    });
  };

  const timer = setInterval(async () => {
    if (!child || Date.now() - startedAt < START_GRACE_MS) return;
    const answered = await ping().catch(() => false);
    if (answered) {
      lastAnswer = Date.now();
      const status = typeof answered === 'object' ? answered : null;
      const stuck = status && child ? stuckWatch('bot', { ...status, pid: child.pid }, Date.now()) : null;
      if (stuck) {
        log(`\n[${time()}] The Landstar bot has shown "${stuck.message}" for ${stuck.minutes} minutes - it looks stuck. Restarting it...`);
        void killTree(child.pid).then(ok => { if (!ok && child) child.kill(); });
      }
      return;
    }
    if (Date.now() - lastAnswer >= HUNG_AFTER_MS && child) {
      log(`\n[${time()}] The Landstar bot stopped answering for 3 minutes. Restarting it...`);
      child.kill();
    }
  }, CHECK_MS);

  const stop = () => { stopping = true; clearInterval(timer); if (child) child.kill(); };
  process.once('SIGINT', () => { stop(); exit(0); });
  process.once('SIGTERM', () => { stop(); exit(0); });
  log(`[${time()}] Watchdog on: the Landstar bot restarts by itself if it crashes or freezes.`);
  launch();
  return { stop, get child() { return child; } };
}

module.exports = { shouldSupervise, afterExit, supervise, RESTART_DELAY_MS, PAUSE_AFTER_CRASHES_MS };
