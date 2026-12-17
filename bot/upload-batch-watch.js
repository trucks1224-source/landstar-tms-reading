// Confirms an upload from Landstar's own batch data instead of only its result window
// (Daniel 2026-12-08: "Submission outcome unknown" ~10 times in a day; "fix it so it stops happening").
//
// On slow Landstar days the file is accepted (POST bulkUpload -> 201 {batchId, count}) but the
// page's last step (createAvailableLoads) hangs, the "Upload Complete" window never comes, and
// after 12 minutes the bot reported "outcome unknown" while the loads sat as drafts until the
// removal bot posted them. Now, while waiting for the window, the bot reads the batch's drafts
// every 30 seconds:
//   - no drafts left for the batch (after seeing them, or after Landstar said the post step
//     worked)                                      -> the loads are posted: done;
//   - only drafts with Landstar error reasons left -> partial: the error bot deletes and reports
//     them as before;
//   - good drafts still there 4 minutes after upload while Landstar's post step never answered
//     (or failed)                                  -> the bot sends that post step itself once
//     (the same call bot/batch-post.js repeats for stuck batches), then keeps checking.
const NUDGE_AFTER_MS = 4 * 60 * 1000;
// Daniel 2026-12-10 ("how can you make my exports go faster"): five files that day waited the full
// 12 minutes because Landstar's post step (createAvailableLoads) answered 504. Now:
//   - the post step FAILED: the bot sends it itself after FAILED_NUDGE_AFTER_MS (not 4 minutes);
//   - the post step is still running with no answer: sent after HANGING_NUDGE_AFTER_MS;
//   - after the bot's own try, good drafts still there: HANDOFF_AFTER_MS later (or at once when
//     that try failed too) the bot moves on to the next file. The file waits in the upload-review
//     folder; the draft check (batch-post.js) repeats the post step and review-settle.js clears the
//     file from the board, or sends only its missing loads again.
const FAILED_NUDGE_AFTER_MS = 60 * 1000;
// Daniel 2026-12-16 ("move on after 2 minutes when Landstar stalls"): 1 minute each (were 2 and 2): a file whose post step
// hangs now waits about 2 minutes, not 5 to 7; the draft check and the review check still post and confirm its loads.
const HANGING_NUDGE_AFTER_MS = 60 * 1000;
const HANDOFF_AFTER_MS = 60 * 1000;
// Landstar's upload window can stay open with the file attached and nothing sent (AMERI, 12/08:
// "Upload your spreadsheet here..." still on screen 12 minutes later, no Landstar reply at all).
// Nothing sent after RECLICK_AFTER_MS: click its Upload button once more. Still nothing after
// NOT_SENT_AFTER_MS: the file never reached Landstar, so it goes back to be tried again.
const RECLICK_AFTER_MS = 45 * 1000;
const NOT_SENT_AFTER_MS = 2 * 60 * 1000;
// Landstar answered with an error BEFORE its post step, and its page stops there (Daniel 2026-12-15,
// "check on my exports": three files in one morning kept the bot waiting the full 12 minutes for a
// result window that could not come, with the newer exports queued behind them):
//   - the file itself (POST bulkUpload) -> 504 at 9:14 AM and 502 at 11:25 AM: no batch, no drafts;
//   - the check step (PUT validateBatch) -> 504 at 10:34 AM: batch 372666 accepted, never checked, and
//     Landstar listed no loads for it.
// All three were still not on the board 12 minutes later and were sent again by the review check.
// Now the bot moves on FAILED_UPLOAD_HANDOFF_MS after the file's error answer (still no batch), or
// FAILED_VALIDATE_HANDOFF_MS after the check step's (still no loads listed for the batch). The file waits
// in the upload-review folder exactly as after the 12 minutes: the review check clears it when its loads
// are on the board or sends the missing ones once more, and the draft check posts loads Landstar still
// makes from it.
const FAILED_UPLOAD_HANDOFF_MS = 90 * 1000;
const FAILED_VALIDATE_HANDOFF_MS = 2 * 60 * 1000;

