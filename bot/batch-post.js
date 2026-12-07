// Posts a stuck upload batch the way Landstar's own page does (Daniel 2026-12-07: "is there any way
// to fix the ones that are on there right now without me doing them manually").
//
// A Bulk Postings upload is three calls by Landstar's page: POST bulkUpload (the file becomes a
// batch of drafts), PUT validateBatch/<batch>, then POST createAvailableLoads/<batch> (the drafts
// become postings). On slow days that last call came back "504 Gateway Timeout" / "500 Execution
// Timeout Expired" and the batch stayed as drafts ("31 errors"), and the page's Post button could
// not be clicked by the bot. Here the bot repeats that last call itself:
//   - the upload bot saves the page's own failed call (its body), so the repeat is the same call;
//   - the removal bot's draft check repeats it for a batch only when EVERY draft in it is a good
//     load to post (no Landstar error, not on the board yet, not ATZ's, no power-only/UPS load),
//     at most 3 times, 10 minutes apart. Posted twice by accident? The duplicate check removes
//     the older copy.
const fs = require('fs');
const path = require('path');

const REQUESTS_FILE = process.env.BATCH_POST_FILE || path.join(__dirname, 'batch-post-requests.json');
const RETRY_EVERY_MS = 10 * 60 * 1000;
const MAX_TRIES = 3;

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
function writeJson(file, value) {
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 1));
  fs.renameSync(temp, file);
}

// The upload bot saw Landstar's page call createAvailableLoads fail: keep the call to repeat it.
function recordFailedCreate({ url, body, contentType }, file = REQUESTS_FILE, now = Date.now()) {
  const batchId = String(url || '').match(/createAvailableLoads\/(\d+)/i)?.[1];
  if (!batchId) return false;
  const all = readJson(file, {});
  all[batchId] = { ...(all[batchId] || {}), batchId, body: body ?? null, contentType: contentType || '', failedAt: now };
  // Forget batches older than 2 days.
  for (const [id, entry] of Object.entries(all)) if (now - Number(entry.failedAt || entry.lastTryAt || 0) > 2 * 86400000) delete all[id];
  writeJson(file, all);
  return true;
}

const isPowerOnly = draft => /\bPOWR\b|power\s*only/i.test(JSON.stringify(draft?.listing || {}));

// Batches the bot may post itself: every draft in the batch is in goodIds (decided "post").
// drafts: readErrorDrafts() entries. -> [{ batchId, draftIds }]
function postableBatches(drafts, goodIds) {
  const good = new Set([...goodIds].map(String));
  const byBatch = new Map();
  for (const draft of drafts || []) {
    const id = String(draft.batchId || '');
    if (!id) continue;
    const list = byBatch.get(id) || [];
    list.push(draft);
    byBatch.set(id, list);
  }
  return [...byBatch.entries()]
    .filter(([, list]) => list.every(draft => good.has(String(draft.draftId)) && !isPowerOnly(draft)))
    .map(([batchId, list]) => ({ batchId, draftIds: list.map(draft => String(draft.draftId)) }));
}

// Whether a batch may be tried now (10 minutes apart, 3 tries). Records the try.
function claimTry(batchId, file = REQUESTS_FILE, now = Date.now()) {
  const all = readJson(file, {});
  const entry = all[batchId] || { batchId, body: null };
  if ((Number(entry.tries) || 0) >= MAX_TRIES) return null;
  if (now - (Number(entry.lastTryAt) || 0) < RETRY_EVERY_MS) return null;
  all[batchId] = { ...entry, tries: (Number(entry.tries) || 0) + 1, lastTryAt: now };
  writeJson(file, all);
  return all[batchId];
}

function recordTryResult(batchId, result, file = REQUESTS_FILE) {
  const all = readJson(file, {});
  if (all[batchId]) all[batchId] = { ...all[batchId], lastResult: result };
  writeJson(file, all);
}

// Repeats createAvailableLoads for each postable batch, signed in like the bot's other calls.
// page: a Landstar portal page. -> [{ batchId, status, ok }]
async function postStuckBatches(page, batches, log = console.log, file = REQUESTS_FILE) {
  const results = [];
  for (const batch of batches) {
    const entry = claimTry(batch.batchId, file);
    if (!entry) continue;
    const answer = await page.evaluate(async ({ batchId, body, contentType }) => {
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
    }, { batchId: batch.batchId, body: entry.body, contentType: entry.contentType }).catch(error => ({ status: 0, text: error.message }));
    const ok = answer.status >= 200 && answer.status < 300;
    recordTryResult(batch.batchId, { status: answer.status, ok, at: Date.now() }, file);
    log(`  Batch #${batch.batchId} (${batch.draftIds.length} stuck draft(s)): Landstar's post step repeated (try ${entry.tries} of ${MAX_TRIES}) -> ${answer.status}${ok ? '' : ` ${answer.text}`}`);
    results.push({ batchId: batch.batchId, status: answer.status, ok });
  }
  return results;
}

module.exports = { recordFailedCreate, postableBatches, claimTry, postStuckBatches, isPowerOnly, REQUESTS_FILE, MAX_TRIES, RETRY_EVERY_MS };
