const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const { closeSuccessfulUploadConfirmation } = require('./upload-completion');

function fakePage(text, { button = true, backdrop = true } = {}) {
  let clicked = 0;
  const done = { innerText: 'Done', disabled: false, click: () => { clicked += 1; backdrop = false; } };
  const dialog = { innerText: text, querySelectorAll: () => button ? [done] : [] };
  const document = {
    querySelector: () => backdrop ? {} : null,
    querySelectorAll: () => text ? [dialog] : []
  };
  return {
    get clicked() { return clicked; },
    waitForFunction: async callback => {
      const value = vm.runInNewContext(`(${callback.toString()})()`, { document });
      if (!value) throw new Error('Timeout 180000ms exceeded.');
      return { jsonValue: async () => value };
    },
    evaluate: async callback => vm.runInNewContext(`(${callback.toString()})()`, { document, Array, Set })
  };
}

test('closes the confirmation only after all loads were created', async () => {
  const page = fakePage('TMS Loads Upload Complete\n10 of 10 Loads were successfully created');
  assert.equal((await closeSuccessfulUploadConfirmation(page)).state, 'confirmed');
  assert.equal(page.clicked, 1);
});

test('incomplete or unrecognized results stay in review', async () => {
  for (const text of [
    'TMS Loads Upload Complete\n9 of 10 Loads were successfully created',
    'TMS Loads Upload Complete\n0 of 0 Loads were successfully created',
    'TMS Loads Upload Complete\nUnexpected result'
  ]) {
    const page = fakePage(text);
    await assert.rejects(closeSuccessfulUploadConfirmation(page), /did not confirm every load/);
    assert.equal(page.clicked, 0);
  }
});

test('a partially complete upload is returned for the draft check, not clicked', async () => {
  const page = fakePage('TMS Loads Upload Partially Complete\n14 of 15 Loads were successfully created\nCORRECT POSTING ERRORS');
  assert.equal((await closeSuccessfulUploadConfirmation(page)).state, 'partial');
  assert.equal(page.clicked, 0);
});

test('missing Done button and other overlays do not count as success', async () => {
  const page = fakePage('TMS Loads Upload Complete\n10 of 10 Loads were successfully created', { button: false });
  await assert.rejects(closeSuccessfulUploadConfirmation(page), /Done button was unavailable/);
  await assert.rejects(closeSuccessfulUploadConfirmation(fakePage('Other dialog')), /never showed the upload result/);
});

test('no result window yet is not success (11/23: 224 loads left as drafts)', async () => {
  await assert.rejects(closeSuccessfulUploadConfirmation(fakePage('', { backdrop: false })), /never showed the upload result/);
});

test('a timed-out upload says what Landstar showed instead (AMERI, 2026-11-25)', async () => {
  await assert.rejects(closeSuccessfulUploadConfirmation(fakePage('Upload Failed\n  Customer   18347 is not valid')),
    /never showed the upload result.*Landstar showed: Upload Failed Customer 18347 is not valid/);
  await assert.rejects(closeSuccessfulUploadConfirmation(fakePage('', { backdrop: false })), /No Landstar message was on screen/);
});

test('"TMS Loads Upload Unsuccessful" is a rejection, reported at once and left on screen', async () => {
  const page = fakePage('TMS Loads Upload Unsuccessful We found issues with your 1 loads. CORRECT POSTING ERRORS');
  await assert.rejects(closeSuccessfulUploadConfirmation(page), /Landstar rejected the upload: TMS Loads Upload Unsuccessful We found issues with your 1 loads/);
  assert.equal(page.clicked, 0, 'Correct Posting Errors is not clicked');
});

