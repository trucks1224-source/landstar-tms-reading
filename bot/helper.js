require('./file-log')('helper'); // also writes this bot's output to bot/logs
// The helper bot: a second Landstar bot in its own browser window (its own profile, signed in
// once), so the main bot can keep uploading while this one handles:
//   - Assign Capacity for loads booked in the TMS (assign.js)
//   - Clarity checks for the tracking emails (clarity.js)
//   - MercuryGate for booked Paramount loads (mercurygate-job.js)
//   - long export lists: posts files from the back of the list (helper-upload.js) or rate-checks them
// The TMS still talks only to the main bot's address (127.0.0.1:47615); the two bots share the
// queue and result files in this folder, and the helper's light comes from helper-status.json.
// While the helper runs, the main bot leaves these tasks to it.
//
//   node helper.js      (or double-click "Start Helper Bot.bat"; close its browser window to stop)

process.env.BOT_ROLE = 'helper'; // before status-server is loaded: no server, own light

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { setStatus, readHelperStatus, dueAssignQueue, readTrackingWatch, readTrackingBills, reportTrackingResults, readMercuryGateQueue, reportDuplicateBills, HELPER_STATUS_FILE } = require('./status-server');
const { openBoard } = require('./rate-check');
const { readBotControl } = require('./local-bot-control');
const { updateHoldActive } = require('./update-hold');
const { processAssignQueue } = require('./assign');
const { checkTracking } = require('./clarity');
const { runNextMercuryGateJob, hasDueMercuryGateJob } = require('./mercurygate-job');
const { openMercuryGate, findRoutes } = require('./mercurygate');
const { checkFiles } = require('./rate-check');
const { isPrechecked, markPrechecked, isLockedByHelper, claim, release } = require('./prechecked');
const { hotFirst } = require('./export-order');
const helperUpload = require('./helper-upload');
const os = require('os');

// ---------- Helping with big exports ----------
// When idle, the helper rate-checks export files from the BACK of the list (the main bot
// uploads from the front), a few at a time; the main bot then uploads them without checking.
const DOWNLOADS = path.join(os.homedir(), 'Downloads');
const FILE_PATTERN = /^Landstar_Bulk_.*\.(xlsx|xls)$/i;
const HELP_BATCH = 3;
const HELP_MIN_WAITING = 6; // only when an export is big enough to be worth sharing

function filesToHelpWith() {
  let names = [];
  try { names = fs.readdirSync(DOWNLOADS).filter(name => FILE_PATTERN.test(name)); } catch { return []; }
  const files = names.map(name => path.join(DOWNLOADS, name)).filter(file => {
    try {
      const stat = fs.statSync(file);
      return stat.isFile() && stat.size > 0 && Date.now() - stat.mtimeMs > 5000;
    } catch { return false; }
  });
  // Same order as the rate bot (hazmat, then shortest exports first; bot/export-order.js): it takes the front, the helper the back.
  const ordered = hotFirst(files);
  if (ordered.length < HELP_MIN_WAITING) return [];
  // Leave the front of the list to the main bot.
  return ordered.slice(HELP_BATCH * 2).filter(file => !isPrechecked(file) && !isLockedByHelper(file)).slice(-HELP_BATCH);
}

async function helpWithExports(context, log) {
  const files = filesToHelpWith().filter(claim);
  if (!files.length) return false;
  try {
    log(`  Rate-checking ${files.length} file(s) for the main bot: ${files.map(file => path.basename(file)).join(', ')}`);
    const boardPage = await openBoard(context, () => {});
    const results = await checkFiles(boardPage, files, { apply: true, log: () => {} });
    const skippedFolder = path.join(DOWNLOADS, 'landstar-skipped-atz');
    for (const result of results) {
      if (result.remaining === 0 && result.skips && result.skips.length) {
        // Every load already posted by ATZ: not uploaded (same as the main bot does).
        fs.mkdirSync(skippedFolder, { recursive: true });
        fs.renameSync(result.filePath, path.join(skippedFolder, path.basename(result.filePath)));
        log(`  ${path.basename(result.filePath)}: every load is already posted by ATZ; not uploaded.`);
      } else {
        markPrechecked(result.filePath);
      }
    }
    return true;
  } finally {
    files.forEach(release);
  }
}

