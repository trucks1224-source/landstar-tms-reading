// Waits for Landstar's own result window after a file is sent: "TMS Loads Upload Complete"
// (every load created; Done is clicked) or "... Partially Complete" (some loads became error
// drafts; returned so the draft check can file it for review).
//
// No result window on screen is NOT success. Landstar keeps a file's loads as hidden drafts
// while it posts them; the result window comes only when it is finished. On 11/23 the bot took
// "no window yet" as done, moved to the next file and reloaded Bulk Postings, and Landstar left
// 224 good loads (9 files) as unposted drafts - the "226 Errors" on Bulk Postings.
// 12 minutes (was 4; Daniel 2026-12-07: "how can we stop the errors from happening"): on a slow
// Landstar day it took longer than 4 minutes to post a 25-load file, the bot gave up and reloaded
// Bulk Postings, and the rest of that file stayed as unposted drafts ("31 errors"). Normal days
// still finish in a minute or two; only a slow file waits longer.
const RESULT_TIMEOUT_MS = 12 * 60 * 1000;

// batchCheck (optional, bot/upload-batch-watch.js): called every BATCH_CHECK_MS while no window has
// come; 'posted' or 'partial' from Landstar's own batch data ends the wait like the window would.
const BATCH_CHECK_MS = 30 * 1000;

async function closeSuccessfulUploadConfirmation(page, { timeout = RESULT_TIMEOUT_MS, batchCheck = null, checkEvery = BATCH_CHECK_MS } = {}) {
  let result;
  const deadline = Date.now() + timeout;
  try {
    for (;;) {
      const left = deadline - Date.now();
      if (left <= 0) throw new Error('Timeout waiting for the result window');
      try {
        result = await page.waitForFunction(resultWindowState, null, { timeout: batchCheck ? Math.min(checkEvery, left) : left });
        break;
      } catch (error) {
        if (!/timeout|timed out/i.test(error.message) || !batchCheck || Date.now() >= deadline) throw error;
        const state = await batchCheck().catch(() => 'waiting');
        if (state === 'posted') {
          await closeOpenResult(page);
          return { state: 'confirmed', byBatch: true };
        }
        if (state === 'partial') return { state: 'partial', byBatch: true };
        if (state === 'handoff') {
          // Landstar's post step failed and the bot's own try did not finish it (Daniel 2026-12-10:
          // files waited 12 minutes each): the file goes to review and the next file goes now.
          await closeOpenResult(page);
          const seconds = Math.round((Date.now() - (deadline - timeout)) / 1000);
          // batchCheck.handoffReason (12/15): Landstar answered the file or its check step with an error
          // and its page stopped; noBatch: it made no batch at all, so the review check may send the
          // file's loads again sooner (bot/review-settle.js).
          const handoff = new Error(batchCheck.handoffReason
            ? `${batchCheck.handoffReason}; the bot moved on after ${seconds} seconds. The review check sends its loads again if they do not show on the board.`
            : `Landstar's post step did not finish (it answered ${batchCheck.lastStatus ? `HTTP ${batchCheck.lastStatus}` : 'with an error'}); the bot moved on after ${seconds} seconds. Its loads are posted by the draft check and confirmed from the board.`);
          handoff.handedOff = true;
          if (batchCheck.noBatch) handoff.noBatch = true;
          throw handoff;
        }
        if (state === 'not-sent') {
          // Landstar never received the file (no upload request went out): close its upload
          // window; the file goes back and is tried again (upload-safety.js notSubmitted).
          await closeOpenResult(page);
          const notSent = new Error(`Landstar's upload window stayed open and the file was NOT sent (no reply from Landstar after ${Math.round((Date.now() - (deadline - timeout)) / 1000)} seconds); it will be tried again.`);
          notSent.notSubmitted = true;
          throw notSent;
        }
      }
    }
  } catch (error) {
    if (error.notSubmitted || error.handedOff || !/timeout|timed out/i.test(error.message)) throw error;
    // Say what Landstar did show (an error window or message), so the real reason is in the
    // log before the page is reloaded (Daniel, 2026-11-25: AMERI uploads hung with no reason).
    const shown = await readShownMessages(page);
    throw new Error(`Landstar never showed the upload result (Complete / Partially Complete) within ${Math.round(timeout / 1000)} seconds; its loads may still be unposted drafts.${shown ? ` Landstar showed: ${shown}` : ' No Landstar message was on screen.'}`);
  }
  return finishOutcome(page, await result.jsonValue());
}

