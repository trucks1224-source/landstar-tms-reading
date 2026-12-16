// Teammates: their launcher's upload.js becomes the watchdog (bot/team-watchdog.js) and runs the real
// posting bot as a child that it restarts after a crash or freeze (Daniel 2026-11-28).
const teamSupervisor = require('./team-watchdog').shouldSupervise();
if (!teamSupervisor) require('./file-log')('upload'); // also writes this bot's output to bot/logs
// Landstar bulk-upload bot.
// Uploads every exported Landstar Excel file from your Downloads folder,
// one at a time, then moves uploaded files into a "uploaded" subfolder so
// they are not sent twice.
//
// Usage:
//   node login.js     <- run once first to save your session
//   node upload.js    <- uploads all pending Landstar Excel files
//
// Optional:
//   node upload.js "C:\path\to\folder"   <- watch a different folder

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { getWorkPage, openBoard, showLoggedIn, checkFiles, OWN_POSTING_CODES } = require('./rate-check');
const { setStatus, setProgress } = require('./status-server');
const { hotFirst } = require('./export-order');
// Files uploaded since the bot started, and files still waiting in Downloads.
const uploadProgress = { uploaded: 0, waiting: 0 };
const { raiseWindow } = require('./raise-window');
const { reviewFiles, assertUploadReady, submitFileOnce } = require('./upload-safety');
const { closeSuccessfulUploadConfirmation } = require('./upload-completion');
const { processRefresh } = require('./refresh');
const { readBotControl } = require('./local-bot-control');
const { updateHoldActive } = require('./update-hold');
const {
  BULK_POSTINGS_URL, assertPostingEnabled, uploadSpreadsheetButton, bulkPostingsLoading,
  waitForBulkPostingsReady, describeUploadButtons, closeLeftoverDialogs, uploadOne
} = require('./bulk-upload'); // the upload steps, shared with the helper bot

// Before uploading, raise each load's rate to beat other agencies' postings on
// the same lane and pickup date (see rate-check.js). Skip with --no-rate-check.
const runRateCheck = !process.argv.includes('--no-rate-check');
const dedicatedRates = process.argv.includes('--dedicated-rates');
if (dedicatedRates && !runRateCheck) throw new Error('--dedicated-rates cannot be combined with --no-rate-check.');
const { withExportOwnership, rateWorkerFallback } = require('./rate-work');
const { readRatesStatus } = require('./status-server');
// The rate worker down for 5 minutes: this bot checks the waiting exports itself (12/09).
let ratesDown = { since: 0, takeOver: false };
const crypto = require('crypto');
const { removeDuplicatePostings } = require('./dedupe');
const { processUnpostQueue } = require('./unpost');
const { readQueue: readUnpostQueue, dueAssignQueue } = require('./status-server');
const { processAssignQueue } = require('./assign');
const { checkTracking } = require('./clarity');
const { readTrackingWatch, reportTrackingResults, readTrackingBills } = require('./status-server');
const TRACKING_CHECK_MS = 5 * 60 * 1000;
const { readMercuryGateQueue } = require('./status-server');
const { runNextMercuryGateJob, hasDueMercuryGateJob } = require('./mercurygate-job');
// While the helper bot (helper.js) runs, it does Assign Capacity, Clarity and MercuryGate.
const { helperActive, removalActive } = require('./status-server');

// Booked Paramount loads: fill MercuryGate (see mercurygate-job.js). One job per round.
const mercurygateSafely = (context, log = console.log) => runNextMercuryGateJob(context, log);

// Booked Paramount loads: read their tracking link, ETA and shipper arrival/departure
// from Clarity (read-only) for the TMS emails. A problem only logs; it retries next time.
async function trackingSafely(context, log = console.log) {
  const watch = readTrackingWatch();
  if (!watch.length) return;
  try {
    reportTrackingResults(await checkTracking(context, watch, { log, candidateBills: readTrackingBills() }));
  } catch (error) {
    log(`  ! Clarity check failed: ${error.message}. It will try again.`);
  }
}

// Loads booked in the TMS: assign the truck on Landstar (see assign.js). A problem is
// reported and retried; it never stops the bot.
async function assignSafely(context, log = console.log) {
  if (!dueAssignQueue().length) return;
  try {
    await processAssignQueue(context, { log });
  } catch (error) {
    log(`  ! Assigning capacity failed: ${error.message}. It will try again.`);
  }
}

// Loads that dropped off a customer's list in the TMS get their Landstar postings
// removed (see unpost.js). Never lets a problem stop uploads; it retries later.
async function unpostSafely(context, log = console.log) {
  if (removalActive()) return;
  // A teammate's computer has no removal bot: the posting bot runs "Remove all" (mass unpost) itself
  // (Daniel 2026-12-04: Jorge's AMERI postings).
  try {
    const mass = require('./mass-unpost');
    if (mass.readMassUnpost().pending) await mass.runPendingMassUnpost(context, log);
  } catch (error) {
    log(`  ! Remove all failed: ${error.message}. It will try again.`);
  }
  if (!readUnpostQueue().length) return;
  try {
    await processUnpostQueue(context, { log });
  } catch (error) {
    log(`  ! Removing dropped loads failed: ${error.message}. It will try again.`);
  }
}

// After uploading, remove older copies of loads that are now posted more than
// once, keeping the newest posting (see dedupe.js). Skip with --no-dedupe.
const runDedupe = !process.argv.includes('--no-dedupe');
const DEDUPE_DELAY_MS = 2 * 60 * 1000; // give Landstar time to finish posting an upload

// Never lets a duplicate-check problem stop uploads; it is retried next round.
async function dedupeSafely(context, log = console.log) {
  if (!runDedupe) return;
  try {
    await removeDuplicatePostings(context, { apply: true, log });
  } catch (error) {
    log(`  ! Duplicate check failed: ${error.message}. It will run again later.`);
  }
}

// Every 15 minutes, keep every hazmat posting the highest on its lane: raise it to the
// top competing rate + $25 (see hazmat-watch.js). Skip with --no-hazmat-watch.
const { checkHazmatRates } = require('./hazmat-watch');
const runHazmatWatch = !dedicatedRates && !process.argv.includes('--no-hazmat-watch');
const HAZMAT_CHECK_MS = 15 * 60 * 1000; // every 15 minutes (Daniel, 2026-11-20)