// -> 'sent' | 'reclick' | 'not-sent' | 'upload-failed' | 'waiting'
function decideSend({ uploadRequestedAt = 0, id = '', startedAt, reclicked = false, uploadFailedAt = 0, now = Date.now() }) {
  if (id) return 'sent';
  // Landstar answered the file with an error and gave no batch.
  if (uploadFailedAt) return now - uploadFailedAt >= FAILED_UPLOAD_HANDOFF_MS ? 'upload-failed' : 'waiting';
  if (uploadRequestedAt) return 'sent';
  if (now - startedAt >= NOT_SENT_AFTER_MS) return 'not-sent';
  if (!reclicked && now - startedAt >= RECLICK_AFTER_MS) return 'reclick';
  return 'waiting';
}

// The check step failed long enough ago, and nothing has been seen of the batch since.
function validateGaveUp({ validateFailedAt = 0, sawDrafts = false, createStatus = 0, now = Date.now() }) {
  const createOk = createStatus >= 200 && createStatus < 300;
  return Boolean(validateFailedAt) && !sawDrafts && !createOk && now - validateFailedAt >= FAILED_VALIDATE_HANDOFF_MS;
}

// -> 'posted' | 'partial' | 'nudge' | 'handoff' | 'waiting'
function decideBatch({ drafts, sawDrafts, createStatus = 0, createRequestedAt = 0, startedAt, nudged = false, nudgedAt = 0, nudgeStatus = 0, validateFailedAt = 0, now = Date.now() }) {
  const createOk = createStatus >= 200 && createStatus < 300;
  if (!drafts.length) {
    if (sawDrafts || createOk) return 'posted';
    return validateGaveUp({ validateFailedAt, sawDrafts, createStatus, now }) ? 'handoff' : 'waiting';
  }
  const clean = drafts.filter(draft => !draft.reasons.length);
  if (!clean.length) return 'partial';
  if (createOk) return 'waiting';
  if (nudged) {
    const nudgeFailed = nudgeStatus >= 500 || nudgeStatus === 0 || (nudgeStatus >= 400 && nudgeStatus !== 409);
    return nudgeFailed || now - nudgedAt >= HANDOFF_AFTER_MS ? 'handoff' : 'waiting';
  }
  const failed = createStatus >= 500 || (createStatus >= 400 && createStatus !== 409);
  if (failed) return now - startedAt >= FAILED_NUDGE_AFTER_MS ? 'nudge' : 'waiting';
  if (now - startedAt < NUDGE_AFTER_MS && !createRequestedAt) return 'waiting';
  const neverAsked = !createRequestedAt;
  const hanging = createRequestedAt && !createStatus && now - createRequestedAt >= HANGING_NUDGE_AFTER_MS;
  return neverAsked || hanging ? 'nudge' : 'waiting';
}

// The drafts of one batch with their Landstar error reasons, read in the Bulk Postings page.
// -> [{ draftId, reasons: [] }], or null when Landstar could not be read this time.
async function readBatchDrafts(page, batchId) {
  return page.evaluate(async id => {
    let user;
    for (const storage of [sessionStorage, localStorage]) {
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (!/^oidc\.user:/i.test(key)) continue;
        try {
          const candidate = JSON.parse(storage.getItem(key));
          if (candidate?.access_token && candidate.profile?.ls_unique_id) user = candidate;
        } catch { /* keep looking */ }
      }
    }
    if (!user) return null;
    const headers = { Authorization: `Bearer ${user.access_token}`, 'Content-Type': 'application/json' };
    const list = await fetch('/loadboards/v1/bulkUpload/unpostedDrafts?pageIndex=0&pageSize=500', {
      method: 'POST', headers,
      body: JSON.stringify({ loadStatuses: ['Active'], userId: String(user.profile.ls_unique_id), sortColumn: 'PostingNumber', sortType: 'Desc', lockedInRate: false })
    });
    if (!list.ok) return null;
    const mine = ((await list.json()).data || []).filter(draft => String(draft.batchId) === String(id));
    const drafts = [];
    for (const draft of mine) {
      const detail = await fetch(`/loadboards/v1/bulkUpload/batch/${encodeURIComponent(id)}/draft/${encodeURIComponent(draft.draftId)}/details`, { headers });
      const details = detail.ok ? await detail.json().catch(() => null) : null;
      const reasons = (details?.validationErrors || []).flatMap(error => (error?.messages || []).map(message => String(message).trim())).filter(Boolean);
      drafts.push({ draftId: String(draft.draftId), reasons });
    }
    return drafts;
  }, String(batchId)).catch(() => null);
}

