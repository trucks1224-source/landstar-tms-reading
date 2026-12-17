const fs = require('fs');
const path = require('path');

async function readBulkErrors(page) {
  return (await readBulkDrafts(page, 1)).count;
}

// Unposted error drafts: total count plus the ids on the first page. Ids let an upload
// tell its own new drafts apart from old ones still waiting on the Bulk Postings page.
async function readBulkDrafts(page, pageSize = 200) {
  return page.evaluate(async size => {
    let user;
    for (const storage of [sessionStorage, localStorage]) {
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (!/^oidc\.user:/i.test(key)) continue;
        const candidate = JSON.parse(storage.getItem(key));
        if (candidate?.access_token && candidate.profile?.ls_unique_id) user = candidate;
      }
    }
    if (!user) throw new Error('Cannot check bulk errors: Landstar sign-in is missing.');
    const response = await fetch(`/loadboards/v1/bulkUpload/unpostedDrafts?pageIndex=0&pageSize=${size}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        loadStatuses: ['Active'], userId: String(user.profile.ls_unique_id),
        sortColumn: 'PostingNumber', sortType: 'Desc', lockedInRate: false,
      }),
    });
    if (!response.ok) throw new Error(`Cannot check bulk errors: HTTP ${response.status}.`);
    const result = await response.json();
    if (!Number.isInteger(result.count) || result.count < 0 || !Array.isArray(result.data)) {
      throw new Error('Cannot check bulk errors: unexpected Landstar response.');
    }
    return {
      count: result.count,
      ids: result.data.map(draft => String(draft?.draftId ?? '')),
      batchIds: result.data.map(draft => String(draft?.batchId ?? ''))
    };
  }, pageSize);
}

// Drafts that were not there before this file was submitted. When the list is too long
// to see every id, fall back to "the total went up".
// batchId (Landstar's number for this file's upload): only this file's own drafts count. Without it
// a slow earlier file's drafts that appeared meanwhile were blamed on this one (Daniel 2026-12-09:
// REEFER 11of27 "25 error drafts" were 8of27's 25 stuck loads).
function newDrafts(before, after, batchId = '') {
  if (batchId && Array.isArray(after.batchIds) && after.batchIds.length === after.ids.length) {
    const old = new Set(before.ids);
    return after.ids.filter((id, index) => after.batchIds[index] === String(batchId) && !old.has(id)).length;
  }
  const complete = list => list.ids.length >= list.count && list.ids.every(Boolean);
  if (complete(before) && complete(after)) {
    const old = new Set(before.ids);
    return after.ids.filter(id => !old.has(id)).length;
  }
  return Math.max(0, after.count - before.count);
}

async function readBulkErrorReport(page) {
  return page.evaluate(async () => {
    let user;
    for (const storage of [sessionStorage, localStorage]) {
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (!/^oidc\.user:/i.test(key)) continue;
        const candidate = JSON.parse(storage.getItem(key));
        if (candidate?.access_token && candidate.profile?.ls_unique_id) user = candidate;
      }
    }
    if (!user) throw new Error('Cannot collect draft details: Landstar sign-in is missing.');
    const headers = { Authorization: `Bearer ${user.access_token}`, 'Content-Type': 'application/json' };
    const response = await fetch('/loadboards/v1/bulkUpload/unpostedDrafts?pageIndex=0&pageSize=200', {
      method: 'POST', headers,
      body: JSON.stringify({
        loadStatuses: ['Active'], userId: String(user.profile.ls_unique_id),
        sortColumn: 'PostingNumber', sortType: 'Desc', lockedInRate: false,
      }),
    });
    if (!response.ok) throw new Error(`Cannot collect draft details: HTTP ${response.status}.`);
    const result = await response.json();
    if (!Number.isInteger(result.count) || result.count < 0 || !Array.isArray(result.data)) {
      throw new Error('Cannot collect draft details: unexpected Landstar response.');
    }
    const drafts = [];
    for (const draft of result.data) {
      const { batchId, draftId } = draft;
      if (batchId == null || draftId == null) throw new Error('Cannot collect draft details: missing draft identifiers.');
      const detail = await fetch(`/loadboards/v1/bulkUpload/batch/${encodeURIComponent(batchId)}/draft/${encodeURIComponent(draftId)}/details`, { headers });
      if (!detail.ok) throw new Error(`Cannot collect draft ${draftId}: HTTP ${detail.status}.`);
      drafts.push({ batchId, draftId, listing: draft, details: await detail.json() });
    }
    return {
      count: result.count,
      truncated: result.count > result.data.length,
      pageText: document.body?.innerText?.slice(0, 10000) || '',
      drafts,
    };
  });
}

async function writeBulkErrorReport(page, reserved, observedCount) {
  const reportPath = `${reserved}.review.json`;
  const report = {
    capturedAt: new Date().toISOString(),
    file: path.basename(reserved),
    observedCount,
  };
  try {
    report.landstar = await readBulkErrorReport(page);
  } catch (error) {
    report.captureError = error.message;
  }
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), { flag: 'wx' });
  return reportPath;
}

function reviewFiles(folder) {
  if (!fs.existsSync(folder)) return [];
  return fs.readdirSync(folder)
    .filter(name => /\.(xlsx|xls)$/i.test(name))
    .map(name => path.join(folder, name))
    .filter(file => fs.statSync(file).isFile());
}

async function assertUploadReady(page, reviewFolder) {
  await readBulkErrors(page);
}

function uniqueTarget(folder, file) {
  fs.mkdirSync(folder, { recursive: true });
  const name = path.basename(file);
  let target = path.join(folder, name);
  for (let i = 1; fs.existsSync(target); i += 1) {
    target = path.join(folder, `${path.basename(name, path.extname(name))}__${i}${path.extname(name)}`);
  }
  return target;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// The note beside a file in the review folder: { pid, at, endedAt? } ("<name> - Landstar sending.json";
// it is put away with the file's other "- Landstar ..." notes).
const sendNotePath = reviewFile => `${String(reviewFile).replace(/\.(xlsx|xls)$/i, '')} - Landstar sending.json`;
function readSendNote(reviewFile) {
  try {
    const note = JSON.parse(fs.readFileSync(sendNotePath(reviewFile), 'utf8'));
    return note && typeof note === 'object' ? note : null;
  } catch {
    return null;
  }
}

async function submitFileOnce(page, file, { reviewFolder, uploadedFolder, submit, verify, settleMs = 5000, settleChecks = 18 }) {
  // Error drafts already on Landstar belong to earlier files; only new ones count against this file.
  const before = await readBulkDrafts(page);
  if (verify) verify(file);
  const reserved = uniqueTarget(reviewFolder, file);
  // Reserve before attaching: a crash or timeout must not replay a possibly accepted file.
  fs.renameSync(file, reserved);
  // When this file went to Landstar and which bot is sending it: bot/review-settle.js counts its
  // wait from here, and leaves the file alone while that bot is still on it (2026-12-10).
  const sendNote = sendNotePath(reserved);
  const startedAt = Date.now();
  const noteSend = extra => {
    try { fs.writeFileSync(sendNote, JSON.stringify({ pid: process.pid, at: startedAt, ...extra })); } catch { /* the upload still goes */ }
  };
  const dropSendNote = () => { try { fs.unlinkSync(sendNote); } catch { /* none */ } };
  noteSend({});
  try {
    // The upload step hands back Landstar's batch number for this file (bulk-upload.js uploadOne).
    const sent = await submit(page, reserved);
    const batchId = String(sent?.batchId || '');
    // Landstar lists a file's loads as drafts while it posts them (up to a minute or more when busy).
    // Real errors stay put; drafts that clear on their own were posted.
    let count = newDrafts(before, await readBulkDrafts(page), batchId);
    for (let i = 0; count && i < settleChecks; i += 1) {
      await sleep(settleMs);
      count = newDrafts(before, await readBulkDrafts(page), batchId);
    }
    if (count) {
      const draftFolder = path.join(path.dirname(reviewFolder), 'landstar-upload-errors');
      const draftFile = uniqueTarget(draftFolder, file);
      fs.renameSync(reserved, draftFile);
      dropSendNote();
      let reportMessage;
      try {
        reportMessage = `Details saved to ${await writeBulkErrorReport(page, draftFile, count)}.`;
      } catch (error) {
        reportMessage = `Could not save error details: ${error.message}.`;
      }
      return { state: 'drafts', file: draftFile, count, message: `Landstar reports ${count} bulk error draft(s); posting is not confirmed. ${reportMessage}` };
    }
    fs.renameSync(reserved, uniqueTarget(uploadedFolder, file));
    dropSendNote();
    return { state: 'uploaded' };
  } catch (error) {
    // The submit step says nothing was attached (Landstar's upload window never opened): the file
    // never reached Landstar, so it goes back where it was and is tried again later.
    if (error.notSubmitted && !fs.existsSync(file)) {
      fs.renameSync(reserved, file);
      dropSendNote();
      throw error;
    }
    // Stays in review: the note now says the bot is done with it. noBatch (12/15): Landstar answered the
    // file itself with an error and made no batch, so the review check may send its loads again sooner.
    noteSend({ endedAt: Date.now(), ...(error.noBatch ? { noBatch: true } : {}) });
    const uncertain = new Error(`Submission outcome unknown: ${error.message} Check ${reserved} on Landstar; it will not be automatically resent.`, { cause: error });
    uncertain.uncertainUpload = true;
    uncertain.file = reserved;
    throw uncertain;
  }
}

module.exports = { readBulkErrors, readBulkDrafts, newDrafts, readBulkErrorReport, reviewFiles, assertUploadReady, submitFileOnce, sendNotePath, readSendNote };
