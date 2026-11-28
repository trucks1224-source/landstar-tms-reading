const assert = require('node:assert/strict');
const test = require('node:test');
const { isBotPosting, signature, serialToBoardTime } = require('./bot-postings');

test('only postings that match a spreadsheet the bot uploaded count as the bot\'s', () => {
  // 11/10/2026 14:00 as an Excel serial, the way the exported spreadsheet stores it.
  const pickupThru = 46336 + 14 / 24;
  assert.equal(serialToBoardTime(pickupThru), '11/10/26 14:00');
  const uploaded = new Set([signature(7036, '29730', serialToBoardTime(pickupThru), 41675)]);
  const board = { OriginZipCode: '07036', DestinationZipCode: '29730', PickupThruDateForDisplay: '11/10/26 14:00', Weight: 41675 };
  assert.equal(isBotPosting(board, uploaded), true, 'ZIPs lose their leading zero in Excel');
  assert.equal(isBotPosting({ ...board, Weight: 30000 }, uploaded), false, 'a Quick Post load is not in any upload');
  assert.equal(isBotPosting({ ...board, PickupThruDateForDisplay: '11/10/26 15:00' }, uploaded), false);
});

test('the ledger remembers uploads after their spreadsheet is cleaned up, for 45 days', () => {
  const os = require('os'); const path = require('path'); const fs = require('fs');
  const { mergeLedger } = require('./bot-postings');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-')), 'ledger.json');
  const day = 86400000;
  assert.deepEqual(mergeLedger(new Set(['a']), 0, file), ['a']);
  assert.deepEqual(mergeLedger(new Set(), 10 * day, file), ['a'], 'still known after the file is gone');
  assert.deepEqual(mergeLedger(new Set(), 46 * day, file), [], 'forgotten after 45 days');
});

test('a file Landstar refused only partly: the other rows count as posted', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const XLSX = require('xlsx');
  const { partlyPostedSignatures } = require('./bot-postings');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'errors-'));
  const header = ['Origin Zipcode (Required)', 'Destination Zipcode (Required)', 'Pickup Date (Thru)', 'Weight'];
  // 46360.625 = 12/04/2026 15:00
  const rows = [header, ['29403', '29673', 46360.625, 12326], ['43443', '44035', 46360.625, 44000]];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), 'Sheet1');
  const file = path.join(folder, 'Landstar_Bulk_R_X_O_2429200___Flat_1of2.xlsx');
  XLSX.writeFile(workbook, file);
  fs.writeFileSync(`${file}.review.json`, JSON.stringify({ landstar: { count: 1, truncated: false, drafts: [
    { listing: { originZipCode: '29403    ', destinationZipCode: '29673    ', pickupEndDateTime: '2026-12-04T15:00:00', weight: 12326 } }
  ] } }));
  assert.deepEqual(partlyPostedSignatures(folder), ['43443|44035|12/04/26 15:00|44000'], 'the refused Charleston row is left out');
});