// Daniel 2026-12-08: Landstar answered "validateBatch -> 500: Attempted to divide by zero" and the
// bot still waited 12 minutes for a result window that never came.
function refusedPage(refusedAgoMs, text = '') {
  const dialog = { innerText: text, querySelectorAll: () => [] };
  const document = { querySelector: () => null, querySelectorAll: () => text ? [dialog] : [] };
  const window = { __tmsUploadRefused: Date.now() - refusedAgoMs };
  return {
    waitForFunction: async callback => {
      const value = vm.runInNewContext(`(${callback.toString()})()`, { document, window, Date, Number });
      if (!value) throw new Error('Timeout 180000ms exceeded.');
      return { jsonValue: async () => value };
    },
    evaluate: async () => ''
  };
}

test('a final Landstar refusal ends the wait instead of 12 minutes', async () => {
  await assert.rejects(closeSuccessfulUploadConfirmation(refusedPage(30000)), /answered the upload with an error/);
});

test('a refusal gives Landstar 20 seconds to show its result window first', async () => {
  await assert.rejects(closeSuccessfulUploadConfirmation(refusedPage(5000)), /never showed the upload result/);
  const partial = refusedPage(30000, 'TMS Loads Upload Partially Complete\n24 of 25 Loads were successfully created');
  assert.equal((await closeSuccessfulUploadConfirmation(partial)).state, 'partial');
});

test('no result window, but Landstar shows the batch has no drafts left: confirmed by the batch check', async () => {
  const page = fakePage('');
  page.$ = async () => null;
  page.waitForTimeout = async () => {};
  page.keyboard = { press: async () => {} };
  let checks = 0;
  const outcome = await closeSuccessfulUploadConfirmation(page, { timeout: 60000, checkEvery: 1, batchCheck: async () => (++checks >= 2 ? 'posted' : 'waiting') });
  assert.deepEqual(outcome, { state: 'confirmed', byBatch: true });
  assert.equal(checks, 2);
});

test('only error drafts left: partial by the batch check; nothing known by the deadline: same timeout error as before', async () => {
  const page = fakePage('');
  assert.deepEqual(await closeSuccessfulUploadConfirmation(page, { timeout: 60000, checkEvery: 1, batchCheck: async () => 'partial' }), { state: 'partial', byBatch: true });
  await assert.rejects(closeSuccessfulUploadConfirmation(page, { timeout: 30, checkEvery: 1, batchCheck: async () => 'waiting' }), /never showed the upload result/);
});

test('decideBatch: posted, partial, waiting, and when the bot sends the post step itself', () => {
  const { decideBatch, NUDGE_AFTER_MS } = require('./upload-batch-watch');
  const startedAt = 0;
  const clean = [{ draftId: '1', reasons: [] }];
  const bad = [{ draftId: '2', reasons: ['Invalid Destination'] }];
  assert.equal(decideBatch({ drafts: [], sawDrafts: true, startedAt, now: 1 }), 'posted');
  assert.equal(decideBatch({ drafts: [], sawDrafts: false, createStatus: 200, startedAt, now: 1 }), 'posted');
  assert.equal(decideBatch({ drafts: [], sawDrafts: false, startedAt, now: 1 }), 'waiting', 'drafts not created yet');
  assert.equal(decideBatch({ drafts: bad, sawDrafts: true, startedAt, now: 1 }), 'partial');
  assert.equal(decideBatch({ drafts: clean, startedAt, now: NUDGE_AFTER_MS - 1 }), 'waiting', 'too early');
  assert.equal(decideBatch({ drafts: clean, startedAt, now: NUDGE_AFTER_MS }), 'nudge', 'page never sent the post step');
  assert.equal(decideBatch({ drafts: clean, startedAt, createRequestedAt: 10, createStatus: 200, now: NUDGE_AFTER_MS * 2 }), 'waiting', 'Landstar said OK: keep waiting');
});

