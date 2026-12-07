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
function assertPostingEnabled() {
  const policy = JSON.parse(fs.readFileSync(path.join(__dirname, 'automation-policy.json'), 'utf8'));
  if (policy.automaticPostingEnabled === false) throw new Error('Automatic posting is paused by request. No loads will be uploaded or refreshed.');
}

// Before uploading, raise each load's rate to beat other agencies' postings on
// the same lane and pickup date (see rate-check.js). Skip with --no-rate-check.
const runRateCheck = !process.argv.includes('--no-rate-check');
const dedicatedRates = process.argv.includes('--dedicated-rates');
if (dedicatedRates && !runRateCheck) throw new Error('--dedicated-rates cannot be combined with --no-rate-check.');
const { withExportOwnership } = require('./rate-work');
const crypto = require('crypto');
const { removeDuplicatePostings } = require('./dedupe');
const { processUnpostQueue } = require('./unpost');
const { readQueue: readUnpostQueue, readAssignQueue } = require('./status-server');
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
  if (!readAssignQueue().length) return;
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

const BULK_POSTINGS_URL = 'https://portal.landstaronline.com/agent/bulk-postings';

// Bulk Postings' "Upload Spreadsheet" button. Found by its old hidden label or by the words
// on it: on 2026-11-27 the label stopped matching and every upload stopped with "upload
// window did not open", though the button was still on the page.
const UPLOAD_BUTTON_SELECTOR = 'button[aria-label="Upload Template Spreadsheet"], button:has-text("Upload Spreadsheet")';
function uploadSpreadsheetButton(page) {
  return page.locator(UPLOAD_BUTTON_SELECTOR).first();
}

// Is Landstar's page still loading? A spinner or progress bar on screen (Angular Material, or
// any role="progressbar").
const LOADING_SELECTOR = 'mat-spinner, mat-progress-spinner, mat-progress-bar, .mat-mdc-progress-spinner, .mat-progress-spinner, [role="progressbar"], .spinner, .loader, .loading-indicator';
async function bulkPostingsLoading(page) {
  return page.evaluate(selector => Array.from(document.querySelectorAll(selector)).some(element => {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) !== 0;
  }), LOADING_SELECTOR).catch(() => false);
}

// Waits until Bulk Postings has finished loading: no spinner on screen and the network quiet,
// checked twice a few seconds apart (Landstar shows the spinner again between requests).
// Gives up after timeoutMs. Returns { ready, waitedMs }.
async function waitForBulkPostingsReady(page, timeoutMs) {
  const started = Date.now();
  let calmChecks = 0;
  while (Date.now() - started < timeoutMs) {
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    const loading = await bulkPostingsLoading(page);
    const button = await uploadSpreadsheetButton(page).isVisible().catch(() => false);
    const input = Boolean(await page.$('input[type=file]').catch(() => null));
    calmChecks = !loading && (button || input) ? calmChecks + 1 : 0;
    if (calmChecks >= 2) return { ready: true, waitedMs: Date.now() - started };
    await page.waitForTimeout(2500);
  }
  return { ready: false, waitedMs: Date.now() - started };
}

