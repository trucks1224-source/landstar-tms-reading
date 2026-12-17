require('./file-log')('refresh'); // also writes this bot's output to bot/logs
// Refresh bot: keeps AMERI 18347- ATZ (every 5 min) and hazmat (every 30 min) postings fresh on
// DAT by pausing and unpausing them on Landstar (pause-refresh.js). Its own browser and sign-in,
// so the rate worker stays free for rate checks (Daniel, 2026-11-25). The watchdog keeps it running.
process.env.BOT_ROLE = 'refresh';

const path = require('path');
const { chromium } = require('playwright');
const { setStatus, readRefreshStatus } = require('./status-server');
const { openBoard } = require('./rate-check');
const { runPauseRefresh } = require('./pause-refresh');
const { readBotControl } = require('./local-bot-control');

const CHECK_MS = 60 * 1000; // looks for due postings once a minute
// Board rate check (Daniel 2026-12-16, its own bot): rounds back to back, with a short rest after a full round.
const { checkHazmatRates } = require('./hazmat-watch');
const { claimRateWatch } = require('./rate-watch-owner');
const SWEEP_REST_MS = 2 * 60 * 1000;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const previous = readRefreshStatus();
  if (previous.pid && previous.state !== 'off' && previous.pid !== process.pid) {
    try {
      process.kill(previous.pid, 0);
      throw new Error('The refresh bot is already running.');
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  }
  setStatus('starting', 'Opening refresh bot');
  let context;
  let closed = false;
  let problem = '';
  let lastAmeriAt = 0;
  let sweepRestAt = 0;
  const sweepProgress = { done: new Set() };
  const heartbeat = setInterval(() => {
    const status = readRefreshStatus();
    setStatus(status.state === 'off' ? 'logged-in' : status.state, status.message);
  }, 10000);
  try {
    context = await require('./shared-browser').launchBotContext(chromium, path.join(__dirname, 'browser-profile-refresh'), {
      headless: false, viewport: null, args: ['--start-maximized', ...require('./light-browser').lightBrowserArgs()]
    });
    context.on('close', () => { closed = true; });
    process.once('SIGINT', () => { closed = true; void context.close(); });
    process.once('SIGTERM', () => { closed = true; void context.close(); });
    await openBoard(context);
    console.log('Refresh bot signed in. Pausing and unpausing AMERI postings (every 5 min).');
    while (!closed) {
      try {
        if (!readBotControl()) {
          setStatus('logged-in', 'Local bots paused');
          await sleep(10000);
          continue;
        }
        // AMERI first, always (Daniel 2026-12-16): the pause/unpause pass runs before anything else, every minute.
        setStatus('working', 'Refreshing AMERI postings (pause/unpause)');
        const result = await runPauseRefresh(context);
        lastAmeriAt = Date.now();
        problem = result.problems.join(' ');
        if (problem) console.error(`Needs attention: ${problem}`);
        // Then the board rate check in this bot's own window (bot/rate-watch-owner.js): it never stops for exports, only
        // for the next AMERI pass (after a minute), and carries on where it stopped.
        claimRateWatch();
        if (Date.now() >= sweepRestAt) {
          setStatus('working', `Checking other agents' rates on your postings${sweepProgress.done.size ? ` (${sweepProgress.done.size} checked this round)` : ''}`);
          try {
            const raises = await checkHazmatRates(context, { apply: true, progress: sweepProgress, shouldYield: () => { claimRateWatch(); return Date.now() - lastAmeriAt >= CHECK_MS; } });
            if (!raises.yielded) sweepRestAt = Date.now() + SWEEP_REST_MS;
          } catch (error) {
            if (closed) break;
            console.error('Board rate check failed; it carries on after the next AMERI pass:', error.message);
            sweepRestAt = Date.now() + CHECK_MS; // not again at once: a minute later, after the next AMERI pass
          }
        }
        setStatus(problem ? 'blocked' : 'logged-in', problem
          ? `Needs attention: ${problem}`
          : `Waiting · last pass ${new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}${result.refreshed ? ` (${result.refreshed} refreshed)` : ''}`);
        if (Date.now() < sweepRestAt) { await sleep(Math.max(0, CHECK_MS - (Date.now() - lastAmeriAt))); continue; }
        continue;
      } catch (error) {
        if (closed) break;
        console.error('Refresh pass failed; it runs again in a minute:', error.message);
        setStatus('blocked', `Refresh pass failed: ${error.message}`);
      }
      await sleep(CHECK_MS);
    }
  } finally {
    clearInterval(heartbeat);
    if (context) await context.close().catch(() => {});
    setStatus('off', 'Refresh bot is off');
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error('Refresh bot failed:', error.message);
    if (readRefreshStatus().pid === process.pid) setStatus('off', `Refresh bot stopped: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { main };