// Daniel 2026-12-10: five files waited the full 12 minutes on a Landstar 504 ("make my exports go faster").
test('decideBatch: a failed post step is sent again after a minute, and the bot moves on soon after', () => {
  const { decideBatch, FAILED_NUDGE_AFTER_MS, HANGING_NUDGE_AFTER_MS, HANDOFF_AFTER_MS } = require('./upload-batch-watch');
  const clean = [{ draftId: '1', reasons: [] }];
  const MIN = 60 * 1000;
  // Landstar's own post step answered 504.
  assert.equal(decideBatch({ drafts: clean, startedAt: 0, createRequestedAt: 10, createStatus: 504, now: FAILED_NUDGE_AFTER_MS - 1 }), 'waiting');
  assert.equal(decideBatch({ drafts: clean, startedAt: 0, createRequestedAt: 10, createStatus: 504, now: FAILED_NUDGE_AFTER_MS }), 'nudge');
  // Still running with no answer: sent after 2 minutes (was 4).
  assert.equal(decideBatch({ drafts: clean, startedAt: 0, createRequestedAt: 10, now: HANGING_NUDGE_AFTER_MS }), 'waiting');
  assert.equal(decideBatch({ drafts: clean, startedAt: 0, createRequestedAt: 10, now: HANGING_NUDGE_AFTER_MS + 10 }), 'nudge');
  // After the bot's own try: its 504 -> move on now; no answer yet -> wait 2 minutes, then move on.
  assert.equal(decideBatch({ drafts: clean, startedAt: 0, createStatus: 504, nudged: true, nudgedAt: MIN, nudgeStatus: 504, now: MIN + 30000 }), 'handoff');
  assert.equal(decideBatch({ drafts: clean, startedAt: 0, createStatus: 504, nudged: true, nudgedAt: MIN, nudgeStatus: 0, now: MIN + 30000 }), 'handoff', 'the call itself failed');
  assert.equal(decideBatch({ drafts: clean, startedAt: 0, createStatus: 504, nudged: true, nudgedAt: MIN, nudgeStatus: 409, now: MIN + 30000 }), 'waiting', '409: already being posted');
  assert.equal(decideBatch({ drafts: clean, startedAt: 0, createStatus: 504, nudged: true, nudgedAt: MIN, nudgeStatus: 409, now: MIN + HANDOFF_AFTER_MS }), 'handoff');
  // The bot's try worked: keep waiting for the drafts to clear (the 12-minute limit still applies).
  assert.equal(decideBatch({ drafts: clean, startedAt: 0, createStatus: 200, nudged: true, nudgedAt: MIN, nudgeStatus: 200, now: MIN * 5 }), 'waiting');
  // Every draft gone, or only error drafts: as before.
  assert.equal(decideBatch({ drafts: [], sawDrafts: true, createStatus: 504, nudged: true, nudgeStatus: 504, startedAt: 0, now: MIN * 3 }), 'posted');
  assert.equal(decideBatch({ drafts: [{ draftId: '2', reasons: ['Invalid Destination'] }], createStatus: 504, nudged: true, nudgeStatus: 504, startedAt: 0, now: MIN * 3 }), 'partial');
});

test('a handed-off upload ends the wait at once and is not reported as a timeout', async () => {
  const { closeSuccessfulUploadConfirmation } = require('./upload-completion');
  const page = {
    waitForFunction: async () => { throw new Error('Timeout 1ms exceeded'); },
    evaluate: async () => {}, waitForTimeout: async () => {}, $: async () => null, keyboard: { press: async () => {} }
  };
  const batchCheck = async () => 'handoff';
  batchCheck.lastStatus = 504;
  const started = Date.now();
  await assert.rejects(closeSuccessfulUploadConfirmation(page, { timeout: 60000, checkEvery: 1, batchCheck }),
    error => error.handedOff === true && /HTTP 504/.test(error.message) && !/never showed/.test(error.message));
  assert.ok(Date.now() - started < 5000);
});