// What the bot sees on Bulk Postings when the upload window will not open (for the log).
async function describeUploadButtons(page) {
  return page.evaluate(() => Array.from(document.querySelectorAll('button'))
    .filter(button => /upload/i.test(`${button.innerText} ${button.getAttribute('aria-label') || ''}`))
    .map(button => `"${button.innerText.trim()}" aria-label=${JSON.stringify(button.getAttribute('aria-label'))}${button.disabled ? ' (disabled)' : ''}`)
    .join('; ')).catch(() => '') || 'no upload button on the page';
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

async function waitForUploadToFinish(page) {
  // Landstar processes one file at a time. Wait for the upload to process and
  // the modal (and its close animation) to fully clear before the next file.
  // Landstar's result window is the sign the file is done, so the bot waits for it directly
  // (Daniel 2026-12-05: faster exports). It no longer first waits for the page to go quiet
  // (up to 60 seconds) or sits 4 seconds after it; the overlay check below still waits as
  // long as the window takes to close.

  // Wait for Landstar's result window: moving on or reloading before it shows leaves the
  // file's loads as unposted drafts. Success stays open until Done is clicked; a partial
  // result is closed here and its error drafts are filed by the draft check.
  const outcome = await closeSuccessfulUploadConfirmation(page);
  if (outcome.state === 'partial') await closeLeftoverDialogs(page);
  await page.waitForTimeout(1000);

  // Confirm the upload button is clickable again (no overlay intercepting).
  const btn = uploadSpreadsheetButton(page);
  for (let i = 0; i < 10; i++) {
    if (await page.$('.cdk-overlay-backdrop') === null) break;
    await page.waitForTimeout(1000);
  }
  await btn.waitFor({ state: 'visible', timeout: 30000 });
}

// Closes Landstar dialogs left open on Bulk Postings (upload results, error panels) with their
// own Done / Close / OK button or Escape. Never clicks Delete, Upload or Submit.
async function closeLeftoverDialogs(page) {
  if (!(await page.$('.cdk-overlay-backdrop').catch(() => null))) return;
  await page.evaluate(() => {
    for (const pane of document.querySelectorAll('.cdk-overlay-pane, [role="dialog"]')) {
      const button = Array.from(pane.querySelectorAll('button'))
        .find(item => /^(done|close|ok|cancel|x|×)$/i.test(item.innerText.trim() || item.getAttribute('aria-label') || '') && !item.disabled);
      if (button) button.click();
    }
  }).catch(() => {});
  await page.keyboard.press('Escape').catch(() => {});
  for (let i = 0; i < 10; i += 1) {
    if (!(await page.$('.cdk-overlay-backdrop').catch(() => null))) return;
    await page.waitForTimeout(500);
  }
}

async function uploadOne(page, filePath) {
  assertPostingEnabled();
  const fileName = path.basename(filePath);
  console.log(`  Uploading: ${fileName}`);
  // Landstar's own (PCMiler) miles into "Bill as Miles" first (bot/landstar-miles.js). Never blocks the upload.
  const miles = await require('./landstar-miles').fillLandstarMiles(page, filePath, { log: line => console.log(line) });
  if (miles.changed.length) {
    try { require('./status-server').reportLandstarMiles(miles.changed); } catch { /* the TMS just keeps its miles */ }
  }

  // The page has two states:
  //  - Empty ("No postings available"): an inline dropzone with a file input.
  //  - Has postings: an "Upload Spreadsheet" button that opens a modal.
  // After each upload the page re-renders, so always re-query for a fresh,
  // attached file input; only click the button if none is present.
  // Right after a Landstar sign-in, Bulk Postings loads every posting (about 1,000) behind a
  // spinner, and Upload Spreadsheet does nothing until that is done. On a slow Landstar day
  // that took 20+ minutes (2026-11-27, 8:41 and 10:34 AM): the bot clicked during the load,
  // reloaded the page halfway (which started the load over) and failed every file. So: wait
  // for the page to finish loading before each click, and reload only as a last resort.
  let fileInput = null;
  for (let attempt = 0; attempt < 4 && !fileInput; attempt++) {
    // A window left over from the previous file (e.g. "10 of 12 Loads were successfully
    // created", which that file was already flagged for) covers the page and blocks the
    // Upload Spreadsheet button: close it first.
    await closeLeftoverDialogs(page);
    if (attempt === 3) {
      console.log('    Bulk Postings still does not open the upload window: reloading it.');
      await page.goto(BULK_POSTINGS_URL, { waitUntil: 'domcontentloaded' }).catch(() => {});
    }
    const ready = await waitForBulkPostingsReady(page, attempt === 3 ? 4 * 60 * 1000 : 2 * 60 * 1000);
    if (ready.waitedMs > 15000) {
      console.log(`    Waited ${Math.round(ready.waitedMs / 1000)}s for Bulk Postings to finish loading${ready.ready ? '' : ' (still loading)'}.`);
    }
    fileInput = await page.$('input[type=file]');
    if (fileInput) break;
    // No input yet: click the Upload Spreadsheet button to open the modal.
    await uploadSpreadsheetButton(page).click({ timeout: 10000 }).catch(() => {});
    try {
      fileInput = await page.waitForSelector('input[type=file]', { state: 'attached', timeout: 15000 });
    } catch {
      await page.waitForTimeout(3000);
    }
  }
  if (!fileInput) {
    // Nothing was attached, so Landstar never received this file: it can safely be tried again.
    console.log(`    Upload buttons on Bulk Postings: ${await describeUploadButtons(page)}`);
    console.log(`    Page still loading: ${await bulkPostingsLoading(page) ? 'yes (spinner on screen)' : 'no'}`);
    const error = new Error('Landstar\'s upload window did not open (no file input). The file was NOT sent.');
    error.notSubmitted = true;
    throw error;
  }

  // Record Landstar's replies to the upload (its reasons for rejecting loads are in them; the
  // "Upload Unsuccessful" window gives none and leaves no error drafts - AMERI, 2026-11-25).
  const replies = [];
  const onResponse = async response => {
    try {
      const request = response.request();
      if (request.method() === 'GET' || !/landstaronline\.com\/(loadboards|api)\//i.test(response.url())) return;
      const body = (await response.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 3000);
      // Landstar's "post the batch" step failed (504/500 on slow days): keep the page's own call so
      // the draft check can repeat it (bot/batch-post.js, Daniel 2026-12-07).
      if (/createAvailableLoads\//i.test(response.url()) && response.status() >= 500) {
        try {
          require('./batch-post').recordFailedCreate({ url: response.url(), body: request.postData(), contentType: request.headers()['content-type'] });
        } catch { /* the draft check still tries the batch without it */ }
      }
      replies.push(`${request.method()} ${response.url().replace(/^https?:\/\/[^/]+/, '').split('?')[0]} -> ${response.status()}${body ? `: ${body}` : ''}`);
    } catch { /* never let recording break an upload */ }
  };
  page.on('response', onResponse);
  try {

  // Attach the file.
  await fileInput.setInputFiles(filePath);
  await page.waitForTimeout(1500);

  // If an enabled "Upload" button is present (modal flow), click it via DOM to
  // avoid the dialog surface intercepting Playwright's pointer hit-test. In the
  // inline-dropzone flow the file uploads on selection, so there may be none.
  const hasUploadBtn = await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const up = btns.filter(b => (b.innerText || '').trim().toLowerCase() === 'upload').pop();
    if (up && !up.disabled) { up.click(); return true; }
    return false;
  });
  if (!hasUploadBtn) {
    // No upload button: wait briefly in case one enables after file selection.
    await page.waitForFunction(() => {
      const btns = Array.from(document.querySelectorAll('button'));
      const up = btns.filter(b => (b.innerText || '').trim().toLowerCase() === 'upload').pop();
      if (up && !up.disabled) { up.click(); return true; }
      return false;
    }, { timeout: 8000 }).catch(() => {});
  }

  await waitForUploadToFinish(page);
  console.log(`  Done: ${fileName}`);
  } catch (error) {
    if (replies.length) {
      error.message += ` Landstar replied: ${replies.join(' || ')}`;
      // Also kept next to the file in the review folder, in full.
      try { fs.writeFileSync(`${filePath.replace(/\.xlsx$/i, '')} - Landstar reply.txt`, replies.join('\n\n')); } catch { /* best effort */ }
    }
    throw error;
  } finally {
    page.off('response', onResponse);
  }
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
    let portalSince = 0;
    for (;;) {
      if (context.pages().length === 0) throw new Error('The bot window was closed.');
      // "Logging you in... should disappear in a few seconds" (signin-callback) that never finishes.
      const onCallback = /portal\.landstaronline\.com\/signin-callback/i.test(page.url());
      callbackSince = onCallback ? (callbackSince || Date.now()) : 0;
      const stuckOnCallback = onCallback && Date.now() - callbackSince > 20000;
      // "Sorry, you're not authorized to use this application" (no login form), or the stuck
      // "Logging you in" page: opening the portal home signs in again. After 3 tries it's left to Daniel.
      if ((/portal\.landstaronline\.com\/unauthorized/i.test(page.url()) || stuckOnCallback) && unauthorizedTries < 3) {
        callbackSince = 0;
        unauthorizedTries += 1;
        console.log(`  Landstar's sign-in got stuck ("not authorized" / "Logging you in"); opening the portal again (try ${unauthorizedTries} of 3)...`);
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
        }
      } else if (/www\.landstaronline\.com\/public\/login\.aspx/i.test(page.url())
        && await require('./landstar-login').trySavedLogin(page, line => console.log(line)).catch(() => false)) {
        // Signed in with the saved sign-in (bot/landstar-login.js, Daniel 2026-12-04): back to Bulk Postings.
        await page.goto(BULK_POSTINGS_URL, { waitUntil: 'domcontentloaded' }).catch(() => {});
        continue;
      } else if (!asked) {
        asked = true;
        setStatus('signing-in', 'Log in to Landstar in the bot window');
        console.log('\n>>> ACTION NEEDED: A browser window is open on the Landstar login page.');
        console.log('>>> Log in with your User-ID and password. The bot opens Bulk Postings and continues by itself.');
        console.log('>>> Do not close the window.\n');
        await raiseWindow(page);
      }
      try {
        await uploadBtn.waitFor({ state: 'visible', timeout: 5000 });
        break;
      } catch (err) {
        if (!waitForever && Date.now() > giveUpAt) throw err;
        // Signed in but Landstar's page never shows the upload button (2026-11-30: Landstar's
        // servers timed out all morning and Ivan's bot waited here for hours, so his booked loads
        // were never assigned). Waiting forever is only for a login; give up and try next round.
        if (portalSince && Date.now() - portalSince > PORTAL_PAGE_WAIT_MS) throw new Error('Landstar\'s Bulk Postings page did not load in 5 minutes (Landstar may be down); trying again shortly.');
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
async function processFiles(context, page, files, { waitForever = false } = {}) {
  return withExportOwnership(files, async () => {
  if (dedicatedRates && files.some(file => !isPrechecked(file))) {
    throw new Error('Waiting for the dedicated rate worker. Unchecked exports will not be posted.');
  }
  await openBulkPostings(context, page, { waitForever });
  await assertUploadReady(page, reviewFolder);
  // Files the helper bot already rate-checked (and that haven't changed since) skip the check.
  const toCheck = files.filter(file => !isPrechecked(file));
  if (toCheck.length < files.length) console.log(`  ${files.length - toCheck.length} file(s) already rate-checked by the helper bot.`);
  if (runRateCheck && !dedicatedRates && toCheck.length) {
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
  console.log(`Landstar bot: ON (watch mode) - version 2026-11-30 - posting code ${OWN_POSTING_CODES.join(', ')} (never skips its own loads)`);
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

  while (!closed) {
    // Teammates: their Google Chat bot runs next to this one while it is turned on in the TMS.
    if (autoUpdate) require('./team-chat').keepTeamChatBot();
    // Teammates: the live-posting rate sweep runs next to this bot (bot/team-rates.js).
    if (autoUpdate) require('./team-rates').keepTeamRateWorker();
    // Teammates: their own removal bot runs next to this one too (bot/team-removal.js, 2026-12-04).
    if (autoUpdate) require('./team-removal').keepTeamRemovalBot();
    // Teammates: status and work through the TMS website's server (bot/team-cloud.js), every minute.
    if (autoUpdate) void require('./team-cloud').syncTeamCloud().catch(() => {});
    if (autoUpdate && !updateWaiting && Date.now() >= updateCheckAt) {
      updateCheckAt = Date.now() + 30 * 60 * 1000;
      updateWaiting = await require('./update').updateAvailable().catch(() => false);
      if (updateWaiting) console.log(`\n[${timeNow()}] A bot update is ready; it installs as soon as nothing is uploading.`);
    }
    if (updateWaiting && Date.now() - lastActivity > 60 * 1000) {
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
    if (Date.now() >= cleanupDueAt) {
      cleanupDueAt = Date.now() + 6 * 60 * 60 * 1000;
      try { cleanOldExports(); } catch (err) { console.error(`Cleanup failed: ${err.message}`); }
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
    files = hotFirst(files
      .filter(file => !isLockedByHelper(file)) // the helper is rate-checking these right now
      .filter(file => !dedicatedRates || isPrechecked(file)))
      .slice(0, WATCH_BATCH_FILES);

    const helperOn = helperActive();
    if (!helperOn && hasDueMercuryGateJob() && !readAssignQueue().length) {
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
    } else if (!helperOn && readAssignQueue().length) {
      // Loads just booked in the TMS come first: put the truck on them in Landstar.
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
    } else if (!readAssignQueue().length && !reviewFiles(reviewFolder).length && await processRefresh(context, {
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
        const failed = await processFiles(context, page, files, { waitForever: true });
        uploadPauseMessage = '';
        failed.forEach(file => failures.set(keys.get(file), (failures.get(keys.get(file)) || 0) + 1));
        const uploaded = files.length - failed.length;
        console.log(`[${timeNow()}] Uploaded ${uploaded} file(s)${failed.length ? `, ${failed.length} need Landstar review` : ''}. Watching...`);
        setStatus('logged-in', failed.length ? `${failed.length} submitted export(s) need Landstar review; continuing` : `Watching for exports · last upload ${timeNow()}`);
        if (uploaded > 0 && runDedupe) dedupeDueAt = Date.now() + DEDUPE_DELAY_MS;
      } catch (err) {
        if (closed) break;
        console.error(`[${timeNow()}] Uploads stopped: ${err.message}`);
        uploadPauseMessage = err.message;
        uploadBlockedUntil = Date.now() + 30000;
        setStatus('logged-in', err.message);
      }
      lastActivity = Date.now();
    } else if ((readUnpostQueue().length || require('./mass-unpost').readMassUnpost().pending) && !removalActive()) {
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
      setStatus('logged-in', `Waiting for the rate worker: ${waiting} export(s) pending. Unchecked files are not posted.`);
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