async function hazmatSafely(context, log = console.log) {
  if (!runHazmatWatch) return;
  try {
    await checkHazmatRates(context, { apply: true, log });
  } catch (error) {
    log(`  ! Hazmat rate check failed: ${error.message}. It will run again later.`);
  }
}

// Persistent browser profile: you log in once, it stays signed in between runs.
const PROFILE_DIR = path.join(__dirname, 'browser-profile');

// Folder to scan for exported spreadsheets. Default: your Downloads folder.
const sourceFolder = process.argv.slice(2).find(a => !a.startsWith('--')) || path.join(os.homedir(), 'Downloads');
const uploadedFolder = path.join(sourceFolder, 'landstar-uploaded');
const reviewFolder = path.join(sourceFolder, 'landstar-upload-review');

// Uploaded and skipped exports older than a day are deleted (Daniel's rule, 2026-11-09):
// they pile up by the hundreds and are never needed again after the upload.
const CLEANUP_FOLDERS = ['landstar-uploaded', 'landstar-skipped-atz'];
const CLEANUP_AGE_MS = 24 * 60 * 60 * 1000;
const AMERI_KEEP_MS = 14 * 24 * 60 * 60 * 1000;
function cleanOldExports(log = console.log) {
  let removed = 0;
  for (const name of CLEANUP_FOLDERS) {
    const folder = path.join(sourceFolder, name);
    let names = [];
    try { names = fs.readdirSync(folder); } catch { continue; }
    for (const file of names) {
      const full = path.join(folder, file);
      try {
        const stat = fs.statSync(full);
        // AMERI exports stay 2 weeks: the refresh bot knows AMERI postings by them (bot/pause-refresh.js).
        const keepMs = require('./pause-refresh').AMERI_EXPORT.test(file) ? AMERI_KEEP_MS : CLEANUP_AGE_MS;
        if (stat.isFile() && Date.now() - stat.mtimeMs > keepMs) { fs.unlinkSync(full); removed += 1; }
      } catch { /* locked or already gone; next time */ }
    }
  }
  if (removed) log(`[${timeNow()}] Deleted ${removed} uploaded export file(s) older than a day.`);
  const oldRemoved = cleanOldExportsFolder(sourceFolder);
  if (oldRemoved) log(`[${timeNow()}] Deleted ${oldRemoved} set-aside old export file(s) older than a week.`);
}

// Only pick up the app's Landstar bulk export spreadsheets:
//   Landstar_Bulk_<broker>.xlsx   or   Landstar_Bulk_<broker>_1of2.xlsx
const FILE_PATTERN = /^Landstar_Bulk_.*\.(xlsx|xls)$/i;
const { setAsideStaleExports, cleanOldExportsFolder, OLD_FOLDER } = require('./stale-exports');
// Big exports are shared with the helper bot: it rate-checks files from the back of the list.
const { isPrechecked, isLockedByHelper } = require('./prechecked');

// Exports saved to the Desktop instead of Downloads (agent AAQ's Chrome, 2026-11-27) are moved
// here first; see desktop-exports.js.
const { collectDesktopExports } = require('./desktop-exports');

function findPendingFiles() {
  try {
    const moved = collectDesktopExports(sourceFolder);
    if (moved.length) console.log(`  Moved ${moved.length} export(s) from the Desktop to ${sourceFolder}: ${moved.join(', ')}`);
  } catch (error) {
    console.error(`Could not check the Desktop for exports: ${error.message}`);
  }
  if (!fs.existsSync(sourceFolder)) return [];
  // Exports saved before today are set aside, never posted late (stale-exports.js).
  try {
    const stale = setAsideStaleExports(sourceFolder);
    if (stale.length) console.log(`  Set aside ${stale.length} export file(s) from before today (not posted) in ${path.join(sourceFolder, OLD_FOLDER)}: ${stale.slice(0, 5).join(', ')}${stale.length > 5 ? ', ...' : ''}`);
  } catch (error) {
    console.error(`Could not set aside old exports: ${error.message}`);
  }
  // 7 PM to 6 AM: exports are set aside, not posted, except AMERI and hand exports (bot/nightly-rxo.js, Daniel 12/16).
  try {
    const night = require('./nightly-rxo').holdNightRxoExports(sourceFolder);
    if (night.length) console.log(`  Night hold: ${night.length} export(s) set aside until tomorrow's lists (Downloads\\landstar-held-all).`);
  } catch { /* next look */ }
  return fs.readdirSync(sourceFolder)
    .filter(name => FILE_PATTERN.test(name))
    .map(name => path.join(sourceFolder, name))
    .filter(full => fs.statSync(full).isFile())
    .sort(); // deterministic order
}

