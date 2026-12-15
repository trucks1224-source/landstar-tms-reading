const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const XLSX = require('xlsx');
const { settleReviewFiles, readRetried, wasRetried, handleReviewFile } = require('./review-settle');
const { fileSignatures, fileRowSignatures, signature } = require('./bot-postings');
const { noteRemovalRequests, readRemovalRequests } = require('./removal-requests');

const header = ['Origin ZipCode', 'Destination ZipCode', 'Pickup Date (Thru)', 'Weight'];
function writeExport(folder, name, rows) {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([header, ...rows]), 'Sheet1');
  XLSX.writeFile(workbook, path.join(folder, name));
}
const posting = (origin, dest, thru, weight) => ({ OriginZipCode: origin, DestinationZipCode: dest, PickupThruDateForDisplay: thru, Weight: weight });
const MIN = 60 * 1000;
// 9:00 in the morning, so "earlier today" and "yesterday evening" are easy to tell apart.
const NOW = new Date(2026, 11, 10, 9, 0).getTime();
function folders() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'review-'));
  const made = Object.fromEntries(['review', 'uploaded', 'archive', 'downloads'].map(name => [name, path.join(root, name)]));
  fs.mkdirSync(made.review);
  fs.mkdirSync(made.downloads);
  const at = (name, ms) => fs.utimesSync(path.join(made.review, name), new Date(ms), new Date(ms));
  const options = { reviewFolder: made.review, uploadedFolder: made.uploaded, archiveFolder: made.archive, retryFolder: made.downloads, now: NOW, massUnpostAt: 0, removalRequests: {} };
  return { ...made, at, options };
}

test('a review file whose loads are all on the board is cleared; one with a load missing stays', async () => {
  const { review, uploaded, archive, options } = folders();
  writeExport(review, 'Landstar_Bulk_A.xlsx', [['35673', '93608', '12/04/26 20:00', 42000], ['60007', '76063', '12/05/26 13:00', 41000]]);
  fs.writeFileSync(path.join(review, 'Landstar_Bulk_A - Landstar reply.txt'), '504');
  writeExport(review, 'Landstar_Bulk_B.xlsx', [['35673', '93608', '12/04/26 20:00', 42000], ['80202', '76063', '12/05/26 13:00', 40000]]);
  fs.utimesSync(path.join(review, 'Landstar_Bulk_B.xlsx'), new Date(NOW - 2 * MIN), new Date(NOW - 2 * MIN));
  const board = [posting('35673', '93608', '12/04/26 20:00', 42000), posting('60007', '76063', '12/05/26 13:00', 41000)];
  const result = await settleReviewFiles(board, options);
  assert.deepEqual(result.settled, ['Landstar_Bulk_A.xlsx']);
  assert.deepEqual(result.waiting, [{ file: 'Landstar_Bulk_B.xlsx', found: 1, total: 2 }], 'made 2 minutes ago: too new to judge');
  assert.deepEqual(fs.readdirSync(review).sort(), ['Landstar_Bulk_B.xlsx']);
  assert.deepEqual(fs.readdirSync(uploaded), ['Landstar_Bulk_A.xlsx']);
  assert.deepEqual(fs.readdirSync(archive), ['Landstar_Bulk_A - Landstar reply.txt']);
  assert.deepEqual((await settleReviewFiles([], options)).settled, [], 'an empty board settles nothing');
});

