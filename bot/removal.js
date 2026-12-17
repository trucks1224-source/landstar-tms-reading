require('./file-log')('removal'); // also writes this bot's output to bot/logs
// Dedicated worker for the TMS-approved missing-load removal queue.
process.env.BOT_ROLE = 'removal';

const path = require('path');
const { chromium } = require('playwright');
const { readQueue, setStatus, readRemovalStatus, reportErrorDraft } = require('./status-server');
const { cleanErrorDrafts } = require('./error-drafts');
// Bulk Postings error drafts are checked this often (error-drafts.js).
const ERROR_DRAFT_CHECK_MS = 5 * 60 * 1000;
const { openBoard } = require('./rate-check');
const { processUnpostQueue } = require('./unpost');
const { readBotControl } = require('./local-bot-control');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const previous = readRemovalStatus();
  if (previous.pid && previous.state !== 'off') {
    try {
      process.kill(previous.pid, 0);
      throw new Error('The removal bot is already running.');
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  }
  setStatus('starting', 'Opening removal bot');
  let context;
  let closed = false;
  // A status file OneDrive holds locked must not end the removal bot (review 2026-11-30).
  const heartbeat = setInterval(() => {
    try {
      const status = readRemovalStatus();
      setStatus(status.state, status.message);
    } catch { /* next beat */ }
  }, 10000);
  try {
    context = await require('./shared-browser').launchBotContext(chromium, path.join(__dirname, 'browser-profile-removal'), {
      headless: false, viewport: null, args: ['--start-maximized', ...require('./light-browser').lightBrowserArgs()]
    });
    context.on('close', () => { closed = true; });
    process.once('SIGINT', () => { closed = true; void context.close(); });
    await openBoard(context);
    console.log('Removal bot signed in. Processing the removal queue and Bulk Postings error drafts.');
    let errorDraftsDueAt = Date.now() + 60 * 1000;
    // Live board snapshot for the TMS (bot/board-snapshot.js): the first one a minute after start.
    let boardSnapshotDueAt = Date.now() + 60 * 1000;
    // Teammates have no refresh bot: their removal bot pauses and unpauses their AMERI postings every
    // 10 minutes (5 until 2026-12-08) so they show fresh on DAT (bot/pause-refresh.js; Daniel 2026-12-04, Jorge's ATZ loads).
    // Their posting bot starts this bot with TEAM_AUTO_UPDATE=1 (bot/team-removal.js).
    const teammateRefresh = process.env.TEAM_AUTO_UPDATE === '1';
    let pauseRefreshDueAt = Date.now() + 60 * 1000;
    // The last AMERI refresh pass, shown in the bot's status (and a teammate's cloud report) so
    // Daniel can see it working (2026-12-07: "ATZ loads are not pausing or unpausing").
    let pauseNote = '';
    const stamp = () => new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    while (!closed) {
      try {
        if (!readBotControl()) {
          setStatus('logged-in', 'Local bots paused');
          await sleep(10000);
          continue;
        }
        // Nightly reset (bot/nightly-rxo.js, Daniel 12/16): at 7 PM, once a day, every posting comes off except AMERI and ⭐ Needs capacity loads.
        try {
          const nightly = require('./nightly-rxo');
          if (nightly.nightlyClearDue()) {
            const asked = require('./mass-unpost').requestMassUnpost('NIGHTLY');
            if (asked.queued) {
              nightly.markNightlyClear();
              console.log('Nightly reset: every load except AMERI and Needs-capacity loads comes off Landstar now; the morning lists post fresh.');
            }
          }
        } catch (error) { console.error('Nightly RXO reset could not start:', error.message); }
        // TMS "Mass unpost" button (bot/mass-unpost.js).
        if (require('./mass-unpost').readMassUnpost().pending) {
          setStatus('working', 'Mass unpost: taking the loads off the board');
          await require('./mass-unpost').runPendingMassUnpost(context, console.log);
        }
        // Only loads whose turn it is (a load not found waits 5 minutes before the next look, bot/unpost.js).
        const count = require('./unpost').dueQueue(readQueue()).length;
        if (count) {
          setStatus('working', `Removing ${count} queued load(s)`);
          await processUnpostQueue(context);
        }
        if (teammateRefresh && Date.now() >= pauseRefreshDueAt) {
          pauseRefreshDueAt = Date.now() + 60 * 1000; // checks every minute; each posting is due every 5
          setStatus('working', 'Refreshing AMERI postings on DAT (pause/unpause)');
          try {
            const refreshed = await require('./pause-refresh').runPauseRefresh(context, { log: console.log });
            (refreshed?.problems || []).forEach(problem => console.error(`  ! ${problem}`));
            const problems = refreshed?.problems || [];
            pauseNote = `AMERI refresh ${stamp()}: ${refreshed?.refreshed || 0} paused/unpaused${refreshed?.ameriPosted !== undefined ? `, ${refreshed.ameriPosted} AMERI posting(s) found` : ''}${refreshed?.counts ? ` (${refreshed.counts.ameriFiles} AMERI file(s), ${refreshed.counts.ameriLoads} load(s) in them; ${refreshed.counts.ownPostings} own posting(s), ${refreshed.counts.colonyPostings} from Colony)` : ''}${problems.length ? `, problem: ${problems[0]}` : ''}`;
          } catch (error) {
            console.error('AMERI pause refresh failed; it runs again in a minute:', error.message);
            pauseNote = `AMERI refresh ${stamp()} failed: ${error.message}`;
          }
        }
        if (Date.now() >= errorDraftsDueAt) {
          errorDraftsDueAt = Date.now() + ERROR_DRAFT_CHECK_MS;
          setStatus('working', 'Checking Bulk Postings errors and stuck drafts');
          try {
            await cleanErrorDrafts(context, { apply: true, report: reportErrorDraft });
          } catch (error) {
            console.error('Bulk Postings error check failed; it runs again in 5 minutes:', error.message);
          }
        }
        // Why did these postings leave the board? (bot/repost-check.js; the TMS reposts canceled/expired ones)
        try {
          await require('./repost-check').runRepostCheck(context, console.log);
        } catch (error) {
          console.error('Repost check failed; it runs again shortly:', error.message);
        }
        if (Date.now() >= boardSnapshotDueAt && !readQueue().length) {
          const { BOARD_SNAPSHOT_MS, takeBoardSnapshot } = require('./board-snapshot');
          boardSnapshotDueAt = Date.now() + BOARD_SNAPSHOT_MS;
          setStatus('working', 'Reading the live Landstar board for the TMS');
          try {
            await takeBoardSnapshot(context, console.log);
          } catch (error) {
            console.error('Board snapshot failed; it runs again in 10 minutes:', error.message);
          }
        }
        setStatus('logged-in', pauseNote ? `Waiting for queued removals · ${pauseNote}` : 'Waiting for queued removals');
      } catch (error) {
        if (closed) break;
        console.error('Removal failed; queued loads will be retried:', error.message);
        setStatus('working', `Retrying removals: ${error.message}`);
      }
      await sleep(10000);
    }
  } finally {
    clearInterval(heartbeat);
    if (context) await context.close();
    setStatus('off', 'Removal bot is off');
  }
}

if (require.main === module) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
