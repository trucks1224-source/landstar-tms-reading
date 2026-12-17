const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const XLSX = require('xlsx');

// Everything these tests write stays in a scratch folder (set before the bot files are loaded).
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'booking-posts-'));
process.env.ASSIGN_QUEUE_FILE = path.join(dir, 'assign-queue.json');
process.env.MANUAL_EXPORTS_FILE = path.join(dir, 'manual-exports.json');
process.env.RATE_LOCKS_FILE = path.join(dir, 'rate-locks.json');

const { noteBookingPost, isBookingPost, bookingRows, readBookingPosts, KEEP_MS } = require('./booking-posts');
const { postingSignature, signature, serialToBoardTime } = require('./bot-postings');
const { enqueueAssign, readAssignQueue, writeAssignQueue, dueAssignQueue } = require('./status-server');
const { judgeMissingPosting, reconcileAssignQueue, POSTING_WAIT_MS } = require('./assign');

// Order #45 (COOLM flatbed, Blytheville AR -> Grapeland TX), booked 12/10 with truck 433225 after its
// posting had left the board.
const posting = { originZip: '72315', destZip: '75844', pickupThru: '12/11/26 16:00', deliveryThru: '12/12/26 12:00', weight: 45090 };
const NOW = new Date(2026, 11, 10, 10, 20).getTime();

test('a load Book Load posts first is noted by its posting key and forgotten after 2 hours', () => {
  const file = path.join(dir, 'posts-1.json');
  assert.equal(noteBookingPost(posting, NOW, file), true);
  const key = signature('72315', '75844', '12/11/26 16:00', 45090);
  assert.equal(isBookingPost(key, file, NOW + 60 * 1000), true);
  // The board's own row of that posting gives the same key (what the board rate worker checks).
  const onBoard = { OriginZipCode: '72315', DestinationZipCode: '75844', PickupThruDateForDisplay: '12/11/26 16:00', Weight: 45090 };
  assert.equal(isBookingPost(postingSignature(onBoard), file, NOW), true);
  assert.equal(isBookingPost(postingSignature({ ...onBoard, PickupThruDateForDisplay: '12/12/26 16:00' }), file, NOW), false, 'the same lane on another day is another load');
  assert.equal(isBookingPost(postingSignature({ ...onBoard, Weight: 43300 }), file, NOW), false, 'another weight is another load');
  assert.equal(isBookingPost(key, file, NOW + KEEP_MS + 1), false, 'forgotten after 2 hours');
  assert.equal(isBookingPost('', file, NOW), false);
  assert.equal(noteBookingPost({ originZip: '', destZip: '75844', pickupThru: '12/11/26 16:00' }, NOW, file), false, 'no ZIP: nothing to recognize it by');
  // A later one is added; the old one drops out when its time is up.
  noteBookingPost({ ...posting, originZip: '07032' }, NOW + KEEP_MS - 1000, file);
  assert.equal(Object.keys(readBookingPosts(file, NOW + KEEP_MS - 500)).length, 2);
  assert.deepEqual(Object.keys(readBookingPosts(file, NOW + KEEP_MS + 5000)), [signature('07032', '75844', '12/11/26 16:00', 45090)]);
  assert.deepEqual(readBookingPosts(path.join(dir, 'missing.json'), NOW), {});
});

test('the bot keeps "wait for the posting" on a booking, notes the load, and looks again only when it is due', () => {
  enqueueAssign([{ customer: 'COOLM 2698845 - FLAT', loadId: '45', truck: '433225', driver: 'LAZERICK', waitForPosting: true, posting }]);
  enqueueAssign([{ customer: 'Para 1522166 - VAN', loadId: '2295507', truck: '420371', askToPost: true, posting: { originZip: '07032', destZip: '32207', pickupThru: '12/11/26 15:00' } }]);
  enqueueAssign([{ customer: 'RXO', loadId: '7', truck: '111', posting: { originZip: '60007', destZip: '76063', pickupThru: '12/11/26 13:00' } }]);
  const queue = readAssignQueue();
  const waiting = queue.find(item => item.loadId === '45');
  assert.equal(waiting.waitForPosting, true);
  assert.ok(Date.now() - waiting.queuedAt < 10 * 1000, 'the wait is counted from when the bot got the booking');
  assert.equal(queue.find(item => item.loadId === '2295507').askToPost, true);
  const plain = queue.find(item => item.loadId === '7');
  assert.deepEqual(['askToPost', 'waitForPosting', 'queuedAt'].filter(key => key in plain), [], 'a plain booking is queued as before');
  // Noted beside the assign queue: the rate check and the rate worker read it from there.
  assert.equal(fs.existsSync(path.join(dir, 'booking-posts.json')), true);
  assert.equal(isBookingPost(signature('72315', '75844', '12/11/26 16:00', 45090)), true);
  assert.equal(isBookingPost(signature('07032', '32207', '12/11/26 15:00', 0)), false, 'only a load that is being posted for its booking');

  const now = Date.now();
  writeAssignQueue(queue.map(item => (item.loadId === '45' ? { ...item, nextTryAt: now + 20 * 1000 } : item)));
  assert.deepEqual(dueAssignQueue(now).map(item => item.loadId).sort(), ['2295507', '7']);
  assert.deepEqual(dueAssignQueue(now + 20 * 1000).map(item => item.loadId).sort(), ['2295507', '45', '7']);
  assert.equal(readAssignQueue().length, 3, 'the waiting booking stays in the queue');
});