const PROFILE_DIR = path.join(__dirname, 'browser-profile-helper');
const LOOP_MS = 5000;
const HELPER_FAILING_ALERT_MS = 15 * 60 * 1000; // tasks failing this long = blocked (alert)
const TRACKING_CHECK_MS = 5 * 60 * 1000;
// A long export list waiting to be posted comes before the next Clarity pass and the duplicate check (Daniel
// 2026-12-15, "1 through 5": the helper sat in Clarity passes while checked files waited, so it almost never
// helped post). Clarity is never put off longer than this, so tracking emails keep going out.
const TRACKING_MAX_DELAY_MS = 20 * 60 * 1000;
const DUPLICATE_CHECK_MS = 30 * 60 * 1000;
// Tenders waiting on the carrier (bot/tender-status.js): their MercuryGate status every 10 minutes (Daniel 12/17).
const TENDER_CHECK_MS = 10 * 60 * 1000;
const KEEP_ALIVE_MS = 15 * 60 * 1000;
const timeNow = () => new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Same left screen as the main bot (the screen Daniel doesn't use), a little offset.
function leftScreen() {
  try {
    const out = require('child_process').execSync(
      'powershell -NoProfile -Command "Add-Type -AssemblyName System.Windows.Forms; '
      + '[System.Windows.Forms.Screen]::AllScreens | ForEach-Object { \'{0},{1}\' -f $_.Bounds.X,$_.Bounds.Y }"',
      { encoding: 'utf8', timeout: 15000, windowsHide: true }
    );
    const screens = out.trim().split(/\r?\n/).map(line => line.split(',').map(Number)).filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
    if (screens.length < 2) return null;
    const [x, y] = screens.sort((a, b) => a[0] - b[0])[0];
    return { x, y };
  } catch {
    return null;
  }
}

// A freight bill with more than one MercuryGate route tenders the BCO twice (it happened
// twice on 2026-11-09). Recent bills are checked every half hour; the TMS shows a banner.
async function checkDuplicateBills(context, log) {
  const bills = readTrackingBills().slice(0, 15);
  if (!bills.length) return;
  const page = await context.newPage();
  try {
    await openMercuryGate(page, log);
    const duplicates = [];
    for (const bill of bills) {
      const routes = await findRoutes(page, bill).catch(() => []);
      if (routes.length > 1) duplicates.push({ bill: String(bill), routes: routes.length, at: Date.now() });
    }
    reportDuplicateBills(duplicates);
    log(duplicates.length
      ? `  DUPLICATED freight bill(s): ${duplicates.map(item => `${item.bill} (${item.routes} routes)`).join(', ')}`
      : `  No duplicated freight bills (${bills.length} checked).`);
  } finally {
    await page.close().catch(() => {});
  }
}

async function launch() {
  const screen = leftScreen();
  const context = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false,
    viewport: null,
    args: [...(screen ? [`--window-position=${screen.x + 80},${screen.y + 80}`] : []), '--start-maximized', ...require('./light-browser').lightBrowserArgs()]
  });
  const page = context.pages()[0] || await context.newPage();
  let session = null;
  try {
    session = await context.newCDPSession(page);
    const { windowId } = await session.send('Browser.getWindowForTarget');
    await session.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'maximized' } });
  } catch { /* leave it as opened */ } finally {
    if (session) await session.detach().catch(() => {});
  }
  return context;
}

const off = () => {
  if (readHelperStatus().pid === process.pid) setStatus('off', 'Helper bot is off');
};