test('the batch tracker reads Landstar replies', () => {
  const { newBatchTracker, noteRequest, noteResponse } = require('./upload-batch-watch');
  const batch = newBatchTracker(5);
  noteResponse(batch, 'POST', 'https://portal.landstaronline.com/loadboards/v1/bulkUpload', 201, '{"batchId":369940,"count":19}');
  assert.equal(batch.id, '369940');
  assert.equal(batch.count, 19);
  noteRequest(batch, 'https://portal.landstaronline.com/loadboards/v1/bulkUpload/createAvailableLoads/369940', '{"x":1}', 'application/json', 99);
  assert.equal(batch.createRequestedAt, 99);
  assert.equal(batch.createBody, '{"x":1}');
  noteResponse(batch, 'POST', 'https://portal.landstaronline.com/loadboards/v1/bulkUpload/createAvailableLoads/369940', 504, '');
  assert.equal(batch.createStatus, 504);
  noteResponse(batch, 'PUT', 'https://portal.landstaronline.com/loadboards/v1/bulkUpload/validateBatch/369940', 200, '{"batchId":1}');
  assert.equal(batch.id, '369940', 'only the upload reply sets the batch');
});

test('upload window stuck with nothing sent: click Upload again at 45 s, give the file back at 2 min', async () => {
  const { decideSend, newBatchTracker, noteRequest, RECLICK_AFTER_MS, NOT_SENT_AFTER_MS } = require('./upload-batch-watch');
  assert.equal(decideSend({ startedAt: 0, now: RECLICK_AFTER_MS - 1 }), 'waiting');
  assert.equal(decideSend({ startedAt: 0, now: RECLICK_AFTER_MS }), 'reclick');
  assert.equal(decideSend({ startedAt: 0, reclicked: true, now: RECLICK_AFTER_MS + 1 }), 'waiting');
  assert.equal(decideSend({ startedAt: 0, reclicked: true, now: NOT_SENT_AFTER_MS }), 'not-sent');
  assert.equal(decideSend({ startedAt: 0, uploadRequestedAt: 5, now: NOT_SENT_AFTER_MS * 5 }), 'sent', 'sent but Landstar slow: never "not sent"');
  const batch = newBatchTracker(0);
  noteRequest(batch, 'https://portal.landstaronline.com/loadboards/v1/bulkUpload', null, '', 7, 'POST');
  assert.equal(batch.uploadRequestedAt, 7);
  const other = newBatchTracker(0);
  noteRequest(other, 'https://portal.landstaronline.com/loadboards/v1/bulkUpload/unpostedDrafts', '{}', '', 7, 'POST');
  assert.equal(other.uploadRequestedAt, 0, 'reading drafts is not sending the file');
});

test('not-sent from the batch check ends the wait as "not submitted" (the file is tried again)', async () => {
  const page = fakePage('');
  page.$ = async () => null;
  page.waitForTimeout = async () => {};
  page.keyboard = { press: async () => {} };
  await assert.rejects(
    closeSuccessfulUploadConfirmation(page, { timeout: 60000, checkEvery: 1, batchCheck: async () => 'not-sent' }),
    error => error.notSubmitted === true && /NOT sent/.test(error.message)
  );
});