test('the bot settles review files itself: archived after a Mass unpost or a day, sent once more after 15 minutes', async () => {
  const { review, archive, downloads, at, options } = folders();
  const rows = [['35673', '93608', '12/04/26 20:00', 42000]];
  for (const name of ['Old', 'Retry', 'New', 'Ancient']) writeExport(review, `Landstar_Bulk_${name}.xlsx`, rows);
  at('Landstar_Bulk_Old.xlsx', NOW - 3 * 60 * MIN);
  at('Landstar_Bulk_Retry.xlsx', NOW - 20 * MIN);
  at('Landstar_Bulk_New.xlsx', NOW - 5 * MIN);
  at('Landstar_Bulk_Ancient.xlsx', NOW - 26 * 60 * MIN);
  const withUnpost = { ...options, massUnpostAt: NOW - 2 * 60 * MIN };
  const result = await settleReviewFiles([], withUnpost);
  assert.deepEqual(result.archived.sort(), ['Landstar_Bulk_Ancient.xlsx', 'Landstar_Bulk_Old.xlsx'], 'made before the Mass unpost, or over a day old');
  assert.deepEqual(result.retried, ['Landstar_Bulk_Retry.xlsx']);
  assert.deepEqual(result.waiting.map(item => item.file), ['Landstar_Bulk_New.xlsx'], 'too new to judge');
  assert.ok(fs.existsSync(path.join(downloads, 'Landstar_Bulk_Retry.xlsx')), 'back in Downloads for the upload bot');
  // It came back to review after the second try: now it waits for Daniel.
  fs.renameSync(path.join(downloads, 'Landstar_Bulk_Retry.xlsx'), path.join(review, 'Landstar_Bulk_Retry.xlsx'));
  assert.equal(wasRetried(path.join(review, 'Landstar_Bulk_Retry.xlsx'), readRetried(archive, NOW)), true);
  const again = await settleReviewFiles([], withUnpost);
  assert.deepEqual(again.retried, []);
  assert.deepEqual(again.waiting.map(item => item.file).sort(), ['Landstar_Bulk_New.xlsx', 'Landstar_Bulk_Retry.xlsx']);
  // Tomorrow's file with the same name carries other loads: it is a new file, not "already sent twice".
  fs.unlinkSync(path.join(review, 'Landstar_Bulk_Retry.xlsx'));
  writeExport(review, 'Landstar_Bulk_Retry.xlsx', [['60007', '76063', '12/11/26 13:00', 41000]]);
  at('Landstar_Bulk_Retry.xlsx', NOW - 20 * MIN);
  assert.equal(wasRetried(path.join(review, 'Landstar_Bulk_Retry.xlsx'), readRetried(archive, NOW)), false);
  assert.deepEqual((await settleReviewFiles([], withUnpost)).retried, ['Landstar_Bulk_Retry.xlsx']);
  // The marks last a day.
  assert.equal(readRetried(archive, NOW + 25 * 60 * MIN).size, 0);
});

test('the second try sends only the loads still missing, and none the TMS took off Landstar since', async () => {
  const { review, archive, downloads, at, options } = folders();
  const onBoard = ['35673', '93608', '12/11/26 20:00', 42000];
  const covered = ['43078', '94533', '12/11/26 16:00', 42000];
  const missing = ['30303', '33801', '12/10/26 16:00', 6000];
  const coveredBefore = ['17356', '78520', '12/11/26 16:00', 43500];
  writeExport(review, 'Landstar_Bulk_Para_1522166___VAN_1of3.xlsx', [onBoard, covered, missing, coveredBefore]);
  fs.writeFileSync(path.join(review, 'Landstar_Bulk_Para_1522166___VAN_1of3 - Landstar screen.png'), 'x');
  const madeAt = NOW - 30 * MIN;
  at('Landstar_Bulk_Para_1522166___VAN_1of3.xlsx', madeAt);
  // The TMS asked to take one load off after the file was made (it was covered), another one long before.
  const removalRequests = { [signature(...covered)]: madeAt + 10 * MIN, [signature(...coveredBefore)]: madeAt - 60 * MIN };
  const result = await settleReviewFiles([posting(...onBoard)], { ...options, removalRequests });
  assert.deepEqual(result.retried, ['Landstar_Bulk_Para_1522166___VAN_1of3.xlsx']);
  const again = path.join(downloads, 'Landstar_Bulk_Para_1522166___VAN_1of3.xlsx');
  assert.deepEqual(fileSignatures(again).sort(), [signature(...missing), signature(...coveredBefore)].sort(),
    'not the load on the board, not the covered one; a removal from before the file was made does not count');
  assert.deepEqual(fileRowSignatures(again).map(item => item.row), [2, 3], 'the rows left moved up under the header');
  const kept = fs.readdirSync(archive).sort();
  assert.ok(kept.some(name => /^Landstar_Bulk_Para_1522166___VAN_1of3 \(first try \d+\)\.xlsx$/.test(name)), 'the file as first sent is kept');
  assert.ok(kept.includes('Landstar_Bulk_Para_1522166___VAN_1of3 - Landstar screen.png'));
  assert.equal(fileSignatures(path.join(archive, kept.find(name => /first try/.test(name)))).length, 4);
  // The trimmed file is the one marked: when it comes back, it waits for Daniel.
  fs.renameSync(again, path.join(review, 'Landstar_Bulk_Para_1522166___VAN_1of3.xlsx'));
  at('Landstar_Bulk_Para_1522166___VAN_1of3.xlsx', NOW - 20 * MIN);
  const back = await settleReviewFiles([posting(...onBoard)], { ...options, removalRequests });
  assert.deepEqual(back.retried, []);
  assert.deepEqual(back.waiting, [{ file: 'Landstar_Bulk_Para_1522166___VAN_1of3.xlsx', found: 0, total: 2 }]);
});