(async () => {
  console.log('Landstar HELPER bot: ON (Assign Capacity, Clarity; dispatch is manual)');
  console.log('Close its browser window to turn it off.\n');
  const context = await launch();
  setStatus('starting', 'Opening helper worker');
  const heartbeat = setInterval(() => {
    const status = readHelperStatus();
    setStatus(status.state, status.message);
  }, 10000);
  let closed = false;
  context.on('close', () => {
    closed = true;
    clearInterval(heartbeat);
    off();
    setTimeout(() => { console.log('Helper bot window closed. Helper bot: OFF'); process.exit(0); }, 3000);
  });
  process.on('SIGINT', async () => { closed = true; off(); await context.close().catch(() => {}); process.exit(0); });

  await openBoard(context); // sign in to Landstar (the first time Daniel signs in in this window)
  setStatus('logged-in', 'Ready');
  console.log(`[${timeNow()}] Helper signed in. Waiting for tasks...`);

  let trackingDueAt = Date.now() + 30 * 1000;
  let assignRetryAt = 0;
  let duplicatesDueAt = Date.now() + 2 * 60 * 1000;
  let tendersDueAt = Date.now() + 3 * 60 * 1000;
  let lastActivity = Date.now();
  let failingSince = 0;
  while (!closed) {
    const activityBefore = lastActivity;
    try {
      if (!readBotControl()) {
        setStatus('logged-in', 'Local bots paused');
        await sleep(LOOP_MS);
        continue;
      }
      // "Update Landstar TMS" is waiting to restart the bots (bot/update-hold.js): nothing new is started.
      if (updateHoldActive()) {
        setStatus('logged-in', 'Waiting: an update is about to restart the bots');
        await sleep(LOOP_MS);
        continue;
      }
      // Only bookings that are due: one waiting for its posting (Book Load posted it first) is looked
      // at again later, and the other tasks run meanwhile.
      if (dueAssignQueue().length && Date.now() >= assignRetryAt) {
        setStatus('working', 'Assigning capacity');
        console.log(`\n[${timeNow()}] Assigning capacity on booked loads...`);
        // A round that assigned nothing (the assign lock is held or stuck) or failed lets Clarity
        // tracking and MercuryGate run for a minute before the next try (review 2026-11-30: a stuck
        // lock blocked them for good and tracking emails stopped).
        let assigned = 0;
        try {
          assigned = await processAssignQueue(context, { log: line => console.log(line) });
        } catch (error) {
          console.log(`  ! Assign Capacity: ${error.message}`);
        }
        if (!assigned) assignRetryAt = Date.now() + 60 * 1000;
        lastActivity = Date.now();
      } else if (require('./para-accept').hasParaAccept()) {
        // Daniel clicked Accept on a Para rate confirmation in the TMS (bot/para-accept.js): right away, one at a time.
        setStatus('working', 'Accepting a Para rate confirmation');
        await require('./para-accept').runNextParaAccept(context, { log: line => console.log(line) });
        lastActivity = Date.now();
      } else if (hasDueMercuryGateJob()) {
        setStatus('working', 'Filling in MercuryGate');
        console.log(`\n[${timeNow()}] MercuryGate: filling in a booked load's freight bill...`);
        await runNextMercuryGateJob(context, line => console.log(line));
        lastActivity = Date.now();
      } else if (Date.now() >= trackingDueAt && readTrackingWatch().length
        && !(helperUpload.postingHelpWanted() && Date.now() - trackingDueAt < TRACKING_MAX_DELAY_MS - TRACKING_CHECK_MS)) {
        trackingDueAt = Date.now() + TRACKING_CHECK_MS;
        setStatus('working', 'Checking Clarity');
        console.log(`\n[${timeNow()}] Checking Clarity for booked loads...`);
        reportTrackingResults(await checkTracking(context, readTrackingWatch(), { log: line => console.log(line), candidateBills: readTrackingBills() }));
        lastActivity = Date.now();
      } else if (Date.now() >= duplicatesDueAt && readTrackingBills().length && !helperUpload.postingHelpWanted()) {
        duplicatesDueAt = Date.now() + DUPLICATE_CHECK_MS;
        setStatus('working', 'Checking MercuryGate for duplicated freight bills');
        console.log(`\n[${timeNow()}] MercuryGate: checking recent freight bills for duplicates...`);
        await checkDuplicateBills(context, line => console.log(line));
        lastActivity = Date.now();
      } else if (Date.now() >= tendersDueAt && !helperUpload.postingHelpWanted() && require('./tender-status').readPendingTenders().length) {
        // Has the carrier accepted the load tender? Read only (Daniel's video 12/17: Tendered -> Booked).
        tendersDueAt = Date.now() + TENDER_CHECK_MS;
        setStatus('working', 'Checking MercuryGate for accepted load tenders');
        console.log(`\n[${timeNow()}] MercuryGate: checking if carriers accepted their load tenders...`);
        await require('./tender-status').checkTenderStatus(context, line => console.log(line));
        lastActivity = Date.now();
      // Long export lists (8+ files waiting, already rate-checked): the helper posts files from the
      // back while the posting bot posts from the front (bot/helper-upload.js; Daniel 2026-12-08:
      // "make my imports and exports faster"). When none are rate-checked yet it helps check them.
      } else if (helperUpload.nextHelperUpload()) {
        setStatus('working', 'Posting an export file');
        console.log(`\n[${timeNow()}] Posting a waiting export file for the posting bot...`);
        const line = await helperUpload.uploadForPostingBot(context, text => console.log(text));
        if (line) console.log(`[${timeNow()}] ${line}`);
        lastActivity = Date.now();
      // Long export lines (6+ files): the helper rate-checks from the back while the rate worker
      // works from the front, so a 34-file export takes about half the time (Daniel 2026-11-28:
      // "make the importing and exporting faster"). Each file is locked to one bot (prechecked.js).
      } else if (filesToHelpWith().length) {
        setStatus('working', 'Rate-checking an export');
        await helpWithExports(context, line => console.log(line));
        lastActivity = Date.now();
      } else if (Date.now() - lastActivity > KEEP_ALIVE_MS) {
        await openBoard(context, () => {}); // keeps the Landstar sign-in alive
        lastActivity = Date.now();
      }
      // A task ran and worked (quiet loops in between don't count).
      if (lastActivity !== activityBefore) failingSince = 0;
    } catch (error) {
      if (closed) break;
      console.error(`[${timeNow()}] Helper task failed: ${error.message}. It will try again.`);
      failingSince = failingSince || Date.now();
    }
    if (closed) break;
    // Daniel 2026-11-29: Clarity was signed out 6 AM-1 PM and nobody knew (every failure reset the
    // light to "Ready"). Failing for 15 minutes = blocked: red in the TMS and an alert email.
    if (failingSince && Date.now() - failingSince >= HELPER_FAILING_ALERT_MS) {
      setStatus('blocked', `Clarity tracking is down since ${new Date(failingSince).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}: sign in to Landstar in the helper bot window`);
    } else {
      setStatus('logged-in', `Ready · last check ${timeNow()}`);
    }
    await sleep(LOOP_MS);
  }
  off();
  process.exit(0);
})().catch(error => {
  off();
  console.error('Helper bot failed:', error.message);
  process.exit(1);
});
