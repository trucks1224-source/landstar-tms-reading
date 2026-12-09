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
// Landstar's upload window can stay open with the file attached and nothing sent (AMERI, 12/08:
// "Upload your spreadsheet here..." still on screen 12 minutes later, no Landstar reply at all).
// Nothing sent after RECLICK_AFTER_MS: click its Upload button once more. Still nothing after
// NOT_SENT_AFTER_MS: the file never reached Landstar, so it goes back to be tried again.
const RECLICK_AFTER_MS = 45 * 1000;
const NOT_SENT_AFTER_MS = 2 * 60 * 1000;

// -> 'sent' | 'reclick' | 'not-sent' | 'waiting'
function decideSend({ uploadRequestedAt = 0, id = '', startedAt, reclicked = false, now = Date.now() }) {
  if (uploadRequestedAt || id) return 'sent';
  if (now - startedAt >= NOT_SENT_AFTER_MS) return 'not-sent';
  if (!reclicked && now - startedAt >= RECLICK_AFTER_MS) return 'reclick';
  return 'waiting';
}

// -> 'posted' | 'partial' | 'nudge' | 'waiting'
function decideBatch({ drafts, sawDrafts, createStatus = 0, createRequestedAt = 0, startedAt, nudged = false, now = Date.now() }) {
  const createOk = createStatus >= 200 && createStatus < 300;
  if (!drafts.length) return sawDrafts || createOk ? 'posted' : 'waiting';
  const clean = drafts.filter(draft => !draft.reasons.length);
  if (!clean.length) return 'partial';
  if (nudged || createOk || now - startedAt < NUDGE_AFTER_MS) return 'waiting';
  const neverAsked = !createRequestedAt;
  const failed = createStatus >= 500 || (createStatus >= 400 && createStatus !== 409);
  const hanging = createRequestedAt && !createStatus && now - createRequestedAt >= NUDGE_AFTER_MS;
  return neverAsked || failed || hanging ? 'nudge' : 'waiting';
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
  return { id: '', count: 0, startedAt: now, uploadRequestedAt: 0, reclicked: false, sawDrafts: false, createStatus: 0, createRequestedAt: 0, createBody: null, createType: '', nudged: false };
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
function noteResponse(batch, method, url, status, body) {
  const path = String(url || '').replace(/^https?:\/\/[^/]+/, '').split('?')[0];
  if (method === 'POST' && /\/loadboards\/v1\/bulkUpload\/?$/i.test(path) && status >= 200 && status < 300) {
    try {
      const parsed = JSON.parse(body);
      if (parsed?.batchId) { batch.id = String(parsed.batchId); batch.count = Number(parsed.count) || 0; }
    } catch { /* not JSON */ }
  }
  if (/bulkUpload\/createAvailableLoads\//i.test(path)) batch.createStatus = status;
}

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
  if (!batch.id) return 'waiting';
  const drafts = await readBatchDrafts(page, batch.id);
  if (!drafts) return 'waiting';
  if (drafts.length) batch.sawDrafts = true;
  const decision = decideBatch({ ...batch, drafts });
  if (decision === 'nudge') {
    batch.nudged = true;
    const answer = await sendCreate(page, batch);
    log(`    Batch #${batch.id}: Landstar's post step had not finished after 4 minutes; the bot sent it -> ${answer.status}${answer.status >= 200 && answer.status < 300 ? '' : ` ${answer.text}`}`);
    if (answer.status >= 200 && answer.status < 300) batch.createStatus = answer.status;
    return 'waiting';
  }
  if (decision === 'posted') log(`    Batch #${batch.id}: Landstar has no drafts left for it; its ${batch.count ? `${batch.count} ` : ''}load(s) are posted.`);
  if (decision === 'partial') log(`    Batch #${batch.id}: only drafts with Landstar errors are left (${drafts.length}); the error bot reports them.`);
  return decision === 'posted' || decision === 'partial' ? decision : 'waiting';
}

module.exports = { decideBatch, decideSend, RECLICK_AFTER_MS, NOT_SENT_AFTER_MS, readBatchDrafts, sendCreate, newBatchTracker, noteRequest, noteResponse, checkBatch, NUDGE_AFTER_MS };