test('nothing left to send: the file is cleared; a file from an earlier day is never posted late', async () => {
  const { review, uploaded, archive, downloads, at, options } = folders();
  const onBoard = ['35673', '93608', '12/11/26 20:00', 42000];
  const covered = ['43078', '94533', '12/11/26 16:00', 42000];
  writeExport(review, 'Landstar_Bulk_Done.xlsx', [onBoard, covered]);
  at('Landstar_Bulk_Done.xlsx', NOW - 30 * MIN);
  writeExport(review, 'Landstar_Bulk_Yesterday.xlsx', [['30303', '33801', '12/10/26 16:00', 6000]]);
  at('Landstar_Bulk_Yesterday.xlsx', NOW - 14 * 60 * MIN); // 7 PM the evening before
  const result = await settleReviewFiles([posting(...onBoard)], { ...options, removalRequests: { [signature(...covered)]: NOW - 5 * MIN } });
  assert.deepEqual(result.settled, ['Landstar_Bulk_Done.xlsx']);
  assert.deepEqual(result.archived, ['Landstar_Bulk_Yesterday.xlsx']);
  assert.deepEqual(result.retried, []);
  assert.deepEqual(fs.readdirSync(downloads), [], 'nothing goes back to the upload bot');
  assert.deepEqual(fs.readdirSync(uploaded), ['Landstar_Bulk_Done.xlsx']);
  assert.deepEqual(fs.readdirSync(archive), ['Landstar_Bulk_Yesterday.xlsx']);
});

test('with the saved board reading: judged only by a reading taken well after the file, never by an empty one', async () => {
  const { review, downloads, at, options } = folders();
  writeExport(review, 'Landstar_Bulk_Cut.xlsx', [['30303', '33801', '12/10/26 16:00', 6000]]);
  at('Landstar_Bulk_Cut.xlsx', NOW - 20 * MIN);
  const other = new Set([signature('35673', '93608', '12/11/26 20:00', 42000)]);
  const early = await settleReviewFiles(null, { ...options, boardSignatures: other, boardAt: NOW - 15 * MIN });
  assert.deepEqual(early.retried, [], 'that reading is from 5 minutes after the file: Landstar may not have finished');
  assert.deepEqual(early.waiting.map(item => item.file), ['Landstar_Bulk_Cut.xlsx']);
  const empty = await settleReviewFiles(null, { ...options, boardSignatures: new Set(), boardAt: NOW - MIN });
  assert.deepEqual(empty, { settled: [], waiting: [], archived: [], retried: [] }, 'an empty reading is a failed reading');
  const late = await settleReviewFiles(null, { ...options, boardSignatures: other, boardAt: NOW - 2 * MIN });
  assert.deepEqual(late.retried, ['Landstar_Bulk_Cut.xlsx']);
  assert.deepEqual(fs.readdirSync(downloads), ['Landstar_Bulk_Cut.xlsx']);
});