// Daniel 2026-12-15 ("check on my exports"): three files in one morning waited the full 12 minutes after
// Landstar answered the file (502 / 504) or its check step (504) with an error and its page stopped.
test('the file itself answered with an error: the bot moves on 90 seconds later, never before', () => {
  const { decideSend, newBatchTracker, noteRequest, noteResponse, FAILED_UPLOAD_HANDOFF_MS } = require('./upload-batch-watch');
  const upload = 'https://portal.landstaronline.com/loadboards/v1/bulkUpload';
  const batch = newBatchTracker(0);
  noteRequest(batch, upload, null, '', 1000, 'POST');
  assert.equal(decideSend({ ...batch, now: 10 * 60 * 1000 }), 'sent', 'sent and still no answer: Landstar may be slow, keep waiting');
  noteResponse(batch, 'POST', upload, 502, '<html>Bad Gateway</html>', 40000);
  assert.equal(batch.uploadStatus, 502);
  assert.equal(batch.uploadFailedAt, 40000);
  assert.equal(batch.id, '');
  assert.equal(decideSend({ ...batch, now: 40000 + FAILED_UPLOAD_HANDOFF_MS - 1 }), 'waiting');
  assert.equal(decideSend({ ...batch, now: 40000 + FAILED_UPLOAD_HANDOFF_MS }), 'upload-failed');
  // Reading the drafts list failing is not the file failing.
  const other = newBatchTracker(0);
  noteResponse(other, 'POST', `${upload}/unpostedDrafts`, 504, '', 5);
  assert.equal(other.uploadFailedAt, 0);
  // Landstar takes the file after all (the page sent it again): a normal upload from there on.
  noteResponse(batch, 'POST', upload, 201, '{"batchId":372771,"count":6}', 60000);
  assert.equal(batch.id, '372771');
  assert.equal(batch.uploadFailedAt, 0);
  assert.equal(decideSend({ ...batch, now: 40000 + FAILED_UPLOAD_HANDOFF_MS * 5 }), 'sent');
  // No answer at all (the connection dropped): the same, said as status 0.
  const dropped = newBatchTracker(0);
  noteResponse(dropped, 'POST', upload, 0, '', 7000);
  assert.equal(decideSend({ ...dropped, now: 7000 + FAILED_UPLOAD_HANDOFF_MS }), 'upload-failed');
});

test('the check step answered with an error and Landstar lists no loads for the batch: the bot moves on after 2 minutes', () => {
  const { decideBatch, newBatchTracker, noteResponse, FAILED_VALIDATE_HANDOFF_MS, NUDGE_AFTER_MS } = require('./upload-batch-watch');
  const validate = 'https://portal.landstaronline.com/loadboards/v1/bulkUpload/validateBatch/372666';
  const batch = newBatchTracker(0);
  noteResponse(batch, 'POST', 'https://portal.landstaronline.com/loadboards/v1/bulkUpload', 201, '{"batchId":372666,"count":22}', 20000);
  noteResponse(batch, 'PUT', validate, 504, '<h1>504</h1> Gateway Timeout', 80000);
  assert.equal(batch.validateStatus, 504);
  assert.equal(batch.validateFailedAt, 80000);
  assert.equal(decideBatch({ ...batch, drafts: [], now: 80000 + FAILED_VALIDATE_HANDOFF_MS - 1 }), 'waiting');
  assert.equal(decideBatch({ ...batch, drafts: [], now: 80000 + FAILED_VALIDATE_HANDOFF_MS }), 'handoff');
  // Landstar finished the check late after all: its loads show as drafts, and the bot posts them as before.
  const clean = [{ draftId: '1', reasons: [] }];
  assert.equal(decideBatch({ ...batch, drafts: clean, sawDrafts: true, now: 80000 + FAILED_VALIDATE_HANDOFF_MS }), 'waiting');
  assert.equal(decideBatch({ ...batch, drafts: clean, sawDrafts: true, now: NUDGE_AFTER_MS }), 'nudge');
  assert.equal(decideBatch({ ...batch, drafts: [], sawDrafts: true, now: 80000 + FAILED_VALIDATE_HANDOFF_MS }), 'posted', 'drafts seen, then gone: posted');
  // The page's own second try of the check step worked: nothing to give up on.
  noteResponse(batch, 'PUT', validate, 200, '{}', 90000);
  assert.equal(batch.validateFailedAt, 0);
  assert.equal(decideBatch({ ...batch, drafts: [], now: 80000 + FAILED_VALIDATE_HANDOFF_MS * 3 }), 'waiting');
  // No error anywhere and no drafts yet: wait, as before.
  assert.equal(decideBatch({ drafts: [], sawDrafts: false, startedAt: 0, now: 11 * 60 * 1000 }), 'waiting');
});

