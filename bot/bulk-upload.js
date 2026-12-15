// Bulk Postings upload steps, shared by the posting bot (upload.js) and the helper bot
// (helper-upload.js; Daniel 2026-12-08: "make my imports and exports faster"). Moved here
// unchanged from upload.js.
const fs = require('fs');
const path = require('path');
const { closeSuccessfulUploadConfirmation } = require('./upload-completion');

// Landstar's check (validateBatch) or post (createAvailableLoads) step answered with a final error,
// e.g. "500: Attempted to divide by zero" (2026-12-08): no result window will follow. Gateway
// errors (502/503/504) and timeouts are NOT final: Landstar sometimes finishes those later, so the
// bot keeps waiting for them as before.
function isFinalRefusal(url, status, body = '') {
  if (!/bulkUpload\/(validateBatch|createAvailableLoads)\//i.test(String(url || ''))) return false;
  if (!(status >= 400) || [502, 503, 504].includes(status)) return false;
  return !/time\s*-?\s*out|timed out|gateway/i.test(String(body || ''));
}

function assertPostingEnabled() {
  const policy = JSON.parse(fs.readFileSync(path.join(__dirname, 'automation-policy.json'), 'utf8'));
  if (policy.automaticPostingEnabled === false) throw new Error('Automatic posting is paused by request. No loads will be uploaded or refreshed.');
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

async function waitForUploadToFinish(page, { batchCheck = null } = {}) {
  // Landstar processes one file at a time. Wait for the upload to process and
  // the modal (and its close animation) to fully clear before the next file.
  // Landstar's result window is the sign the file is done, so the bot waits for it directly
  // (Daniel 2026-12-05: faster exports). It no longer first waits for the page to go quiet
  // (up to 60 seconds) or sits 4 seconds after it; the overlay check below still waits as
  // long as the window takes to close.

  // Wait for Landstar's result window: moving on or reloading before it shows leaves the
  // file's loads as unposted drafts. Success stays open until Done is clicked; a partial
  // result is closed here and its error drafts are filed by the draft check.
  const outcome = await closeSuccessfulUploadConfirmation(page, { batchCheck });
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
  // Landstar's batch for this file (bot/upload-batch-watch.js): confirms the upload from Landstar's
  // own data when its result window does not come (Daniel 2026-12-08).
  const batchWatch = require('./upload-batch-watch');
  const batch = batchWatch.newBatchTracker();
  const onRequest = request => {
    try { batchWatch.noteRequest(batch, request.url(), request.postData(), request.headers()['content-type'], Date.now(), request.method()); } catch { /* never break an upload */ }
  };
  page.on('request', onRequest);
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
      batchWatch.noteResponse(batch, request.method(), response.url(), response.status(), body);
      replies.push(`${request.method()} ${response.url().replace(/^https?:\/\/[^/]+/, '').split('?')[0]} -> ${response.status()}${body ? `: ${body}` : ''}`);
      // A final "no" from Landstar's check or post step: stop waiting for a result window that
      // will not come (upload-completion.js; Daniel 2026-12-08).
      if (isFinalRefusal(response.url(), response.status(), body)) {
        await page.evaluate(() => { window.__tmsUploadRefused = window.__tmsUploadRefused || Date.now(); }).catch(() => {});
      }
    } catch { /* never let recording break an upload */ }
  };
  page.on('response', onResponse);
  // The file or its check step failed with no answer at all (connection dropped): the same as an error
  // answer for the batch watch (status 0), and it is said in the log like Landstar's other replies.
  const onRequestFailed = request => {
    try {
      if (request.method() === 'GET' || !/landstaronline\.com\/loadboards\/v1\/bulkUpload(\/validateBatch\/[^/?]+)?\/?(\?|$)/i.test(request.url())) return;
      batchWatch.noteResponse(batch, request.method(), request.url(), 0, '');
      replies.push(`${request.method()} ${request.url().replace(/^https?:\/\/[^/]+/, '').split('?')[0]} -> no answer (${request.failure()?.errorText || 'request failed'})`);
    } catch { /* never let recording break an upload */ }
  };
  page.on('requestfailed', onRequestFailed);
  // A refusal recorded for the previous file must not end this file's wait.
  await page.evaluate(() => { window.__tmsUploadRefused = 0; }).catch(() => {});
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

  // The same Upload-button click as above, for the bot's one retry when nothing was sent.
  const clickUpload = () => page.evaluate(() => {
    const up = Array.from(document.querySelectorAll('button')).filter(b => (b.innerText || '').trim().toLowerCase() === 'upload').pop();
    if (up && !up.disabled) { up.click(); return true; }
    return false;
  });
  const batchCheck = () => batchWatch.checkBatch(page, batch, console.log, { clickUpload });
  Object.defineProperty(batchCheck, 'lastStatus', { get: () => batch.nudgeStatus || batch.createStatus });
  Object.defineProperty(batchCheck, 'handoffReason', { get: () => batch.handoffReason || '' });
  Object.defineProperty(batchCheck, 'noBatch', { get: () => batch.noBatch === true });
  await waitForUploadToFinish(page, { batchCheck });
  console.log(`  Done: ${fileName}`);
  return { batchId: batch.id };
  } catch (error) {
    if (replies.length) {
      error.message += ` Landstar replied: ${replies.join(' || ')}`;
      // Also kept next to the file in the review folder, in full.
      try { fs.writeFileSync(`${filePath.replace(/\.xlsx$/i, '')} - Landstar reply.txt`, replies.join('\n\n')); } catch { /* best effort */ }
    }
    throw error;
  } finally {
    page.off('response', onResponse);
    page.off('requestfailed', onRequestFailed);
    page.off('request', onRequest);
  }
}

module.exports = {
  BULK_POSTINGS_URL, assertPostingEnabled, uploadSpreadsheetButton, bulkPostingsLoading,
  waitForBulkPostingsReady, describeUploadButtons, waitForUploadToFinish, closeLeftoverDialogs, uploadOne, isFinalRefusal
};
