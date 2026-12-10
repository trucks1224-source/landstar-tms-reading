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
