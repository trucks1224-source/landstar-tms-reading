const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { readBulkErrors, assertUploadReady, submitFileOnce, reviewFiles } = require('./upload-safety');

function fakePage(counts = [0], { status = 200, signedIn = true, body } = {}) {
  const session = JSON.stringify({ access_token: 'test-token', profile: { ls_unique_id: 123 } });
  const storage = {
    length: signedIn ? 1 : 0, key: () => 'oidc.user:test',
    getItem: () => session,
  };
  return {
    evaluate: (callback, arg) => vm.runInNewContext(`(${callback.toString()})(${JSON.stringify(arg)})`, {
      sessionStorage: storage, localStorage: { length: 0 },
      fetch: async (url, options) => {
        assert.match(url, /unpostedDrafts\?pageIndex=0&pageSize=(1|200)$/);
        assert.equal(options.method, 'POST');
        assert.equal(JSON.parse(options.body).userId, '123');
        // Each entry is a draft count, or a list of draft ids Landstar shows.
        const next = counts.length > 1 ? counts.shift() : counts[0];
        const data = Array.isArray(next) ? next.map(draftId => ({ draftId })) : [];
        const count = Array.isArray(next) ? next.length : next;
        return { ok: status === 200, status, json: async () => body || { count, data } };
      },
    }),
  };
}

function folders(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'upload-safety-'));
  const reviewFolder = path.join(root, 'review');
  const uploadedFolder = path.join(root, 'uploaded');
  const file = path.join(root, 'Landstar_Bulk_test.xlsx');
  fs.writeFileSync(file, 'export');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, file, reviewFolder, uploadedFolder };
}

test('reads the total error count, not the first page length', async () => {
  assert.equal(await readBulkErrors(fakePage([15])), 15);
});

test('missing sign-in, failed requests and malformed counts fail closed', async () => {
  await assert.rejects(readBulkErrors(fakePage([0], { signedIn: false })), /sign-in is missing/);
  await assert.rejects(readBulkErrors(fakePage([0], { status: 429 })), /HTTP 429/);
  await assert.rejects(readBulkErrors(fakePage([0], { body: { data: [] } })), /unexpected/);
  await assert.rejects(readBulkErrors(fakePage([0], { body: { count: -1, data: [] } })), /unexpected/);
});

test('old error drafts left on Landstar do not count against a new upload', async t => {
  const paths = folders(t);
  let calls = 0;
  const result = await submitFileOnce(fakePage([[8382124]]), paths.file, {
    ...paths, settleMs: 0, submit: async () => { calls += 1; },
  });
  assert.equal(result.state, 'uploaded');
  assert.equal(calls, 1);
  assert.equal(fs.readdirSync(paths.uploadedFolder).length, 1);
});

test('a new error draft is caught even while an old one is still listed', async t => {
  const paths = folders(t);
  const result = await submitFileOnce(fakePage([[8382124], [8382200, 8382124]]), paths.file, {
    ...paths, settleMs: 0, submit: async () => {},
  });
  assert.equal(result.state, 'drafts');
  assert.equal(result.count, 1);
  assert.equal(fs.existsSync(result.file), true);
});

test('drafts that clear while Landstar is still posting the file count as uploaded', async t => {
  const paths = folders(t);
  const result = await submitFileOnce(fakePage([[1], [3, 2, 1], [3, 2, 1], [1]]), paths.file, {
    ...paths, settleMs: 0, submit: async () => {},
  });
  assert.equal(result.state, 'uploaded');
});

test('when Landstar lists too many drafts to compare ids, a higher total still counts', async t => {
  const paths = folders(t);
  const result = await submitFileOnce(fakePage([250, 251]), paths.file, {
    ...paths, settleMs: 0, submit: async () => {},
  });
  assert.equal(result.state, 'drafts');
  assert.equal(result.count, 1);
});