// Content hashes of everything already uploaded. File names repeat between
// exports (Landstar_Bulk_Para....xlsx, "(1)", ...), so name matching would
// skip genuinely new files; identical re-downloads hash the same and skip.
function fileHash(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function alreadyUploaded() {
  return new Set(
    (fs.existsSync(uploadedFolder) ? fs.readdirSync(uploadedFolder) : [])
      .map(name => path.join(uploadedFolder, name))
      .filter(full => fs.statSync(full).isFile())
      .concat(reviewFiles(reviewFolder))
      .concat(reviewFiles(path.join(sourceFolder, 'landstar-upload-errors')))
      .map(fileHash)
  );
}


// Watch mode: stay logged in and upload every new export automatically.
//   node upload.js --watch      (or double-click "Start Landstar Bot.bat")
// Stop it by closing the bot's browser window, or Ctrl+C in its terminal.
const watchMode = process.argv.includes('--watch');
const WATCH_INTERVAL_MS = 5000;
const KEEP_ALIVE_MS = 10 * 60 * 1000;
const FILE_SETTLE_MS = 3000; // a file must be unchanged this long before upload
const MAX_FILE_FAILURES = 3;
const WATCH_BATCH_FILES = 5; // files rate-checked and uploaded per round in watch mode

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const timeNow = () => new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

// Opens Bulk Postings and makes sure we're signed in. In watch mode it waits as
// long as it takes for you to log in; otherwise it gives up after 5 minutes.
const PORTAL_PAGE_WAIT_MS = 5 * 60 * 1000;
// While it waits for a sign-in: Bulk Postings is opened again this often, this many times.
const SIGN_IN_RETRY_MS = 2 * 60 * 1000;
const SIGN_IN_RETRIES = 5;
// Landstar's "Logging you in..." page (signin-callback) asks nobody for anything: when it hangs, the portal is
// opened again after CALLBACK_STUCK_MS, up to CALLBACK_RETRIES times, and with tries left over the bot keeps
// going on its own every QUIET_RETRY_MS instead of every 2 minutes (Daniel 2026-12-15, "1 through 5": the
// upload bot sat on that page 10:21-10:27 with exports waiting; it said "ACTION NEEDED" for a page that needs
// no one and then waited 2 minutes between tries). Only a real login page waits for a person.
const CALLBACK_STUCK_MS = 15 * 1000;
const CALLBACK_RETRIES = 6;
const QUIET_RETRY_MS = 30 * 1000;
// Somebody is filling in the sign-in page right now (the cursor is in a box that has text): the page is
// left alone. A box the browser filled in by itself, with no cursor in it, does not count.
async function someoneIsTyping(page) {
  return page.evaluate(() => {
    const box = document.activeElement;
    return Boolean(box && box.tagName === 'INPUT' && String(box.value || '').length > 0);
  }).catch(() => false);
}
// Landstar's own login page (a person or the saved sign-in types there): the only page worth waiting on.
const onLoginPage = page => /www\.landstaronline\.com\/public\/login\.aspx|\/login|\/signin(?!-callback)/i.test(String(page.url() || ''));
async function openBulkPostings(context, page, { waitForever = false } = {}) {
  await page.goto(BULK_POSTINGS_URL, { waitUntil: 'domcontentloaded' }).catch(() => {});
  const uploadBtn = uploadSpreadsheetButton(page);
  try {
    await uploadBtn.waitFor({ state: 'visible', timeout: 20000 });
  } catch {
    // Already inside the agent portal = logged in; the page just isn't Bulk Postings
    // (e.g. a duplicate check left it on Available Loads). Only ask for a login when
    // the window is really on Landstar's sign-in page.
    const onPortal = () => /portal\.landstaronline\.com\/agent/i.test(page.url());
    const giveUpAt = Date.now() + 300000;
    let asked = false;
    let unauthorizedTries = 0;
    let callbackSince = 0;
    let reloadedAt = Date.now();
    let portalSince = 0;
    // Stuck asking for a sign-in (2026-12-14: 10 times in one day, once for 15+ minutes with nothing
    // posting while the other four bots were signed in): Bulk Postings is opened again by itself, which
    // signs in from Landstar's own session or brings up the login page for the saved sign-in.
    let askedAt = 0;
    let signInRetries = 0;
    let lastSignInRetryAt = 0;
    for (;;) {
      if (context.pages().length === 0) throw new Error('The bot window was closed.');
      // "Logging you in... should disappear in a few seconds" (signin-callback) that never finishes.
      const onCallback = /portal\.landstaronline\.com\/signin-callback/i.test(page.url());
      callbackSince = onCallback ? (callbackSince || Date.now()) : 0;
      const stuckOnCallback = onCallback && Date.now() - callbackSince > CALLBACK_STUCK_MS;
      // "Sorry, you're not authorized to use this application" (no login form), or the stuck
      // "Logging you in" page: opening the portal home signs in again. After 3 tries it's left to Daniel.
      if ((/portal\.landstaronline\.com\/unauthorized/i.test(page.url()) || stuckOnCallback) && unauthorizedTries < CALLBACK_RETRIES) {
        callbackSince = 0;
        unauthorizedTries += 1;
        console.log(`  Landstar's sign-in got stuck ("not authorized" / "Logging you in"); opening the portal again (try ${unauthorizedTries} of ${CALLBACK_RETRIES})...`);
        await page.waitForTimeout(3000);
        await page.goto('https://portal.landstaronline.com/agent', { waitUntil: 'domcontentloaded' }).catch(() => {});
        await page.waitForURL(/portal\.landstaronline\.com\/agent/i, { timeout: 20000 }).catch(() => {});
        continue;
      }
      if (onPortal()) {
        portalSince = portalSince || Date.now();
        setStatus('logged-in', 'Opening Bulk Postings');
        if (!/bulk-postings/i.test(page.url())) {
          await page.goto(BULK_POSTINGS_URL, { waitUntil: 'domcontentloaded' }).catch(() => {});
          reloadedAt = Date.now();
        } else if (Date.now() - reloadedAt > 60000) {
          // On Bulk Postings a minute with no Upload button: Landstar's page hung half-loaded (Ivan
          // 2026-12-11: stuck for an hour, while the same page opened fine by hand). Load it again.
          console.log('  Bulk Postings has shown no Upload button for a minute; loading it again...');
          await page.goto(BULK_POSTINGS_URL, { waitUntil: 'domcontentloaded' }).catch(() => {});
          reloadedAt = Date.now();
        }
      } else if (/www\.landstaronline\.com\/public\/login\.aspx/i.test(page.url())
        && await require('./landstar-login').trySavedLogin(page, line => console.log(line)).catch(() => false)) {
        // Signed in with the saved sign-in (bot/landstar-login.js, Daniel 2026-12-04): back to Bulk Postings.
        await page.goto(BULK_POSTINGS_URL, { waitUntil: 'domcontentloaded' }).catch(() => {});
        continue;
      } else if (onCallback && unauthorizedTries < CALLBACK_RETRIES) {
        // "Logging you in...": usually done in seconds, and the stuck case is handled above. Nobody is asked.
        setStatus('signing-in', 'Landstar is signing the bot in');
      } else if (!asked) {
        asked = true;
        askedAt = Date.now();
        lastSignInRetryAt = askedAt;
        setStatus('signing-in', 'Log in to Landstar in the bot window');
        console.log('\n>>> ACTION NEEDED: A browser window is open on the Landstar login page.');
        console.log('>>> Log in with your User-ID and password. The bot opens Bulk Postings and continues by itself.');
        console.log('>>> Do not close the window.\n');
        // Where the window really is (no sign-in details: the address without what follows "?").
        console.log(`  Window is on: ${String(page.url() || '').replace(/[?#].*$/, '') || '(blank)'}`);
        await raiseWindow(page);
      } else if (signInRetries < SIGN_IN_RETRIES && Date.now() - lastSignInRetryAt > (onLoginPage(page) ? SIGN_IN_RETRY_MS : QUIET_RETRY_MS) && !(await someoneIsTyping(page))) {
        signInRetries += 1;
        lastSignInRetryAt = Date.now();
        console.log(`  Still waiting for the Landstar sign-in after ${Math.round((Date.now() - askedAt) / 60000)} min; opening Bulk Postings again (try ${signInRetries} of ${SIGN_IN_RETRIES})...`);
        await page.goto(BULK_POSTINGS_URL, { waitUntil: 'domcontentloaded' }).catch(() => {});
        await page.waitForTimeout(3000);
        console.log(`  Window is on: ${String(page.url() || '').replace(/[?#].*$/, '') || '(blank)'}`);
        continue;
      }
      try {
        await uploadBtn.waitFor({ state: 'visible', timeout: 5000 });
        break;
      } catch (err) {
        if (!waitForever && Date.now() > giveUpAt) throw err;
        // Signed in but Landstar's page never shows the upload button (2026-11-30: Landstar's
        // servers timed out all morning and Ivan's bot waited here for hours, so his booked loads
        // were never assigned). Waiting forever is only for a login; give up and try next round.
        if (portalSince && Date.now() - portalSince > PORTAL_PAGE_WAIT_MS) {
          const where = String(page.url() || '').replace(/[?#].*$/, '');
          const buttons = (await page.locator('button').allInnerTexts().catch(() => [])).map(text => text.trim()).filter(Boolean).slice(0, 8).join(' | ');
          console.log(`  Bulk Postings never showed its Upload button. Window: ${where}. Buttons seen: ${buttons || 'none'}`);
          throw new Error(`Landstar's Bulk Postings page did not load in 5 minutes (window on ${where}); trying again shortly.`);
        }
      }
    }
  }
  await showLoggedIn(context, page);
  setStatus('logged-in', 'Logged in to Landstar');
  await page.waitForTimeout(2000);
}

// Rate-checks then submits each file once. Uncertain submissions stay in review
// without replay; later files can proceed after the upload page is reopened.
// Throws if the rate check fails, so nothing posts unchecked.
async function processFiles(context, page, files, { waitForever = false, checkRatesHere = false } = {}) {
  // The helper bot may have just taken one of these (it posts from the back of long lists,
  // bot/helper-upload.js): leave those to it instead of stopping the round.
  files = files.filter(file => fs.existsSync(file) && !isLockedByHelper(file));
  if (!files.length) return [];
  return withExportOwnership(files, async () => {
  if (dedicatedRates && !checkRatesHere && files.some(file => !isPrechecked(file))) {
    throw new Error('Waiting for the dedicated rate worker. Unchecked exports will not be posted.');
  }
  await openBulkPostings(context, page, { waitForever });
  await assertUploadReady(page, reviewFolder);
  // Files the helper bot already rate-checked (and that haven't changed since) skip the check.
  const toCheck = files.filter(file => !isPrechecked(file));
  if (toCheck.length < files.length) console.log(`  ${files.length - toCheck.length} file(s) already rate-checked by the helper bot.`);
  if (runRateCheck && (!dedicatedRates || checkRatesHere) && toCheck.length) {
    const boardPage = await openBoard(context);
    const checked = await checkFiles(boardPage, toCheck, { apply: true });
    if (checked.length !== toCheck.length) throw new Error('Rate check did not cover every file.');
    // Files left with no loads (every one already posted by ATZ) are not uploaded.
    const skippedFolder = path.join(sourceFolder, 'landstar-skipped-atz');
    for (const result of checked) {
      if (result.remaining > 0 || !result.skips?.length) continue;
      if (!fs.existsSync(skippedFolder)) fs.mkdirSync(skippedFolder, { recursive: true });
      fs.renameSync(result.filePath, path.join(skippedFolder, path.basename(result.filePath)));
      console.log(`  ${path.basename(result.filePath)}: every load is already posted by ATZ; not uploaded.`);
      files = files.filter(file => file !== result.filePath);
    }
    console.log('');
  } else {
    setStatus('signing-in', 'Signing in to Landstar');
  }

  await openBulkPostings(context, page, { waitForever });
  if (!fs.existsSync(uploadedFolder)) fs.mkdirSync(uploadedFolder, { recursive: true });

  const needsReview = [];
  for (const file of files) {
    // "Update Landstar TMS" is waiting to restart the bots: the rest of this round waits in Downloads.
    if (updateHoldActive()) {
      console.log('  An update is waiting to restart the bots: no more files are started now.');
      break;
    }
    setStatus('uploading', `Uploading ${path.basename(file).replace(/^Landstar_Bulk_/, '').replace(/\.xlsx$/i, '')}`);
    let result;
    try {
      result = await submitFileOnce(page, file, {
        reviewFolder, uploadedFolder, submit: uploadOne,
        verify: dedicatedRates ? target => {
          if (!isPrechecked(target)) throw new Error('Export changed after its rate check. Posting paused for another check.');
        } : undefined
      });
    } catch (error) {
      if (!error.uncertainUpload) throw error;
      console.error(`  ! ${error.message}`);
      // A picture of what Landstar showed, saved next to the file before the page is reloaded.
      if (error.file) {
        const shot = `${error.file.replace(/\.xlsx$/i, '')} - Landstar screen.png`;
        await page.screenshot({ path: shot, fullPage: true })
          .then(() => console.error(`    Landstar screen saved: ${shot}`))
          .catch(shotError => console.error(`    Could not save the Landstar screen: ${shotError.message}`));
      }
      needsReview.push(file);
      uploadProgress.waiting = Math.max(0, uploadProgress.waiting - 1);
      setProgress(uploadProgress);
      await openBulkPostings(context, page, { waitForever });
      continue;
    }
    if (result.state === 'drafts') {
      console.error(`  ! ${path.basename(file)}: ${result.message} The file is in ${result.file}; uploads will continue.`);
      needsReview.push(file);
    } else uploadProgress.uploaded += 1;
    uploadProgress.waiting = Math.max(0, uploadProgress.waiting - 1);
    setProgress(uploadProgress);
  }
  return needsReview;
  });
}

// Daniel keeps the bot on his far-left screen (the small one he doesn't use), so it can
// stay open out of the way. Returns that screen's top-left corner, or null if it can't
// be found (then Windows picks the screen).
function botScreenPosition() {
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

async function launchBrowser() {
  const screen = botScreenPosition();
  // Persistent profile so your Landstar login survives between runs.
  const context = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false,
    viewport: null,
    args: [
      ...(screen ? [`--window-position=${screen.x + 40},${screen.y + 40}`] : []),
      '--start-maximized',
      ...require('./light-browser').lightBrowserArgs()
    ],
  });
  // With --window-position Chrome opens on that screen but not maximized; maximize it there
  // (a narrow window gets Landstar's phone layout, which has no Upload Spreadsheet button).
  const page = context.pages()[0] || await context.newPage();
  let session = null;
  try {
    session = await context.newCDPSession(page);
    const { windowId } = await session.send('Browser.getWindowForTarget');
    await session.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'maximized' } });
  } catch { /* leave the window as Chrome opened it */ } finally {
    if (session) await session.detach().catch(() => {});
  }
  return context;
}

