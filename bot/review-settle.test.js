const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const XLSX = require('xlsx');
const { settleReviewFiles } = require('./review-settle');

const header = ['Origin ZipCode', 'Destination ZipCode', 'Pickup Date (Thru)', 'Weight'];
function writeExport(folder, name, rows) {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([header, ...rows]), 'Sheet1');
  XLSX.writeFile(workbook, path.join(folder, name));
}
const posting = (origin, dest, thru, weight) => ({ OriginZipCode: origin, DestinationZipCode: dest, PickupThruDateForDisplay: thru, Weight: weight });

test('a review file whose loads are all on the board is cleared; one with a load missing stays', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'review-'));
  const review = path.join(root, 'review');
  const uploaded = path.join(root, 'uploaded');
  const archive = path.join(root, 'archive');
  fs.mkdirSync(review);
  writeExport(review, 'Landstar_Bulk_A.xlsx', [['35673', '93608', '12/04/26 20:00', 42000], ['60007', '76063', '12/05/26 13:00', 41000]]);
  fs.writeFileSync(path.join(review, 'Landstar_Bulk_A - Landstar reply.txt'), '504');
  writeExport(review, 'Landstar_Bulk_B.xlsx', [['35673', '93608', '12/04/26 20:00', 42000], ['80202', '76063', '12/05/26 13:00', 40000]]);
  const board = [posting('35673', '93608', '12/04/26 20:00', 42000), posting('60007', '76063', '12/05/26 13:00', 41000)];
  const result = settleReviewFiles(board, { reviewFolder: review, uploadedFolder: uploaded, archiveFolder: archive });
  assert.deepEqual(result.settled, ['Landstar_Bulk_A.xlsx']);
  assert.deepEqual(result.waiting, [{ file: 'Landstar_Bulk_B.xlsx', found: 1, total: 2 }]);
  assert.deepEqual(fs.readdirSync(review).sort(), ['Landstar_Bulk_B.xlsx']);
  assert.deepEqual(fs.readdirSync(uploaded), ['Landstar_Bulk_A.xlsx']);
  assert.deepEqual(fs.readdirSync(archive), ['Landstar_Bulk_A - Landstar reply.txt']);
  assert.deepEqual(settleReviewFiles([], { reviewFolder: review, uploadedFolder: uploaded, archiveFolder: archive }).settled, [], 'an empty board settles nothing');
});

test('the bot settles review files itself: archived after a Mass unpost or a day, sent once more after 30 minutes (2026-12-08)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'review-'));
  const review = path.join(root, 'review');
  const archive = path.join(root, 'archive');
  const downloads = path.join(root, 'downloads');
  fs.mkdirSync(review);
  fs.mkdirSync(downloads);
  const rows = [['35673', '93608', '12/04/26 20:00', 42000]];
  writeExport(review, 'Landstar_Bulk_Old.xlsx', rows);
  writeExport(review, 'Landstar_Bulk_Retry.xlsx', rows);
  writeExport(review, 'Landstar_Bulk_New.xlsx', rows);
  const now = Date.now();
  const at = (name, ms) => fs.utimesSync(path.join(review, name), new Date(ms), new Date(ms));
  at('Landstar_Bulk_Old.xlsx', now - 3 * 60 * 60 * 1000);
  at('Landstar_Bulk_Retry.xlsx', now - 45 * 60 * 1000);
  at('Landstar_Bulk_New.xlsx', now - 5 * 60 * 1000);
  const options = { reviewFolder: review, uploadedFolder: path.join(root, 'uploaded'), archiveFolder: archive, retryFolder: downloads, now, massUnpostAt: now - 2 * 60 * 60 * 1000 };
  const result = settleReviewFiles([], options);
  assert.deepEqual(result.archived, ['Landstar_Bulk_Old.xlsx'], 'made before the Mass unpost');
  assert.deepEqual(result.retried, ['Landstar_Bulk_Retry.xlsx']);
  assert.deepEqual(result.waiting.map(item => item.file), ['Landstar_Bulk_New.xlsx'], 'too new to judge');
  assert.ok(fs.existsSync(path.join(downloads, 'Landstar_Bulk_Retry.xlsx')), 'back in Downloads for the upload bot');
  // It came back to review after the second try: now it waits for Daniel.
  fs.renameSync(path.join(downloads, 'Landstar_Bulk_Retry.xlsx'), path.join(review, 'Landstar_Bulk_Retry.xlsx'));
  const again = settleReviewFiles([], options);
  assert.deepEqual(again.waiting.map(item => item.file).sort(), ['Landstar_Bulk_New.xlsx', 'Landstar_Bulk_Retry.xlsx']);
  const { readRetried } = require('./review-settle');
  assert.ok(readRetried(archive).has('Landstar_Bulk_Retry.xlsx'));
});