test('a booked load that is not on the board: wait when the TMS just posted it, say so when the TMS can post it', () => {
  const item = { customer: 'COOLM 2698845 - FLAT', loadId: '45', truck: '433225', posting };
  // As before: three looks, then "assign it by hand".
  assert.deepEqual(judgeMissingPosting(item, 0, NOW), { ok: false, retry: true, message: 'its Landstar posting was not found on the board' });
  assert.match(judgeMissingPosting({ ...item, recoverPosting: true }, 0, NOW).message, /no matching bot-uploaded posting/);
  // The TMS can post it: told at once, no retries.
  assert.deepEqual(judgeMissingPosting({ ...item, askToPost: true }, 0, NOW), { ok: false, retry: false, notPosted: true, message: 'it is not posted on Landstar' });
  // ...but never when a posting with the same details is there that the bot did not upload (posted by hand).
  const byHand = judgeMissingPosting({ ...item, askToPost: true, recoverPosting: true }, 1, NOW);
  assert.equal(byHand.notPosted, undefined);
  assert.equal(byHand.retry, true);
  // The TMS just sent it to Landstar: keep looking, without using up its three tries.
  const waiting = { ...item, waitForPosting: true, queuedAt: NOW };
  assert.deepEqual(judgeMissingPosting(waiting, 0, NOW + 4 * 60 * 1000), { wait: true, nextTryAt: NOW + 4 * 60 * 1000 + 20 * 1000 });
  const late = judgeMissingPosting(waiting, 0, NOW + POSTING_WAIT_MS);
  assert.deepEqual([late.ok, late.retry, late.notPosted], [false, false, undefined], 'after 30 minutes it is reported once, not posted again');
  assert.match(late.message, /did not show on the board in 30 minutes/);
  assert.equal(judgeMissingPosting({ ...item, waitForPosting: true }, 0, NOW).wait, undefined, 'no start time: never waits for ever');
});

test('a booking that waits for its posting stays queued with its next look and all three tries', () => {
  const item = { customer: 'COOLM 2698845 - FLAT', loadId: '45', truck: '433225', attempts: 0, waitForPosting: true, queuedAt: NOW };
  const done = new Map([['COOLM 2698845 - FLAT|45', { request: JSON.stringify(item), state: 'wait', nextTryAt: NOW + 20000 }]]);
  assert.deepEqual(reconcileAssignQueue([item], done), [{ ...item, nextTryAt: NOW + 20000 }]);
  // The next round sees the item with its nextTryAt and waits again.
  const again = { ...item, nextTryAt: NOW + 20000 };
  const doneAgain = new Map([['COOLM 2698845 - FLAT|45', { request: JSON.stringify(again), state: 'wait', nextTryAt: NOW + 80000 }]]);
  assert.deepEqual(reconcileAssignQueue([again], doneAgain), [{ ...again, nextTryAt: NOW + 80000 }]);
  // Another truck sent meanwhile is a new request: kept as it is.
  const other = { ...item, truck: '572203' };
  assert.deepEqual(reconcileAssignQueue([other], done), [other]);
});