test('checkBatch hands the file off with the reason, and says when Landstar made no batch at all', async () => {
  const { checkBatch, newBatchTracker, noteResponse, FAILED_UPLOAD_HANDOFF_MS, FAILED_VALIDATE_HANDOFF_MS } = require('./upload-batch-watch');
  const upload = 'https://portal.landstaronline.com/loadboards/v1/bulkUpload';
  const lines = [];
  const noPage = { evaluate: async () => { throw new Error('the page must not be read when there is no batch'); } };
  // The file got a 502 two minutes ago.
  const failed = newBatchTracker(Date.now() - 3 * 60 * 1000);
  noteResponse(failed, 'POST', upload, 502, '', Date.now() - FAILED_UPLOAD_HANDOFF_MS - 1000);
  assert.equal(await checkBatch(noPage, failed, line => lines.push(line)), 'handoff');
  assert.equal(failed.noBatch, true);
  assert.match(failed.handoffReason, /answered the file with HTTP 502 and made no batch/);
  assert.match(lines.pop(), /HTTP 502 9\d seconds ago .*the next file goes now/);
  // ...and only 30 seconds ago: keep waiting (a result window may still come).
  const fresh = newBatchTracker(Date.now() - 60000);
  noteResponse(fresh, 'POST', upload, 504, '', Date.now() - 30000);
  assert.equal(await checkBatch(noPage, fresh, line => lines.push(line)), 'waiting');
  assert.equal(fresh.noBatch, false);
  // The check step got a 504 long enough ago and Landstar lists no loads for the batch (or cannot be read).
  for (const answer of [[], null]) {
    const batch = newBatchTracker(Date.now() - 5 * 60 * 1000);
    noteResponse(batch, 'POST', upload, 201, '{"batchId":372666,"count":22}');
    noteResponse(batch, 'PUT', `${upload}/validateBatch/372666`, 504, '', Date.now() - FAILED_VALIDATE_HANDOFF_MS - 1000);
    const page = { evaluate: async () => answer };
    assert.equal(await checkBatch(page, batch, line => lines.push(line)), 'handoff');
    assert.equal(batch.noBatch, false, 'Landstar has the batch: the usual 15-minute rule applies to it');
    assert.match(batch.handoffReason, /check step for batch #372666 answered HTTP 504/);
    assert.match(lines.pop(), /Batch #372666: Landstar's check step answered HTTP 504/);
  }
  // The check step failed a moment ago and Landstar cannot be read: still waiting.
  const early = newBatchTracker(Date.now() - 60000);
  noteResponse(early, 'POST', upload, 201, '{"batchId":5,"count":2}');
  noteResponse(early, 'PUT', `${upload}/validateBatch/5`, 504, '', Date.now() - 10000);
  assert.equal(await checkBatch({ evaluate: async () => null }, early, line => lines.push(line)), 'waiting');
  assert.deepEqual(lines, []);
});

test('a hand-off for a failed file says why, is not a timeout, and carries "no batch" for the review check', async () => {
  const page = {
    waitForFunction: async () => { throw new Error('Timeout 1ms exceeded'); },
    evaluate: async () => {}, waitForTimeout: async () => {}, $: async () => null, keyboard: { press: async () => {} }
  };
  const batchCheck = async () => 'handoff';
  batchCheck.handoffReason = 'Landstar answered the file with HTTP 502 and made no batch for it';
  batchCheck.noBatch = true;
  await assert.rejects(closeSuccessfulUploadConfirmation(page, { timeout: 60000, checkEvery: 1, batchCheck }),
    error => error.handedOff === true && error.noBatch === true && /HTTP 502 and made no batch for it; the bot moved on after \d+ seconds/.test(error.message)
      && !/never showed|post step did not finish/.test(error.message));
});