// Landstar's post step for the batch, sent the way its page sends it.
async function sendCreate(page, batch) {
  return page.evaluate(async ({ batchId, body, contentType }) => {
    let user;
    for (const storage of [sessionStorage, localStorage]) {
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (!/^oidc\.user:/i.test(key)) continue;
        try { const candidate = JSON.parse(storage.getItem(key)); if (candidate?.access_token) user = candidate; } catch { /* next */ }
      }
    }
    if (!user) return { status: 0, text: 'Landstar sign-in is missing' };
    const headers = { Authorization: `Bearer ${user.access_token}` };
    if (body !== null && body !== undefined) headers['Content-Type'] = contentType || 'application/json';
    const response = await fetch(`/loadboards/v1/bulkUpload/createAvailableLoads/${encodeURIComponent(batchId)}`, {
      method: 'POST', headers, ...(body !== null && body !== undefined ? { body } : {})
    });
    return { status: response.status, text: (await response.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300) };
  }, { batchId: batch.id, body: batch.createBody ?? null, contentType: batch.createType || '' })
    .catch(error => ({ status: 0, text: error.message }));
}

// What the upload bot tracks for the file being uploaded (filled from Landstar's replies).
function newBatchTracker(now = Date.now()) {
  return {
    id: '', count: 0, startedAt: now, uploadRequestedAt: 0, reclicked: false, sawDrafts: false, createStatus: 0, createRequestedAt: 0, createBody: null, createType: '', nudged: false, nudgedAt: 0, nudgeStatus: 0,
    // An error answer to the file itself / to the check step (status 0: the request failed with no answer).
    uploadStatus: 0, uploadFailedAt: 0, validateStatus: 0, validateFailedAt: 0,
    // Why the bot moved on, for its log line and the review note; noBatch: Landstar made no batch for the file.
    handoffReason: '', noBatch: false
  };
}

