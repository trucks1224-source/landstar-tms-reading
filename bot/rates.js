require('./file-log')('rates'); // also writes this bot's output to bot/logs
process.env.BOT_ROLE = 'rates';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { chromium } = require('playwright');
const { setStatus, readRatesStatus, readHelperStatus, dueAssignQueue } = require('./status-server');
const { openBoard, checkFiles } = require('./rate-check');
const { checkHazmatRates } = require('./hazmat-watch');
const { pendingRateFiles, assistRateFiles, prepareRateFile, dedicatedRatesReady, nextRateTask, SWEEP_TURN_MIN_MS } = require('./rate-work');
const { readBotControl } = require('./local-bot-control');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const sourceFolder = process.argv.slice(2).find(arg => !arg.startsWith('--')) || path.join(os.homedir(), 'Downloads');
const hazmatEnabled = !process.argv.includes('--no-hazmat-watch');
const HAZMAT_INTERVAL_MS = 15 * 60 * 1000; // PARA/RXO board-rate sweep every 15 minutes (Daniel, 2026-11-20)
// Pause/unpause refresh (pause-refresh.js) runs in its own refresh bot (refresh-bot.js) so the
// rate worker stays free; --pause-refresh runs it here instead (once a minute, between exports).
const { runPauseRefresh } = require('./pause-refresh');
const pauseRefreshEnabled = process.argv.includes('--pause-refresh');
// Teammates (bot/team-rates.js): only the 15-minute live-posting sweep. Their posting bot does its
// own upload-time rate check, so this never prepares exports or waits for a helper bot.
const sweepOnly = process.argv.includes('--sweep-only');
// Teammates since 2026-12-07 (--assist, Daniel: "ANP exports are going really slow"): the sweep plus
// rate-checking waiting exports from the back of the list while their posting bot uploads the front
// (rate-work.js assistRateFiles). Their posting bot still checks its own files; no helper to wait for.
const assist = process.argv.includes('--assist');
const waitingFiles = folder => (sweepOnly ? [] : assist ? assistRateFiles(folder) : pendingRateFiles(folder));
const PAUSE_REFRESH_CHECK_MS = 60 * 1000;