test('successful submission is reserved first then archived without overwriting', async t => {
  const paths = folders(t);
  fs.mkdirSync(paths.uploadedFolder);
  fs.writeFileSync(path.join(paths.uploadedFolder, path.basename(paths.file)), 'old export');
  await submitFileOnce(fakePage([0, 0]), paths.file, {
    ...paths, submit: async (_page, reserved) => {
      assert.equal(path.dirname(reserved), paths.reviewFolder);
      assert.equal(fs.existsSync(paths.file), false);
      assert.equal(fs.readFileSync(reserved, 'utf8'), 'export');
    },
  });
  assert.equal(reviewFiles(paths.reviewFolder).length, 0);
  assert.equal(fs.readdirSync(paths.uploadedFolder).length, 2);
});

test('timeout preserves the submitted file without blocking later files', async t => {
  const paths = folders(t);
  let calls = 0;
  await assert.rejects(submitFileOnce(fakePage([0]), paths.file, {
    ...paths, submit: async () => { calls += 1; throw new Error('timeout after sending'); },
  }), /will not be automatically resent/);
  assert.equal(calls, 1);
  assert.equal(fs.existsSync(paths.file), false);
  assert.equal(reviewFiles(paths.reviewFolder).length, 1);
  await assertUploadReady(fakePage([0]), paths.reviewFolder);
  const next = path.join(paths.root, 'Landstar_Bulk_next.xlsx');
  fs.writeFileSync(next, 'next export');
  const result = await submitFileOnce(fakePage([0]), next, {
    ...paths, submit: async () => { calls += 1; },
  });
  assert.equal(result.state, 'uploaded');
  assert.equal(calls, 2);
  assert.equal(reviewFiles(paths.reviewFolder).length, 1);
});

test('new error drafts preserve the file separately without stopping the batch', async t => {
  const paths = folders(t);
  const result = await submitFileOnce(fakePage([0, 3]), paths.file, {
    ...paths, settleMs: 0, submit: async () => {},
  });
  assert.equal(result.state, 'drafts');
  assert.equal(result.count, 3);
  assert.equal(reviewFiles(paths.reviewFolder).length, 0);
  assert.equal(fs.existsSync(result.file), true);
  assert.equal(fs.existsSync(paths.uploadedFolder), false);
  const report = JSON.parse(fs.readFileSync(`${result.file}.review.json`, 'utf8'));
  assert.equal(report.observedCount, 3);
  assert.match(report.captureError, /.+/);
});

test('draft diagnostics save count, page and details without credentials', async t => {
  const paths = folders(t);
  let calls = 0;
  const page = {
    evaluate: async (_callback, pageSize) => {
      calls += 1;
      if (pageSize) return calls === 1 ? { count: 0, ids: [] } : { count: 2, ids: ['8', '9'] };
      return { count: 2, truncated: false, pageText: '2 Errors', drafts: [{ batchId: 7, draftId: 8, details: { reason: 'Invalid date' } }] };
    },
  };
  const result = await submitFileOnce(page, paths.file, { ...paths, settleMs: 0, submit: async () => {} });
  assert.match(result.message, /Details saved to/);
  const report = JSON.parse(fs.readFileSync(`${result.file}.review.json`, 'utf8'));
  assert.equal(report.observedCount, 2);
  assert.equal(report.landstar.drafts[0].details.reason, 'Invalid date');
  assert.equal(report.landstar.pageText, '2 Errors');
  assert.equal(reviewFiles(paths.reviewFolder).length, 0);
});
test('failed post-submit error check is uncertain, not a successful upload', async t => {
  const paths = folders(t);
  const page = fakePage([0]);
  await assert.rejects(submitFileOnce(page, paths.file, {
    ...paths, submit: async () => { page.evaluate = async () => { throw new Error('disconnected'); }; },
  }), /disconnected/);
  assert.equal(reviewFiles(paths.reviewFolder).length, 1);
});