// Landstar's reply/request for the upload -> the tracker.
function noteRequest(batch, url, postData, contentType, now = Date.now(), method = 'POST') {
  const path = String(url || '').replace(/^https?:\/\/[^/]+/, '').split('?')[0];
  // The file itself going to Landstar (it may take a while to answer on slow days).
  if (method === 'POST' && /\/loadboards\/v1\/bulkUpload\/?$/i.test(path)) batch.uploadRequestedAt = batch.uploadRequestedAt || now;
  if (!/bulkUpload\/createAvailableLoads\//i.test(path)) return;
  batch.createRequestedAt = batch.createRequestedAt || now;
  if (postData !== undefined && postData !== null) { batch.createBody = postData; batch.createType = contentType || ''; }
}
// status 0: the request failed without an answer (bulk-upload.js passes Playwright's "requestfailed").
function noteResponse(batch, method, url, status, body, now = Date.now()) {
  const path = String(url || '').replace(/^https?:\/\/[^/]+/, '').split('?')[0];
  const ok = status >= 200 && status < 300;
  if (method === 'POST' && /\/loadboards\/v1\/bulkUpload\/?$/i.test(path)) {
    if (ok) {
      try {
        const parsed = JSON.parse(body);
        if (parsed?.batchId) { batch.id = String(parsed.batchId); batch.count = Number(parsed.count) || 0; }
      } catch { /* not JSON */ }
      batch.uploadFailedAt = 0;
    } else if (!batch.id) {
      // The file got an error answer (502 / 504 on slow days): Landstar gave no batch for it.
      batch.uploadStatus = status;
      batch.uploadFailedAt = batch.uploadFailedAt || now;
    }
  }
  if (/bulkUpload\/validateBatch\//i.test(path)) {
    batch.validateStatus = status;
    batch.validateFailedAt = ok ? 0 : batch.validateFailedAt || now;
  }
  if (/bulkUpload\/createAvailableLoads\//i.test(path)) batch.createStatus = status;
}

const answerOf = status => (status ? `HTTP ${status}` : 'no answer at all');

// One check, for upload-completion.js: 'posted' | 'partial' | 'waiting'.
async function checkBatch(page, batch, log = console.log, { clickUpload = null } = {}) {
  if (!batch) return 'waiting';
  const send = decideSend(batch);
  if (send === 'reclick') {
    batch.reclicked = true;
    const clicked = clickUpload ? await clickUpload().catch(() => false) : false;
    log(`    Landstar has not received the file after ${Math.round(RECLICK_AFTER_MS / 1000)} seconds; ${clicked ? 'clicked Upload again' : 'no Upload button to click'}.`);
    return 'waiting';
  }
  if (send === 'not-sent') return 'not-sent';
  if (send === 'upload-failed') {
    const seconds = Math.round((Date.now() - batch.uploadFailedAt) / 1000);
    batch.noBatch = true;
    batch.handoffReason = `Landstar answered the file with ${answerOf(batch.uploadStatus)} and made no batch for it`;
    log(`    Landstar answered the file with ${answerOf(batch.uploadStatus)} ${seconds} seconds ago and has made no batch for it; the next file goes now (the review check sends its loads again if they do not show on the board).`);
    return 'handoff';
  }
  if (!batch.id) return 'waiting';
  const drafts = await readBatchDrafts(page, batch.id);
  const validateHandoff = () => {
    batch.handoffReason = `Landstar's check step for batch #${batch.id} answered ${answerOf(batch.validateStatus)} and it lists no loads for the batch`;
    log(`    Batch #${batch.id}: Landstar's check step answered ${answerOf(batch.validateStatus)} ${Math.round((Date.now() - batch.validateFailedAt) / 1000)} seconds ago and it still lists no loads for the batch; the next file goes now (the review check sends its loads again if they do not show on the board).`);
    return 'handoff';
  };
  // Landstar could not even be read: after a failed check step that is no reason to keep waiting either.
  if (!drafts) return validateGaveUp(batch) ? validateHandoff() : 'waiting';
  if (drafts.length) batch.sawDrafts = true;
  const decision = decideBatch({ ...batch, drafts });
  if (decision === 'nudge') {
    batch.nudged = true;
    batch.nudgedAt = Date.now();
    const why = batch.createStatus ? `failed (HTTP ${batch.createStatus})` : 'had not finished';
    const answer = await sendCreate(page, batch);
    batch.nudgeStatus = answer.status;
    log(`    Batch #${batch.id}: Landstar's post step ${why}; the bot sent it -> ${answer.status}${answer.status >= 200 && answer.status < 300 ? '' : ` ${answer.text}`}`);
    if (answer.status >= 200 && answer.status < 300) batch.createStatus = answer.status;
    return 'waiting';
  }
  if (decision === 'handoff') {
    if (!drafts.length) return validateHandoff();
    log(`    Batch #${batch.id}: ${drafts.length} load(s) still waiting on Landstar's post step; the next file goes now (the draft check posts them, the review check confirms them on the board).`);
    return 'handoff';
  }
  if (decision === 'posted') log(`    Batch #${batch.id}: Landstar has no drafts left for it; its ${batch.count ? `${batch.count} ` : ''}load(s) are posted.`);
  if (decision === 'partial') log(`    Batch #${batch.id}: only drafts with Landstar errors are left (${drafts.length}); the error bot reports them.`);
  return decision === 'posted' || decision === 'partial' ? decision : 'waiting';
}

module.exports = { decideBatch, decideSend, validateGaveUp, FAILED_UPLOAD_HANDOFF_MS, FAILED_VALIDATE_HANDOFF_MS, RECLICK_AFTER_MS, NOT_SENT_AFTER_MS, readBatchDrafts, sendCreate, newBatchTracker, noteRequest, noteResponse, checkBatch, NUDGE_AFTER_MS, FAILED_NUDGE_AFTER_MS, HANGING_NUDGE_AFTER_MS, HANDOFF_AFTER_MS };