// A pretend Landstar board for the export rate check: ATZ and agency XYZ have Dayton -> Tucker, and
// XYZ has Dayton -> Macon, on the day asked for.
function fakeBoard(calls) {
  return { evaluate: async (_fn, options) => {
    if (!options) return [{ text: 'Van', items: [{ text: 'VAN' }, { text: '53VN' }] }];
    calls.push(options.body);
    const from = `${options.body.PickupDate.replace(/\/\d{2}(\d{2})$/, '/$1')} 08:00`;
    const row = (Agency, TotalRevenue, DestinationCity, DestinationZipCode, LoadId) => ({
      Agency, TotalRevenue, LoadId, TrailerTypes: ['VAN'], PickupFromDateForDisplay: from, OriginState: 'OH', DestinationState: 'GA',
      OriginCity: 'DAYTON', OriginZipCode: '45401', DestinationCity, DestinationZipCode
    });
    return [row('ATZ', 2400, 'TUCKER', '30084', 1), row('XYZ', 3000, 'TUCKER', '30084', 2), row('XYZ', 3000, 'MACON', '31201', 3)];
  } };
}
const headers = ['Origin City', 'Origin Zipcode', 'Origin Country', 'Destination City', 'Destination Zipcode', 'Destination Country',
  'Pickup Date (From)', 'Pickup Date (Thru)', 'Load Posting Code', 'Equipment 1', 'Rate', 'Carrier Amt', 'Weight'];
const tomorrow = hour => {
  const now = new Date();
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + 1, hour) / 86400000 + 25569;
};
function writeExport(name, rows) {
  const file = path.join(dir, name);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([headers, ...rows]), 'Loads');
  XLSX.writeFile(workbook, file);
  return file;
}
const exportRow = (destCity, destZip, rate, weight) => ['Dayton', '45401', 'US', destCity, destZip, 'US', tomorrow(8), tomorrow(15), 'ANQ', 'VAN', rate, '', weight];

test('export rate check: a load posted for its booking goes up exactly as typed, even when ATZ has the lane', async () => {
  const { checkFiles, OUTBID_BY } = require('./rate-check');
  const file = writeExport('Landstar_Bulk_Para_1522166___VAN.xlsx', [
    exportRow('Tucker', '30084', 2350, 43000), // booked at $2,350: ATZ has the lane, XYZ pays $3,000
    exportRow('Tucker', '30084', 2350, 42000), // the same lane, not booked: ATZ has it
    exportRow('Macon', '31201', 2500, 41000) // not booked: XYZ pays more
  ]);
  noteBookingPost({ originZip: '45401', destZip: '30084', pickupThru: serialToBoardTime(tomorrow(15)), weight: 43000 });
  assert.deepEqual([...bookingRows(file)], [2], 'only the booked load, by ZIPs, pickup end and weight');
  const calls = [];
  const [result] = await checkFiles(fakeBoard(calls), [file], { apply: true, log() {} });
  assert.deepEqual([...result.skips], [3], 'the load that is not booked is still left to ATZ');
  assert.deepEqual([...result.changes], [{ rowNumber: 4, newRate: 3000 + OUTBID_BY }], 'and the other one is still raised over XYZ');
  const rows = XLSX.utils.sheet_to_json(XLSX.readFile(file).Sheets.Loads, { header: 1 }).slice(1);
  assert.deepEqual(rows.map(row => [row[3], row[10], row[12]]), [['Tucker', 2350, 43000], ['Macon', 3000 + OUTBID_BY, 41000]]);

  // A file with only the booked load needs no board search at all.
  const alone = writeExport('Landstar_Bulk_COOLM_2698845___FLAT.xlsx', [exportRow('Tucker', '30084', 2350, 43000)]);
  const searches = [];
  const [only] = await checkFiles(fakeBoard(searches), [alone], { apply: true, log() {} });
  assert.deepEqual([[...only.skips], [...only.changes], only.remaining, searches.length], [[], [], 1, 0]);

  // Without a booking the same row is handled as always (left to ATZ).
  const plain = writeExport('Landstar_Bulk_Para_1522166___FLAT.xlsx', [exportRow('Tucker', '30084', 2350, 44000)]);
  const [normal] = await checkFiles(fakeBoard([]), [plain], { apply: true, log() {} });
  assert.deepEqual([...normal.skips], [2]);
});

test.after(() => { fs.rmSync(dir, { recursive: true, force: true }); });

test('a carrier booking keeps its carrier pay in the bot queue (2555744 to B C Freight was refused "no carrier pay", 12/17)', () => {
  writeAssignQueue([]);
  const posting = { originZip: '82710', destZip: '96080', pickupThru: '12/18/26 23:00', deliveryThru: '12/19/26 08:01', weight: 41500 };
  enqueueAssign([{ customer: 'AMERI 18347- ATZ', loadId: '2555744', carrierMc: '819284', carrierName: 'B C Freight Corp', carrierPay: 3400, driver: 'MARK', posting }]);
  const entry = readAssignQueue().find(item => item.loadId === '2555744');
  assert.equal(entry.carrierPay, 3400);
  assert.equal(entry.carrierMc, '819284');
  writeAssignQueue([]);
});