test('a file Landstar never received (upload window did not open) goes back to be tried again', async t => {
  const paths = folders(t);
  await assert.rejects(submitFileOnce(fakePage([[]]), paths.file, {
    ...paths, settleMs: 0,
    submit: async () => { const error = new Error('upload window did not open'); error.notSubmitted = true; throw error; }
  }), error => error.notSubmitted === true && !error.uncertainUpload);
  assert.equal(fs.existsSync(paths.file), true, 'back in Downloads');
  assert.equal(reviewFiles(paths.reviewFolder).length, 0, 'not parked for review');
});

test("a slow earlier file's drafts are not counted against this file (12/09 REEFER 8of27 vs 11of27)", () => {
  const { newDrafts } = require('./upload-safety');
  const before = { count: 0, ids: [], batchIds: [] };
  const after = { count: 3, ids: ['a', 'b', 'c'], batchIds: ['370171', '370171', '370200'] };
  assert.equal(newDrafts(before, after, '370200'), 1, 'only the one draft from this file\'s batch');
  assert.equal(newDrafts(before, after, '370999'), 0, 'none of this file\'s loads are drafts: posted');
  assert.equal(newDrafts(before, after), 3, 'no batch number: as before');
});

test('a note beside the file says when it was sent and by which bot, for as long as it waits in review', async t => {
  const { readSendNote, sendNotePath } = require('./upload-safety');
  const paths = folders(t);
  let during = null;
  await submitFileOnce(fakePage([0, 0]), paths.file, { ...paths, submit: async (_page, reserved) => { during = readSendNote(reserved); } });
  assert.equal(during.pid, process.pid);
  assert.ok(during.at > 0 && !during.endedAt, 'while it is being sent: no end time');
  assert.deepEqual(fs.readdirSync(paths.reviewFolder), [], 'posted: the note is gone with the file');
  // Landstar showed no result: the file waits in review, and its note now says the bot is done with it.
  fs.writeFileSync(paths.file, 'export');
  await assert.rejects(submitFileOnce(fakePage([0]), paths.file, { ...paths, submit: async () => { throw new Error('timeout after sending'); } }), /will not be automatically resent/);
  const waiting = reviewFiles(paths.reviewFolder)[0];
  assert.equal(sendNotePath(waiting), path.join(paths.reviewFolder, 'Landstar_Bulk_test - Landstar sending.json'));
  assert.ok(readSendNote(waiting).endedAt >= readSendNote(waiting).at);
  // Never attached: back in Downloads, no note left behind.
  const again = path.join(paths.root, 'Landstar_Bulk_again.xlsx');
  fs.writeFileSync(again, 'export');
  await assert.rejects(submitFileOnce(fakePage([[]]), again, {
    ...paths, settleMs: 0, submit: async () => { const error = new Error('upload window did not open'); error.notSubmitted = true; throw error; }
  }));
  assert.equal(fs.existsSync(path.join(paths.reviewFolder, 'Landstar_Bulk_again - Landstar sending.json')), false);
});

// 12/15: Landstar answered the file with 502 and made no batch; the note says so for the review check.
test('the note says when Landstar made no batch for the file (its loads may go again sooner)', async t => {
  const { readSendNote } = require('./upload-safety');
  const paths = folders(t);
  await assert.rejects(submitFileOnce(fakePage([0]), paths.file, {
    ...paths, submit: async () => { const error = new Error('Landstar answered the file with HTTP 502 and made no batch for it'); error.handedOff = true; error.noBatch = true; throw error; }
  }), /Submission outcome unknown: Landstar answered the file with HTTP 502/);
  const note = readSendNote(reviewFiles(paths.reviewFolder)[0]);
  assert.equal(note.noBatch, true);
  assert.ok(note.endedAt >= note.at);
  // Any other failure: no such mark.
  const other = path.join(paths.root, 'Landstar_Bulk_other.xlsx');
  fs.writeFileSync(other, 'export');
  await assert.rejects(submitFileOnce(fakePage([0]), other, { ...paths, submit: async () => { throw new Error('timeout after sending'); } }), /will not be automatically resent/);
  assert.equal(readSendNote(path.join(paths.reviewFolder, 'Landstar_Bulk_other.xlsx')).noBatch, undefined);
});