test('the TMS buttons: Send again sends the missing loads now, Clear puts the file away', async () => {
  const { review, archive, downloads, options } = folders();
  const onBoard = ['35673', '93608', '12/11/26 20:00', 42000];
  const missing = ['30303', '33801', '12/10/26 16:00', 6000];
  writeExport(review, 'Landstar_Bulk_Stuck.xlsx', [onBoard, missing]);
  writeExport(review, 'Landstar_Bulk_Gone.xlsx', [missing]);
  fs.writeFileSync(path.join(review, 'Landstar_Bulk_Gone - Landstar screen.png'), 'x');
  const board = { boardSignatures: new Set([signature(...onBoard)]), boardAt: NOW - MIN };
  const sent = await handleReviewFile('Landstar_Bulk_Stuck.xlsx', 'resend', { ...options, board });
  assert.equal(sent.ok, true);
  assert.match(sent.message, /1 of 2 load\(s\) on the board; sending the other 1 once more/);
  assert.deepEqual(fileSignatures(path.join(downloads, 'Landstar_Bulk_Stuck.xlsx')), [signature(...missing)], 'made a minute ago, and still sent: the button does not wait');
  const cleared = await handleReviewFile('Landstar_Bulk_Gone.xlsx', 'clear', options);
  assert.equal(cleared.ok, true);
  assert.deepEqual(fs.readdirSync(review), []);
  assert.ok(fs.readdirSync(archive).includes('Landstar_Bulk_Gone.xlsx') && fs.readdirSync(archive).includes('Landstar_Bulk_Gone - Landstar screen.png'));
  assert.equal((await handleReviewFile('Landstar_Bulk_Gone.xlsx', 'clear', options)).ok, false, 'already handled');
  assert.equal((await handleReviewFile('..\\..\\secret.xlsx', 'clear', options)).ok, false, 'only files in the review folder');
  assert.equal((await handleReviewFile('Landstar_Bulk_Stuck.xlsx', 'delete', options)).ok, false);
});

test('removal requests are remembered by posting key for three days', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'removals-')), 'removal-requests.json');
  const first = { posting: { originZip: '43078', destZip: '94533', pickupThru: '12/11/26 16:00', deliveryThru: '12/14/26 16:00', weight: 42000 } };
  assert.equal(noteRemovalRequests([first, { posting: { originZip: '', destZip: '1' } }, null], NOW, file), 1);
  assert.deepEqual(readRemovalRequests(file), { '43078|94533|12/11/26 16:00|42000': NOW });
  noteRemovalRequests([{ posting: { originZip: '2766', destZip: '01581', pickupThru: '12/21/26 11:01', weight: '37748' } }], NOW + 4 * 24 * 60 * MIN, file);
  assert.deepEqual(Object.keys(readRemovalRequests(file)), ['02766|01581|12/21/26 11:01|37748'], 'the old one is dropped; ZIP codes are read like the board\'s');
  assert.deepEqual(readRemovalRequests(path.join(path.dirname(file), 'none.json')), {});
});

test('a file a bot is still sending is left alone; the wait counts from when it was sent', async () => {
  const { review, downloads, at, options } = folders();
  const rows = [['30303', '33801', '12/10/26 16:00', 6000]];
  const note = (name, value) => fs.writeFileSync(path.join(review, `${name} - Landstar sending.json`), JSON.stringify(value));
  // Exported 40 minutes ago, waited in a long line, and a bot started sending it 3 minutes ago.
  writeExport(review, 'Landstar_Bulk_Sending.xlsx', rows);
  at('Landstar_Bulk_Sending.xlsx', NOW - 40 * MIN);
  note('Landstar_Bulk_Sending', { pid: 4242, at: NOW - 3 * MIN });
  // Sent 5 minutes ago and the bot gave up on it (Landstar showed no result): too soon for a second try.
  writeExport(review, 'Landstar_Bulk_JustFailed.xlsx', rows);
  at('Landstar_Bulk_JustFailed.xlsx', NOW - 40 * MIN);
  note('Landstar_Bulk_JustFailed', { pid: 4242, at: NOW - 5 * MIN, endedAt: NOW - 1 * MIN });
  // Sent 20 minutes ago by a bot that was stopped in the middle (an update): its process is gone.
  writeExport(review, 'Landstar_Bulk_CutOff.xlsx', rows);
  at('Landstar_Bulk_CutOff.xlsx', NOW - 40 * MIN);
  note('Landstar_Bulk_CutOff', { pid: 999, at: NOW - 20 * MIN });
  // A note whose file already left the folder.
  note('Landstar_Bulk_Posted', { pid: 4242, at: NOW - 2 * MIN });
  const result = await settleReviewFiles([], { ...options, processAlive: pid => pid === 4242 });
  assert.deepEqual(result.retried, ['Landstar_Bulk_CutOff.xlsx']);
  assert.deepEqual(result.waiting.map(item => item.file), ['Landstar_Bulk_JustFailed.xlsx'], 'the one being sent is not even listed');
  assert.deepEqual(fs.readdirSync(downloads), ['Landstar_Bulk_CutOff.xlsx']);
  assert.ok(fs.existsSync(path.join(review, 'Landstar_Bulk_Sending.xlsx')) && fs.existsSync(path.join(review, 'Landstar_Bulk_Sending - Landstar sending.json')));
  assert.equal(fs.existsSync(path.join(review, 'Landstar_Bulk_Posted - Landstar sending.json')), false, 'the leftover note is cleaned up');
  assert.equal(fs.existsSync(path.join(review, 'Landstar_Bulk_CutOff - Landstar sending.json')), false, 'its note went to the archive with it');
});