async function main() {
  // The profile is an exclusive browser lock as well as a separate sign-in.
  // Launch it before publishing status, so a duplicate launch cannot replace the owner's light.
  fs.mkdirSync(sourceFolder, { recursive: true });
  const context = await require('./shared-browser').launchBotContext(chromium, path.join(__dirname, 'browser-profile-rates'), {
    headless: false, viewport: null, args: ['--start-maximized', ...require('./light-browser').lightBrowserArgs()]
  });
  let closed = false;
  context.on('close', () => { closed = true; });
  const stop = () => { closed = true; void context.close(); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  setStatus('starting', 'Opening rate worker');
  const heartbeat = setInterval(() => {
    const status = readRatesStatus();
    setStatus(status.state, status.message);
  }, 10000);
  try {
    await openBoard(context);
    let hazmatDueAt = Date.now() + 2 * 60 * 1000;
    // Where the board-rate pass stopped when it made way for new exports (see checkHazmatRates).
    const sweepProgress = { done: new Set() };
    let lastTask = '';
    let lastActivity = Date.now();
    let hazmatError = '';
    let pauseRefreshDueAt = Date.now() + 60 * 1000;
    let pauseRefreshError = '';
    // Posting help (Daniel 2026-12-10: "make my exports go faster"): with nothing left to check, the
    // rate worker posts checked files from the back of a long list, like the helper (helper-upload.js).
    // If its window cannot post (not signed in to Bulk Postings), it stops trying for a while.
    const postingHelp = require('./helper-upload');
    const mayPost = !sweepOnly && !assist;
    // Book Load first (Daniel 2026-12-14: "can we make booking trucks a priority, sometimes we got to get
    // these trucks rolling right away"): on a teammate's computer (assist mode) this worker has its own
    // signed-in Landstar window, so it puts the truck on a booked load at once instead of waiting for the
    // posting bot to finish its upload. assign.js lets only one bot at a time work the queue.
    const mayAssign = mayPost || assist;
    let postingRetryAt = 0;
    // Exports back to back (Daniel 2026-12-15, rate-work.js nextRateTask): whether the last file could
    // not be prepared, since when files have been prepared without a break, and whether another file
    // is waiting right now (then the next one starts at once instead of after the 5-second pause).
    let exportStuck = false;
    let exportRunSince = 0;
    let moreToPrepare = false;
    let preparing = false;
    const report = (state, message) => setStatus(hazmatError && state === 'logged-in' ? 'blocked' : state,
      hazmatError ? `${message}. Hazmat check needs attention: ${hazmatError}` : message);
    while (!closed) {
      moreToPrepare = false;
      preparing = false;
      try {
        if (!readBotControl()) {
          setStatus('logged-in', 'Local bots paused');
          await sleep(5000);
          continue;
        }
        if (!sweepOnly && !assist) {
          const response = await fetch('http://127.0.0.1:47615/status', { signal: AbortSignal.timeout(10000) });
          if (!response.ok || !dedicatedRatesReady(await response.json())) {
            setStatus('blocked', 'Waiting for posting and helper workers to restart in dedicated-rate mode');
            await sleep(5000);
            continue;
          }
        }
        const files = waitingFiles(sourceFolder);
        if (!files.length) { exportRunSince = 0; exportStuck = false; }
        // New exports go first: the board-rate sweep can take 15+ minutes. Overdue, it takes a turn
        // only when the exports are stuck or have run 15 minutes without a break (rate-work.js).
        // The refresh bot runs the board rate check in its own window while it is up (bot/rate-watch-owner.js, 12/16);
        // teammates' rate workers always run their own.
        const sweepHere = hazmatEnabled && (sweepOnly || assist || !require('./rate-watch-owner').refreshBotHasRateWatch());
        const task = nextRateTask({ files: files.length, hazmatEnabled: sweepHere, hazmatDueAt, intervalMs: HAZMAT_INTERVAL_MS, lastTask, exportStuck, exportRunSince });
        lastTask = task;
        const hazmatOverdue = task === 'sweep-overdue';
        // A booked truck waits for nobody (Daniel 2026-12-10: Book Load on #24943649 took 10 minutes
        // while the helper sat on a slow upload): when the helper is busy with something else, the rate
        // worker assigns it. Only one bot at a time can (assign.js claims the queue).
        const helper = readHelperStatus();
        const helperBusy = helper.state === 'working' && !/assign/i.test(String(helper.message || ''));
        if (mayAssign && (assist || helperBusy) && dueAssignQueue().length && !require('./update-hold').updateHoldActive()) {
          setStatus('working', 'Assigning capacity');
          try {
            const assigned = await require('./assign').processAssignQueue(context, { log: line => console.log(line) });
            if (assigned) console.log(`[${new Date().toLocaleTimeString()}] Assigned ${assigned} booked load(s) ${assist ? 'right away (Book Load comes first)' : 'while the helper was busy'}.`);
          } catch (error) {
            if (closed) break;
            console.error(`Assigning capacity failed: ${error.message}`);
          }
          report('logged-in', 'Waiting for exports to rate-check');
          lastActivity = Date.now();
        // Never starts a file while "Update Landstar TMS" waits to restart the bots (bot/update-hold.js).
        } else if (mayPost && !files.length && !hazmatOverdue && Date.now() >= postingRetryAt && !require('./update-hold').updateHoldActive()
          && postingHelp.postingHelpWanted(sourceFolder)) {
          setStatus('working', 'Posting an export file');
          try {
            const line = await postingHelp.uploadForPostingBot(context, text => console.log(text), sourceFolder, { who: 'rate worker' });
            if (line) console.log(`[${new Date().toLocaleTimeString()}] ${line}`);
          } catch (error) {
            if (closed) break;
            // Not signed in to Bulk Postings: 30 minutes. A Landstar error (12/10: "HTTP 500" on its bulk
            // check): 5 minutes, so one bad answer does not keep it out of a long export.
            const signedOut = /did not finish loading|sign/i.test(error.message);
            const pauseMinutes = signedOut ? 30 : 5;
            postingRetryAt = Date.now() + pauseMinutes * 60 * 1000;
            console.error(`Posting help paused for ${pauseMinutes} minutes: ${error.message}`);
          }
          report('logged-in', 'Waiting for exports to rate-check');
          lastActivity = Date.now();
        } else if (task === 'sweep' || hazmatOverdue) {
          setStatus('working', 'Checking PARA and RXO board rates (hazmat first)');
          try {
            // Always makes way for new exports (overdue or not): the pass keeps its place in
            // sweepProgress and carries on after them (Daniel 2026-12-02: exports were stuck an hour).
            // An overdue turn (exports stuck, or 15 minutes of exports in a row) works at least
            // SWEEP_TURN_MIN_MS first, so it is worth opening the board for; a booked truck never waits.
            const turnStartedAt = Date.now();
            const minTurnMs = hazmatOverdue ? SWEEP_TURN_MIN_MS : 0;
            exportRunSince = 0;
            const raises = await checkHazmatRates(context, {
              apply: true,
              progress: sweepProgress,
              shouldYield: sweepOnly ? undefined : () => (mayAssign && dueAssignQueue().length > 0)
                || (Date.now() - turnStartedAt >= minTurnMs && (waitingFiles(sourceFolder).length > 0
                  || (mayPost && Date.now() >= postingRetryAt && postingHelp.postingHelpWanted(sourceFolder))))
            });
            // Interrupted for new exports: it stays due (same due time, so the overdue limit still
            // counts) and runs again as soon as they are prepared.
            if (!raises.yielded) hazmatDueAt = Date.now() + HAZMAT_INTERVAL_MS;
            hazmatError = '';
          } catch (error) {
            if (closed) break;
            hazmatDueAt = Date.now() + HAZMAT_INTERVAL_MS;
            hazmatError = error.message;
            console.error('Board rate check failed; export preparation will continue:', error.message);
            report('logged-in', 'Export preparation can continue');
          }
          lastActivity = Date.now();
        } else if (files.length) {
          // The first waiting file another bot is not holding (12/15: a file the helper or the posting
          // bot has in hand no longer keeps the files behind it waiting).
          let result = { state: 'busy' };
          preparing = true;
          for (const file of files) {
            setStatus('working', `Preparing ${path.basename(file)}`);
            result = await prepareRateFile(file, {
              skippedFolder: path.join(sourceFolder, 'landstar-skipped-atz'),
              check: async target => {
                // The board was just loaded for the previous file: no need to reload it per file.
                const board = await openBoard(context, undefined, { reuse: true });
                return checkFiles(board, [target], { apply: true });
              }
            });
            if (['ready', 'skipped'].includes(result.state)) break;
          }
          report('logged-in', result.state === 'busy'
            ? 'Waiting for export ownership' : `${result.state === 'skipped' ? 'Skipped empty' : 'Prepared'} export; ${files.length - 1} remaining`);
          exportStuck = !['ready', 'skipped'].includes(result.state);
          if (!exportRunSince) exportRunSince = Date.now();
          moreToPrepare = !exportStuck && files.length > 1;
          lastActivity = Date.now();
        } else if (pauseRefreshEnabled && Date.now() >= pauseRefreshDueAt) {
          // AMERI every 5 min, hazmat every 10 min: pause + unpause so they show fresh on DAT.
          pauseRefreshDueAt = Date.now() + PAUSE_REFRESH_CHECK_MS;
          setStatus('working', 'Refreshing AMERI and hazmat postings (pause/unpause)');
          try {
            const result = await runPauseRefresh(context, { shouldYield: () => pendingRateFiles(sourceFolder).length > 0 || (mayAssign && dueAssignQueue().length > 0) });
            pauseRefreshError = result.problems.join(' ');
            if (result.problems.length) console.error(`Pause refresh needs attention: ${pauseRefreshError}`);
          } catch (error) {
            if (closed) break;
            pauseRefreshError = error.message;
            console.error('Pause refresh failed; export preparation will continue:', error.message);
          }
          report('logged-in', pauseRefreshError ? `Pause refresh needs attention: ${pauseRefreshError}` : 'Waiting for exports to rate-check');
          lastActivity = Date.now();
        } else {
          if (Date.now() - lastActivity >= 15 * 60 * 1000) {
            await openBoard(context);
            lastActivity = Date.now();
          }
          report('logged-in', 'Waiting for exports to rate-check');
        }
      } catch (error) {
        if (closed) break;
        console.error('Rate worker blocked:', error.message);
        setStatus('blocked', `Rate preparation paused: ${error.message}`);
        // A file that could not be prepared counts as stuck: an overdue sweep may take its turn.
        if (preparing) exportStuck = true;
        // An unprepared file is never handed to posting, even when rate lookup fails.
        await sleep(30000);
      }
      // The next waiting file starts at once (12/15: the 5-second pause was a third of each file's time).
      if (!closed) await sleep(moreToPrepare ? 500 : 5000);
    }
  } finally {
    clearInterval(heartbeat);
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    await context.close();
    setStatus('off', 'Rate worker is off');
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error('Rate worker failed:', error.message);
    if (readRatesStatus().pid === process.pid) setStatus('off', `Rate worker stopped: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { main };