// Landstar's result window, read in the page (for waitForFunction): an outcome object, or false.
function resultWindowState() {
  const dialogs = document.querySelectorAll('.cdk-overlay-pane, [role="dialog"]');
  for (const dialog of dialogs) {
    const text = dialog.innerText || '';
    if (/TMS Loads Upload Partially Complete/i.test(text)) return { state: 'partial', text };
    // Every load rejected: nothing was posted (AMERI, 2026-11-25).
    if (/TMS Loads Upload Unsuccessful/i.test(text)) return { state: 'unsuccessful', text: text.replace(/\s+/g, ' ').trim() };
    if (!/TMS Loads Upload Complete/i.test(text)) continue;
    const match = text.match(/(\d+)\s+of\s+(\d+)\s+Loads were successfully created/i);
    if (!match || Number(match[1]) === 0 || Number(match[1]) !== Number(match[2])) {
      return { state: 'incomplete', text };
    }
    const button = Array.from(dialog.querySelectorAll('button'))
      .find(item => item.innerText.trim().toLowerCase() === 'done' && !item.disabled);
    if (!button) return { state: 'missing-button' };
    button.click();
    return { state: 'confirmed', created: Number(match[1]) };
  }
  // Landstar already answered the upload with an error (bulk-upload.js uploadOne): after 20
  // seconds with no result window, none will come, so stop waiting (Daniel 2026-12-08: a
  // "divide by zero" refusal kept the bot waiting 12 minutes while the export sat behind it).
  // The 20 seconds leave room for a Partially Complete window that still posts the good loads.
  const refusedAt = typeof window === 'undefined' ? 0 : Number(window.__tmsUploadRefused) || 0;
  if (refusedAt && Date.now() - refusedAt > 20000) return { state: 'refused' };
  return false;
}

// What to do with the window's outcome (unchanged from before the batch check).
async function finishOutcome(page, outcome) {
  if (outcome.state === 'refused') {
    throw new Error('Landstar answered the upload with an error, so no result window will come; the bot stopped waiting.');
  }
  if (outcome.state === 'unsuccessful') {
    // The window stays open (its only button opens Landstar's correction page) so it can be read.
    throw new Error(`Landstar rejected the upload: ${outcome.text}`);
  }
  if (outcome.state === 'incomplete') {
    throw new Error(`Landstar did not confirm every load was created: ${outcome.text}`);
  }
  if (outcome.state === 'missing-button') {
    throw new Error('Landstar reported an upload complete, but its Done button was unavailable.');
  }
  if (outcome.state === 'partial') return outcome;
  await page.waitForFunction(
    () => !document.querySelector('.cdk-overlay-backdrop'),
    null,
    { timeout: 60000 }
  );
  return outcome;
}

// Close Landstar's window if one is open (its own Done / Close / OK / Cancel button; never Delete,
// Upload or Submit) so the next file can be uploaded.
async function closeOpenResult(page) {
  await page.evaluate(() => {
    for (const pane of document.querySelectorAll('.cdk-overlay-pane, [role="dialog"]')) {
      const button = Array.from(pane.querySelectorAll('button'))
        .find(item => /^(done|close|ok|cancel)$/i.test((item.innerText || '').trim()) && !item.disabled);
      if (button) button.click();
    }
  }).catch(() => {});
  await page.waitForTimeout(1000).catch(() => {});
  if (await page.$('.cdk-overlay-backdrop').catch(() => null)) await page.keyboard.press('Escape').catch(() => {});
}

// Text of the windows and messages Landstar has on screen (dialogs, alerts, snack bars, form errors).
async function readShownMessages(page) {
  try {
    const texts = await page.evaluate(() => Array.from(document.querySelectorAll(
      '.cdk-overlay-pane, [role="dialog"], [role="alert"], .mat-mdc-snack-bar-container, .mat-snack-bar-container, mat-error, .mat-mdc-form-field-error, .toast, .error, .alert'
    )).map(node => (node.innerText || '').replace(/\s+/g, ' ').trim()).filter(Boolean));
    return [...new Set(texts)].join(' | ').slice(0, 1500);
  } catch {
    return '';
  }
}

module.exports = { closeSuccessfulUploadConfirmation, readShownMessages, RESULT_TIMEOUT_MS, BATCH_CHECK_MS, resultWindowState };