// Files ready to upload: not uploaded before, and finished downloading.
function readyFiles(failures) {
  const done = alreadyUploaded();
  return findPendingFiles().filter(file => {
    let stat;
    try { stat = fs.statSync(file); } catch { return false; }
    if (stat.size === 0 || Date.now() - stat.mtimeMs < FILE_SETTLE_MS) return false;
    const key = `${file}|${stat.mtimeMs}`;
    if ((failures.get(key) || 0) >= MAX_FILE_FAILURES) return false;
    return !done.has(fileHash(file));
  });
}

// When this computer's bot code last changed (its newest bot file), shown at start instead of a fixed
// version (Daniel 2026-12-09: a new agent's bot said "version 2026-11-30" right after updating).
function botCodeUpdatedAt() {
  try {
    const newest = fs.readdirSync(__dirname).filter(name => /\.js$/.test(name))
      .reduce((latest, name) => Math.max(latest, fs.statSync(path.join(__dirname, name)).mtimeMs), 0);
    return newest ? new Date(newest).toLocaleString('en-US', { month: 'numeric', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'unknown';
  } catch {
    return 'unknown';
  }
}

async function runOnce() {
  const done = alreadyUploaded();
  const toUpload = findPendingFiles().filter(f => !done.has(fileHash(f)));

  if (toUpload.length === 0) {
    console.log(`No new Landstar spreadsheets to upload in:\n  ${sourceFolder}`);
    console.log('(Files already uploaded are in the "landstar-uploaded" subfolder.)');
    console.log('Tip: double-click "Start Landstar Bot.bat" to keep the bot on and upload exports automatically.');
    return;
  }

  console.log(`Found ${toUpload.length} spreadsheet(s) to upload from:\n  ${sourceFolder}\n`);
  const context = await launchBrowser();
  const page = await getWorkPage(context);

  try {
    let failed;
    try {
      failed = await processFiles(context, page, toUpload);
    } catch (err) {
      console.error(`\nUploads stopped: ${err.message}`);
      setStatus('logged-in', err.message);
      return;
    }

    const uploadedCount = toUpload.length - failed.length;
    setStatus('logged-in', failed.length
      ? `Done: ${uploadedCount} uploaded, ${failed.length} failed`
      : `Done: ${uploadedCount} file(s) uploaded`);
    console.log('\nAll done. Uploaded files were moved to:');
    console.log(`  ${uploadedFolder}`);
    if (failed.length) {
      console.log(`\n${failed.length} submitted file(s) need review in landstar-upload-errors:`);
      failed.forEach(f => console.log(`  - ${path.basename(f)}`));
    }

    if (runDedupe && uploadedCount > 0) {
      console.log(`\nWaiting ${DEDUPE_DELAY_MS / 60000} minutes for Landstar to finish posting, then removing older duplicate postings...`);
      await page.waitForTimeout(DEDUPE_DELAY_MS);
      await dedupeSafely(context);
      setStatus('logged-in', `Done: ${uploadedCount} file(s) uploaded`);
    }
    await unpostSafely(context);

    // Keep the browser open so you stay logged in and can review the result.
    // Close the window yourself, or press Enter here, to end the bot.
    console.log('\nThe browser will stay open. Press Enter in this window to close it.');
    await new Promise(resolve => {
      process.stdin.resume();
      process.stdin.once('data', resolve);
      context.on('close', resolve);
    });
  } finally {
    await context.close().catch(() => {});
  }
}

async function runWatch() {
  // Which bot this is (Daniel 2026-11-30: an old copy kept skipping agent ATZ's own loads after he
  // installed the new one). The version changes with every update; the codes are this bot's own.
  console.log(`Landstar bot: ON (watch mode) - code updated ${botCodeUpdatedAt()} - posting code ${OWN_POSTING_CODES.join(', ')} (never skips its own loads)`);
  console.log(`Watching for new exports in:\n  ${sourceFolder}`);
  console.log(dedicatedRates
    ? 'Posting only: waiting for the dedicated rate worker to prepare each export.'
    : 'Export from the TMS as usual; each new file is rate-checked and uploaded automatically.');
  console.log('To turn the bot off, close THIS window (or press Ctrl+C here). Closing its browser window only reopens it.\n');

  // Closing the bot's Landstar window by mistake used to turn the bot off (agent AAQ,
  // 2026-11-27): now the window opens again with the same saved sign-in and the bot keeps
  // going. Only closing this console window (or Ctrl+C) stops it.
  let stopping = false;
  let current = null;
  const stop = async () => {
    stopping = true;
    if (current) await current.close().catch(() => {});
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  for (let reopenCount = 0; !stopping; reopenCount += 1) {
    if (reopenCount > 0) {
      console.log(`[${timeNow()}] The bot's Landstar window was closed: opening it again (close this black window to stop the bot).`);
      setStatus('signing-in', 'Reopening the bot window');
      await sleep(3000);
    }
    current = await launchBrowser();
    let windowClosed = false;
    current.on('close', () => { windowClosed = true; });
    try {
      await watchSession(current, () => stopping);
    } catch (error) {
      // Closing the window during a sign-in or an upload ends up here: reopen. Anything else
      // is logged, the window is closed and opened fresh after a short wait.
      if (stopping) break;
      if (!windowClosed) {
        console.error(`[${timeNow()}] The bot stopped on a problem: ${error.message}. Opening a fresh window in 15 seconds.`);
        await current.close().catch(() => {});
        await sleep(15000);
      }
    }
  }
}

// One browser window's worth of watching: returns when that window is closed.
async function watchSession(context, isStopping) {
  let closed = false;
  context.on('close', () => { closed = true; });

  const page = await getWorkPage(context);
  // Sign in up front so the TMS light is green before the first export.
  if (runRateCheck && !dedicatedRates) await openBoard(context);
  try {
    await openBulkPostings(context, page, { waitForever: true });
    setStatus('logged-in', 'Watching for exports');
  } catch (error) {
    if (context.pages().length === 0) throw error;
    // Landstar's page did not load: start watching anyway (assignments, removals) and retry it later.
    console.error(`  ! ${error.message}`);
  }
  console.log(`[${timeNow()}] Logged in. Waiting for exports...`);

  const failures = new Map();
  let lastActivity = Date.now();
  let dedupeDueAt = 0; // set after an upload; checked once no exports are waiting
  // Cut-off uploads in the review folder are looked at every few minutes against the saved board
  // reading, also while exports are waiting (bot/review-settle.js).
  let reviewSettleDueAt = Date.now() + 2 * 60 * 1000;
  // Board copy for the TMS (posted count, Landstar #, posted rate) when no removal bot makes it:
  // teammates run only this bot (Daniel 2026-11-30: "make the TMS show the rate that's posted").
  let boardSnapshotDueAt = Date.now() + 60 * 1000;
  let hazmatDueAt = Date.now() + 2 * 60 * 1000; // first hazmat rate check shortly after start
  let trackingDueAt = Date.now() + 60 * 1000; // first Clarity check a minute after start
  let cleanupDueAt = Date.now() + 5 * 60 * 1000; // old uploaded exports deleted every 6 hours
  let uploadBlockedUntil = 0;
  let uploadPauseMessage = '';
  // Teammates' bots (their launcher sets TEAM_AUTO_UPDATE=1): every 30 minutes, look for newer
  // code on GitHub; when it is there and nothing is uploading, exit 75 and the launcher updates
  // and starts the bot again (Daniel 2026-11-27). Daniel's own bot never does this.
  const autoUpdate = process.env.TEAM_AUTO_UPDATE === '1';
  let updateCheckAt = Date.now() + 30 * 60 * 1000;
  let updateWaiting = false;
  let updateWaitingSince = 0;
  const UPDATE_FORCE_AFTER_MS = 20 * 60 * 1000;
  // The check downloads every bot file to compare it. It used to be waited for right here in the upload
  // loop, so an export that came in meanwhile sat until all 67 downloads were through, and for many
  // minutes when the website or GitHub answered slowly (Daniel 2026-12-13: "I don't want their bots to
  // lag like they did"; SNB's 12/12 exports of 12:06 and 12:09 PM went up at 12:22). It now runs on
  // the side: uploads go on, and the answer is picked up when it is there.
  let updateChecking = false;

  while (!closed) {
    // Teammates: their Google Chat bot runs next to this one while it is turned on in the TMS.
    if (autoUpdate) require('./team-chat').keepTeamChatBot();
    // Teammates: the live-posting rate sweep runs next to this bot (bot/team-rates.js).
    if (autoUpdate) require('./team-rates').keepTeamRateWorker();
    // Teammates: their own removal bot runs next to this one too (bot/team-removal.js, 2026-12-04).
    if (autoUpdate) require('./team-removal').keepTeamRemovalBot();
    // Teammates: status and work through the TMS website's server (bot/team-cloud.js), every minute.
    if (autoUpdate) void require('./team-cloud').syncTeamCloud().catch(() => {});
    if (autoUpdate && !updateWaiting && !updateChecking && Date.now() >= updateCheckAt) {
      updateCheckAt = Date.now() + 30 * 60 * 1000;
      updateChecking = true;
      void require('./update').updateAvailable().catch(() => false).then(waiting => {
        updateChecking = false;
        if (!waiting) return;
        updateWaiting = true;
        updateWaitingSince = Date.now();
        console.log(`\n[${timeNow()}] A bot update is ready; it installs as soon as nothing is uploading.`);
      });
    }
    // Installed once nothing has happened for a minute, or after UPDATE_FORCE_AFTER_MS anyway (Daniel 2026-12-16, "make sure all my
    // team bots are set up properly": AHP's bot had an update waiting from 8:21 AM all day, because its failing uploads never let it be
    // quiet for a minute, so it never got the fixes). This spot is between rounds, never in the middle of an upload.
    if (updateWaiting && (Date.now() - lastActivity > 60 * 1000 || Date.now() - updateWaitingSince > UPDATE_FORCE_AFTER_MS)) {
      console.log(`[${timeNow()}] Restarting to install the bot update...`);
      setStatus('starting', 'Installing a bot update');
      process.exit(75);
    }
    try {
      if (!readBotControl()) {
        setStatus('logged-in', 'Local bots paused');
        await sleep(5000);
        continue;
      }
    } catch (error) {
      setStatus('blocked', `Local bot control could not be read: ${error.message}`);
      console.error(`Local bot control could not be read: ${error.message}`);
      await sleep(5000);
      continue;
    }
    // "Update Landstar TMS" is waiting to restart the bots (bot/update-hold.js): nothing new is started.
    if (updateHoldActive()) {
      setStatus('logged-in', 'Waiting: an update is about to restart the bots');
      await sleep(2000);
      continue;
    }
    if (Date.now() >= cleanupDueAt) {
      cleanupDueAt = Date.now() + 6 * 60 * 60 * 1000;
      try { cleanOldExports(); } catch (err) { console.error(`Cleanup failed: ${err.message}`); }
    }
    if (Date.now() >= reviewSettleDueAt) {
      reviewSettleDueAt = Date.now() + 3 * 60 * 1000;
      try {
        const reviewSettle = require('./review-settle');
        const board = reviewFiles(reviewFolder).length ? reviewSettle.savedBoard() : null;
        if (board) await reviewSettle.settleReviewFiles(null, { ...board, reviewFolder, uploadedFolder, log: line => console.log(line) });
      } catch (err) {
        console.error(`Review folder check failed: ${err.message}`);
      }
    }
    let files = [];
    try { files = readyFiles(failures); } catch (err) { console.error(`Could not read ${sourceFolder}: ${err.message}`); }
    // A big export (e.g. 100+ files) is rate-checked and uploaded a few files at a time,
    // so posting starts right away and a dropped login only costs one small batch.
    const waiting = files.length;
    // Files left to post, for the TMS progress line; uploaded counts this run's uploads.
    uploadProgress.waiting = waiting;
    setProgress(waiting || uploadProgress.uploaded ? uploadProgress : null);
    // Hazmat first, then the shortest exports; each export's files in order, 3of108 before 10of108
    // (bot/export-order.js; Daniel 2026-11-29: hot lists no longer wait behind a 34-file batch).
    if (dedicatedRates) {
      const before = ratesDown.takeOver;
      ratesDown = rateWorkerFallback(readRatesStatus(), ratesDown.since);
      if (ratesDown.takeOver && !before && waiting) console.log(`[${timeNow()}] The rate worker has been down for 5 minutes: this bot checks the waiting exports itself until it is back.`);
      if (!ratesDown.takeOver && before) console.log(`[${timeNow()}] The rate worker is back: it checks the exports again.`);
    }
    const checkRatesHere = dedicatedRates && ratesDown.takeOver;
    files = hotFirst(files
      .filter(file => !isLockedByHelper(file)) // the helper is rate-checking these right now
      .filter(file => !dedicatedRates || checkRatesHere || isPrechecked(file)))
      // A bot with no helper (every teammate) also puts the trucks on booked loads, between rounds: one
      // file per round, so a Book Load waits for one file, not five (Daniel 2026-12-14: Olga's Book Load
      // sat behind a round of big RXO VAN files and the driver was not added on Landstar).
      .slice(0, helperActive() ? WATCH_BATCH_FILES : 1);

    const helperOn = helperActive();
    if (!helperOn && hasDueMercuryGateJob() && !dueAssignQueue().length) {
      console.log(`
[${timeNow()}] MercuryGate: filling in a booked Paramount load...`);
      setStatus('logged-in', 'Filling in MercuryGate');
      await mercurygateSafely(context, line => console.log(line));
      if (closed) break;
      try {
        await openBulkPostings(context, page, { waitForever: true });
        setStatus('logged-in', 'Watching for exports');
      } catch (err) {
        if (!closed) console.error(`[${timeNow()}] Could not return to Bulk Postings: ${err.message}`);
      }
      lastActivity = Date.now();
    } else if (!helperOn && dueAssignQueue().length) {
      // Loads just booked in the TMS come first: put the truck on them in Landstar. (A booking that
      // waits for its posting is not due: this bot has to post its export file first.)
      console.log(`\n[${timeNow()}] Assigning capacity on booked loads...`);
      await assignSafely(context, line => console.log(line));
      if (closed) break;
      try {
        await openBulkPostings(context, page, { waitForever: true });
        setStatus('logged-in', `Watching for exports · last assignment ${timeNow()}`);
      } catch (err) {
        if (!closed) console.error(`[${timeNow()}] Could not return to Bulk Postings: ${err.message}`);
      }
      lastActivity = Date.now();
    } else if (!dueAssignQueue().length && !reviewFiles(reviewFolder).length && await processRefresh(context, {
      uploadedFolder, reviewFolder, submit: uploadOne,
      openUpload: target => openBulkPostings(context, target, { waitForever: false })
    })) {
      lastActivity = Date.now();
      setStatus('logged-in', 'Important-load refresh: replacement submitted or verified');
    } else if (files.length && Date.now() >= uploadBlockedUntil) {
      console.log(`\n[${timeNow()}] New export(s): ${files.map(f => path.basename(f)).join(', ')}`
        + (waiting > files.length ? `  (${waiting - files.length} more waiting)` : ''));
      const keyOf = file => { try { return `${file}|${fs.statSync(file).mtimeMs}`; } catch { return file; } };
      const keys = new Map(files.map(file => [file, keyOf(file)]));
      try {
        const failed = await processFiles(context, page, files, { waitForever: true, checkRatesHere });
        uploadPauseMessage = '';
        failed.forEach(file => failures.set(keys.get(file), (failures.get(keys.get(file)) || 0) + 1));
        const uploaded = files.length - failed.length;
        if (uploaded > 0) require('./upload-recovery').noteUploadOk(); // the upload window works again
        console.log(`[${timeNow()}] Uploaded ${uploaded} file(s)${failed.length ? `, ${failed.length} need Landstar review` : ''}. Watching...`);
        setStatus('logged-in', failed.length ? `${failed.length} submitted export(s) need Landstar review; continuing` : `Watching for exports · last upload ${timeNow()}`);
        if (uploaded > 0 && runDedupe) dedupeDueAt = Date.now() + DEDUPE_DELAY_MS;
      } catch (err) {
        if (closed) break;
        console.error(`[${timeNow()}] Uploads stopped: ${err.message}`);
        uploadPauseMessage = err.message;
        uploadBlockedUntil = Date.now() + 30000;
        setStatus('logged-in', err.message);
        // No upload window (Daniel 2026-12-10: 9 failures in a row from 7:45 AM after Landstar's sign-in
        // timed out from 4 AM): the page is usually signed out. Open Bulk Postings the full way, which
        // signs in again, before the next try.
        if (err.notSubmitted) {
          // The same failure again and again gets a stronger fix each time and then longer waits, instead of the
          // same try every 2 minutes for hours (bot/upload-recovery.js, Daniel 2026-12-16).
          const recovery = require('./upload-recovery');
          const step = recovery.noteNoWindow();
          uploadBlockedUntil = Date.now() + step.waitMs;
          if (step.action === 'fresh-window') {
            throw new recovery.FreshWindowNeeded(`Landstar's upload window did not open ${step.streak} times in a row`);
          }
          if (step.action === 'clear-cache') {
            const cleared = await require('./browser-cache').clearBrowserCache(page);
            console.log(`[${timeNow()}] The upload window did not open twice in a row: ${cleared ? "cleared the bot browser's saved copies of Landstar's pages (sign-in kept)" : 'could not clear the saved pages'}.`);
          }
          if (step.waitMs > 60000) console.log(`[${timeNow()}] The upload window did not open ${step.streak} times in a row: next try in ${Math.round(step.waitMs / 60000)} minutes.`);
          try {
            console.log(`[${timeNow()}] Opening Bulk Postings again (signing in if Landstar signed the bot out)...`);
            await openBulkPostings(context, page, { waitForever: true });
          } catch (openErr) {
            if (!closed) console.error(`[${timeNow()}] Could not return to Bulk Postings: ${openErr.message}`);
          }
        }
      }
      lastActivity = Date.now();
    } else if ((require('./unpost').dueQueue(readUnpostQueue()).length || require('./mass-unpost').readMassUnpost().pending) && !removalActive()) {
      // The TMS sent loads that dropped off a customer's list: remove their postings. (When the
      // removal bot is running it takes them; review 2026-11-30: this branch reloaded Bulk Postings
      // every few seconds while the removal bot was busy, and blocked the checks below.)
      console.log(`\n[${timeNow()}] Removing loads that are no longer on the customer list...`);
      await unpostSafely(context, line => console.log(line));
      if (closed) break;
      try {
        await openBulkPostings(context, page, { waitForever: true });
        setStatus('logged-in', `Watching for exports · last upload ${timeNow()}`);
      } catch (err) {
        if (!closed) console.error(`[${timeNow()}] Could not return to Bulk Postings: ${err.message}`);
      }
      lastActivity = Date.now();
    } else if (dedupeDueAt && Date.now() >= dedupeDueAt) {
      // An upload finished a couple of minutes ago: remove the older copies it replaced.
      dedupeDueAt = 0;
      console.log(`\n[${timeNow()}] Removing older duplicate postings...`);
      await dedupeSafely(context, line => console.log(line));
      if (closed) break;
      try {
        await openBulkPostings(context, page, { waitForever: true });
        setStatus('logged-in', `Watching for exports · last upload ${timeNow()}`);
      } catch (err) {
        if (!closed) console.error(`[${timeNow()}] Could not return to Bulk Postings: ${err.message}`);
      }
      lastActivity = Date.now();
    } else if (!helperOn && Date.now() >= trackingDueAt && readTrackingWatch().length) {
      // Booked Paramount loads: tracking link, pickup ETA, arrived / left the shipper.
      trackingDueAt = Date.now() + TRACKING_CHECK_MS;
      console.log(`
[${timeNow()}] Checking Clarity for booked Paramount loads...`);
      await trackingSafely(context, line => console.log(line));
      if (closed) break;
      try {
        await openBulkPostings(context, page, { waitForever: true });
        setStatus('logged-in', 'Watching for exports');
      } catch (err) {
        if (!closed) console.error(`[${timeNow()}] Could not return to Bulk Postings: ${err.message}`);
      }
      lastActivity = Date.now();
    } else if (runHazmatWatch && Date.now() >= hazmatDueAt) {
      // Make sure no other agency pays more than you on your hazmat lanes.
      hazmatDueAt = Date.now() + HAZMAT_CHECK_MS;
      console.log(`\n[${timeNow()}] Checking hazmat rates against the board...`);
      await hazmatSafely(context, line => console.log(line));
      if (closed) break;
      try {
        await openBulkPostings(context, page, { waitForever: true });
        setStatus('logged-in', 'Watching for exports');
      } catch (err) {
        if (!closed) console.error(`[${timeNow()}] Could not return to Bulk Postings: ${err.message}`);
      }
      lastActivity = Date.now();
    } else if (!removalActive() && Date.now() >= boardSnapshotDueAt) {
      const { BOARD_SNAPSHOT_MS, takeBoardSnapshot } = require('./board-snapshot');
      boardSnapshotDueAt = Date.now() + BOARD_SNAPSHOT_MS;
      try {
        await takeBoardSnapshot(context, line => console.log(line));
      } catch (err) {
        console.error(`[${timeNow()}] Board snapshot failed: ${err.message}`);
      }
      if (closed) break;
      try {
        await openBulkPostings(context, page, { waitForever: true });
        setStatus('logged-in', 'Watching for exports');
      } catch (err) {
        if (!closed) console.error(`[${timeNow()}] Could not return to Bulk Postings: ${err.message}`);
      }
      lastActivity = Date.now();
    } else if (Date.now() - lastActivity > KEEP_ALIVE_MS) {
      // Keep the Landstar session alive while idle, and catch any duplicates left behind.
      await dedupeSafely(context, line => console.log(line));
      if (closed) break;
      try {
        await openBulkPostings(context, page, { waitForever: true });
        setStatus('logged-in', 'Watching for exports');
      } catch (err) {
        if (!closed) console.error(`[${timeNow()}] Keep-alive failed: ${err.message}`);
      }
      lastActivity = Date.now();
    }
    if (uploadPauseMessage) {
      setStatus('logged-in', uploadPauseMessage);
    } else if (dedicatedRates && waiting && !files.length) {
      setStatus('logged-in', `Waiting for the rate worker: ${waiting} export(s) pending. Unchecked files are not posted; after 5 minutes without the rate worker this bot checks them itself.`);
    } else if (reviewFiles(reviewFolder).length) {
      setStatus('logged-in', `${reviewFiles(reviewFolder).length} submitted export(s) need Landstar review in ${reviewFolder}; uploads continue without resending them.`);
    }
    await sleep(WATCH_INTERVAL_MS);
  }
  if (isStopping()) {
    console.log('Landstar bot: OFF');
    process.exit(0);
  }
}

if (teamSupervisor) {
  require('./team-watchdog').supervise();
} else Promise.resolve().then(() => {
  assertPostingEnabled();
  return watchMode ? runWatch() : runOnce();
}).catch(err => {
  console.error('Upload bot failed:', err.message);
  process.exit(1);
});