// Daniel 2026-12-15: Landstar answered two files with 502 / 504 and made nothing from them ("0 of 6 on the
// board"); they waited the full 15 minutes to go again.
test('a file Landstar made no batch from goes again after 5 minutes, by a board reading taken after the try', async () => {
  const { review, downloads, at, options } = folders();
  const rows = [['30303', '33801', '12/10/26 16:00', 6000]];
  const note = (name, value) => fs.writeFileSync(path.join(review, `${name} - Landstar sending.json`), JSON.stringify(value));
  const other = new Set([signature('35673', '93608', '12/11/26 20:00', 42000)]);
  writeExport(review, 'Landstar_Bulk_NoBatch.xlsx', rows);
  at('Landstar_Bulk_NoBatch.xlsx', NOW - 30 * MIN);
  // Sent 4 minutes ago: too soon even for this one.
  note('Landstar_Bulk_NoBatch', { pid: 4242, at: NOW - 4 * MIN, endedAt: NOW - 2 * MIN, noBatch: true });
  const soon = await settleReviewFiles(null, { ...options, boardSignatures: other, boardAt: NOW - MIN });
  assert.deepEqual(soon.retried, []);
  assert.deepEqual(soon.waiting.map(item => item.file), ['Landstar_Bulk_NoBatch.xlsx']);
  // Sent 6 minutes ago, but the board reading is from only a minute after the try: not yet.
  note('Landstar_Bulk_NoBatch', { pid: 4242, at: NOW - 6 * MIN, endedAt: NOW - 4 * MIN, noBatch: true });
  const oldReading = await settleReviewFiles(null, { ...options, boardSignatures: other, boardAt: NOW - 5 * MIN });
  assert.deepEqual(oldReading.retried, []);
  // The same file without the mark still waits its 15 minutes.
  writeExport(review, 'Landstar_Bulk_Usual.xlsx', [['30304', '33802', '12/10/26 16:00', 7000]]);
  at('Landstar_Bulk_Usual.xlsx', NOW - 30 * MIN);
  note('Landstar_Bulk_Usual', { pid: 4242, at: NOW - 6 * MIN, endedAt: NOW - 4 * MIN });
  const result = await settleReviewFiles(null, { ...options, boardSignatures: other, boardAt: NOW - MIN });
  assert.deepEqual(result.retried, ['Landstar_Bulk_NoBatch.xlsx']);
  assert.deepEqual(result.waiting.map(item => item.file), ['Landstar_Bulk_Usual.xlsx']);
  assert.deepEqual(fs.readdirSync(downloads), ['Landstar_Bulk_NoBatch.xlsx']);
  // Its loads are on the board after all: cleared, nothing sent twice.
  writeExport(review, 'Landstar_Bulk_Posted.xlsx', rows);
  at('Landstar_Bulk_Posted.xlsx', NOW - 30 * MIN);
  note('Landstar_Bulk_Posted', { pid: 4242, at: NOW - 6 * MIN, endedAt: NOW - 4 * MIN, noBatch: true });
  const posted = await settleReviewFiles(null, { ...options, boardSignatures: new Set([signature('30303', '33801', '12/10/26 16:00', 6000)]), boardAt: NOW - MIN });
  assert.deepEqual(posted.settled, ['Landstar_Bulk_Posted.xlsx']);
  assert.deepEqual(posted.retried, []);
});
