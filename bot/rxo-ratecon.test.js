const test = require('node:test');
const assert = require('node:assert/strict');
const { parseRxoRateCon, splitNameAddress, readRxoRateConfirmation } = require('./rxo-ratecon');

const items = rows => rows.map(([x, y, w, str]) => ({ x, y, w, str }));

// Load 24951476 (12/14): both stops on page 2, a delivery name on three lines and a street on two.
const NEW_HAVEN = [
  items([[55, 710, 69, 'LZ24951476'], [262, 739, 107, 'Load Confirmation'], [288, 725, 53, '24951476']]),
  items([[23, 481, 120, 'ORDER INFORMATION'], [20, 458, 36, 'Order #'], [148, 458, 86, 'Total Weight (lbs.)'], [277, 458, 52, 'Equipment'], [407, 458, 26, 'Temp'], [498, 458, 57, 'Reference #'],
    [20, 440, 44, '24951476'], [148, 440, 42, '18173.00'], [277, 440, 60, 'Van - 53 Feet'], [407, 440, 42, 'N/A - N/A'], [500, 440, 15, 'BM'], [536, 440, 56, '7103697022'], [500, 422, 21, 'SCA'], [536, 422, 26, 'CLLQ'],
    [23, 364, 72, 'STOP DETAIL'], [25, 339, 23, 'Type'], [60, 344, 40, 'Scheduled'], [68, 335, 25, 'Arrival'], [110, 344, 40, 'Scheduled'], [112, 335, 38, 'Departure'], [166, 339, 90, 'Name and Address'], [310, 339, 55, 'Commodity'],
    [418, 344, 92, 'Weight (lbs)/Cases/'], [451, 333, 24, 'Dims'], [548, 339, 57, 'Reference #'],
    [22, 316, 14, 'PU'], [59, 317, 25, 'Arrival'], [59, 307, 35, '12/15/26'], [59, 297, 28, '07:00 -'], [59, 287, 23, '21:00'], [109, 317, 15, 'N/A'],
    [178, 316, 66, 'Johns Manville'], [170, 303, 81, '437 N GROVE ST'], [174, 290, 74, 'Berlin, NJ 08009'],
    [270, 316, 59, 'INSULATION'], [459, 316, 23, '(684)'], [414, 291, 86, 'Dim: N/A × N/A × N/A'], [425, 316, 28, '18173'], [522, 316, 14, 'PO'], [549, 316, 56, '7103697022'],
    [22, 202, 14, 'SO'], [59, 203, 25, 'Arrival'], [59, 192, 35, '12/16/26'], [59, 182, 28, '07:00 -'], [59, 172, 23, '14:30'], [109, 203, 15, 'N/A'],
    [164, 202, 93, 'CAMERON ASHLEY'], [187, 188, 47, 'BUILDING'], [183, 175, 56, 'PRODUCTS'], [162, 162, 98, '50 IVES PLACE UNIT'], [207, 149, 7, 'B'], [161, 136, 100, 'New Haven, CT 06511'],
    [270, 202, 59, 'INSULATION'], [459, 202, 23, '(684)'], [414, 176, 86, 'Dim: N/A × N/A × N/A'], [425, 202, 28, '18173'], [522, 202, 14, 'PO'], [549, 202, 38, '3547211'],
    [387, 801, 232, 'CARRIER RATE CONFIRMATION PAGE 2 of 5']])
];

// Load 24927536 (12/15): the stops on page 3 (no "STOP DETAIL" heading there), one appointment time,
// the ZIP on its own line, a street on two lines whose second has no number, notes right under the stops.
const LANCASTER = [
  items([[23, 481, 120, 'ORDER INFORMATION'], [498, 458, 57, 'Reference #'], [20, 440, 44, '24927536'], [500, 440, 15, 'BM'], [536, 440, 56, '6106888647'], [23, 274, 72, 'STOP DETAIL']]),
  items([[55, 710, 69, 'LZ24927536'], [520, 710, 58, 'AT4090.00'], [262, 739, 107, 'Load Confirmation'], [288, 725, 53, '24927536'],
    [25, 677, 23, 'Type'], [60, 683, 40, 'Scheduled'], [68, 674, 25, 'Arrival'], [110, 683, 40, 'Scheduled'], [112, 674, 38, 'Departure'], [166, 677, 90, 'Name and Address'], [310, 677, 55, 'Commodity'],
    [418, 683, 92, 'Weight (lbs)/Cases/'], [451, 672, 24, 'Dims'], [548, 677, 57, 'Reference #'],
    [22, 655, 14, 'PU'], [59, 656, 25, 'Arrival'], [59, 646, 35, '12/15/26'], [59, 635, 22, '11:00'], [109, 656, 15, 'N/A'],
    [165, 655, 91, 'PACCAR C/O BIG E'], [163, 642, 95, '3254 WEST TRINITY'], [180, 628, 61, 'BOULEVARD'], [172, 615, 78, 'Grand Prairie, TX'], [197, 602, 28, '75050'],
    [270, 655, 113, 'AUTOMOTIVE FREIGHT'], [459, 655, 12, '(1)'], [414, 629, 86, 'Dim: N/A × N/A × N/A'], [447, 655, 6, '1'],
    [22, 540, 14, 'SO'], [59, 541, 25, 'Arrival'], [59, 531, 35, '12/18/26'], [59, 521, 23, '09:00'], [109, 541, 15, 'N/A'],
    [170, 540, 82, 'PACCAR PARTS -'], [181, 527, 60, 'LANCASTER'], [173, 514, 76, '3001 INDUSTRY'], [195, 501, 31, 'DRIVE'], [165, 488, 92, 'Lancaster, PA 17603'],
    [270, 540, 113, 'AUTOMOTIVE FREIGHT'], [459, 540, 12, '(1)'], [414, 515, 86, 'Dim: N/A × N/A × N/A'], [447, 540, 6, '1'],
    [23, 354, 38, 'NOTES'], [20, 338, 58, 'Order Notes'], [20, 320, 251, 'Paperwork must be submitted within 48 hours of delivery'], [20, 132, 127, 'Pickup appointment required'],
    [387, 801, 232, 'CARRIER RATE CONFIRMATION PAGE 3 of 5']])
];

test("RXO rate confirmation: the delivery's name, street, city and window, with its PO (12/15)", () => {
  const read = parseRxoRateCon(NEW_HAVEN);
  assert.equal(read.error, undefined);
  assert.equal(read.order, '24951476');
  assert.deepEqual(read.drop, {
    kind: 'drop', name: 'CAMERON ASHLEY BUILDING PRODUCTS', address: '50 IVES PLACE UNIT B', city: 'New Haven', state: 'CT', zip: '06511',
    early: { date: '12/16/2026', time: '07:00' }, late: { date: '12/16/2026', time: '14:30' }, references: ['PO 3547211']
  });
  assert.deepEqual(read.pickup, {
    kind: 'pickup', name: 'Johns Manville', address: '437 N GROVE ST', city: 'Berlin', state: 'NJ', zip: '08009',
    early: { date: '12/15/2026', time: '07:00' }, late: { date: '12/15/2026', time: '21:00' }, references: ['PO 7103697022']
  });
});

test('RXO rate confirmation: stops on a later page, an appointment (one time), the ZIP on its own line (12/15)', () => {
  const read = parseRxoRateCon(LANCASTER);
  assert.equal(read.error, undefined);
  assert.equal(read.order, '24927536');
  assert.deepEqual(read.drop, {
    kind: 'drop', name: 'PACCAR PARTS - LANCASTER', address: '3001 INDUSTRY DRIVE', city: 'Lancaster', state: 'PA', zip: '17603',
    early: { date: '12/18/2026', time: '09:00' }, late: { date: '12/18/2026', time: '09:00' }, references: []
  });
  assert.equal(read.pickup.name, 'PACCAR C/O BIG E');
  assert.equal(read.pickup.address, '3254 WEST TRINITY BOULEVARD');
  assert.equal(`${read.pickup.city}, ${read.pickup.state} ${read.pickup.zip}`, 'Grand Prairie, TX 75050');
});

test('RXO rate confirmation: the first one (no street addresses) waits; extra deliveries are read; unreadable ones are not guessed', () => {
  // "Rate_without_Ref_No_&_Street_Address": only the city under each stop.
  const early = [items([[55, 710, 69, 'LZ24996487'], [166, 677, 90, 'Name and Address'], [112, 674, 38, 'Departure'],
    [22, 655, 14, 'PU'], [59, 646, 35, '12/18/26'], [59, 635, 22, '08:00'], [176, 655, 70, 'Newark, NJ 07114'],
    [22, 540, 14, 'SO'], [59, 531, 35, '12/19/26'], [59, 521, 23, '08:00'], [180, 540, 62, 'Lima, OH 45801']])];
  assert.equal(parseRxoRateCon(early).waiting, true);
  const extra = [[...LANCASTER[1], ...items([[22, 450, 14, 'SO'], [59, 441, 35, '12/19/26'], [59, 431, 23, '10:00'], [175, 450, 72, 'SECOND PLACE'], [176, 437, 70, '1 MAIN STREET'], [171, 424, 80, 'Reading, PA 19601']])]];
  // 12/16: two different deliveries are read (the second is added with Append New Drop); the last one is "drop".
  const two = parseRxoRateCon(extra);
  assert.equal(two.error, undefined);
  assert.deepEqual(two.drops.map(stop => stop.city), ['Lancaster', 'Reading']);
  assert.equal(two.drop.city, 'Reading');
  assert.match(parseRxoRateCon([items([[55, 710, 69, 'LZ1234567']])]).error, /Could not find the stops/);
  // A name that starts with a number keeps its name; a lone street has no name to type.
  assert.deepEqual(splitNameAddress(['84 LUMBER', '100 MAIN ST', 'Eighty Four, PA 15330']), { name: '84 LUMBER', address: '100 MAIN ST', city: 'Eighty Four', state: 'PA', zip: '15330' });
  assert.equal(splitNameAddress(['100 MAIN ST', 'Lima, OH 45801']).name, '');
});

test('RXO rate confirmation: another load\'s PDF is refused; no full email yet means wait', async () => {
  const wrong = await readRxoRateConfirmation({}, '24999999', { findLink: async () => ({ link: 'https://carrier.rxoconnect.rxo.com/rate-confirmation?id=abc' }), readItems: async () => NEW_HAVEN });
  assert.match(wrong.error, /is for load 24951476, not 24999999/);
  const waiting = await readRxoRateConfirmation({}, '24996487', { findLink: async () => ({ waiting: true, message: 'Only the "Tracking Required" email so far.' }), readItems: async () => { throw new Error('not opened'); } });
  assert.deepEqual(waiting, { waiting: true, message: 'Only the "Tracking Required" email so far.' });
  const right = await readRxoRateConfirmation({}, '24951476', { findLink: async () => ({ link: 'https://carrier.rxoconnect.rxo.com/rate-confirmation?id=abc' }), readItems: async () => NEW_HAVEN });
  assert.equal(right.drop.name, 'CAMERON ASHLEY BUILDING PRODUCTS');
});

test("RXO rate confirmation: Gmail's limit, a restarting TMS server or no email yet means wait, not failed (12/15)", async () => {
  const lookup = message => readRxoRateConfirmation({}, '32326580', { findLink: async () => { throw new Error(message); }, readItems: async () => { throw new Error('not opened'); } });
  for (const message of [
    'Gmail quota limit reached. Email checks are paused briefly and will retry on the next poll.',
    'fetch failed',
    'Could not get the RXO rate confirmation email (HTTP 502).',
    'No "RXO - Rate Confirmation - Load 32326580" email found in Gmail.'
  ]) {
    const result = await lookup(message);
    assert.equal(result.waiting, true, message);
    assert.match(result.message, /could not be looked up yet/);
  }
  // Anything else is still a real failure.
  await assert.rejects(lookup('An RXO load number is needed.'), /load number is needed/);
});

// Daniel 2026-12-15: "the delivery address rate confirmation comes in the chats". The copy the chat bot saved is
// read first; the email is only looked up without it.
test('RXO rate confirmation: the copy from the chat comes first; another load\'s copy or none falls back to the email', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ratecon-'));
  const chatFile = order => path.join(dir, `${order}.pdf`);
  fs.writeFileSync(chatFile('24951476'), '%PDF-1.4');
  const noEmail = async () => { throw new Error('the email must not be looked up'); };
  const fromChat = await readRxoRateConfirmation({}, '24951476', { chatFile, readFileItems: async () => NEW_HAVEN, findLink: noEmail });
  assert.equal(fromChat.source, 'chat');
  assert.equal(fromChat.drop.address, '50 IVES PLACE UNIT B');
  // Saved under the wrong number (another load's PDF): not used, the email is asked.
  fs.writeFileSync(chatFile('24999999'), '%PDF-1.4');
  const wrong = await readRxoRateConfirmation({}, '24999999', { chatFile, readFileItems: async () => NEW_HAVEN, findLink: async () => ({ waiting: true, message: 'no full email' }) });
  assert.equal(wrong.waiting, true);
  // No copy from the chat: the email, as before.
  const none = await readRxoRateConfirmation({}, '24951477', { chatFile, readFileItems: async () => { throw new Error('no file to read'); }, findLink: async () => ({ waiting: true, message: 'no full email' }) });
  assert.equal(none.waiting, true);
});

// Daniel 2026-12-16: "if there's multiple boxes that say SO but it has the same delivery name and delivery address it just means it
// has one pick one drop, it just multiple PO numbers".
test('SO rows with the same name and address are one drop with all its numbers', () => {
  const { mergeSameDrops } = require('./rxo-ratecon');
  const so = (refs, late) => ({ kind: 'drop', name: 'KEG 1 NORTH TEXAS', address: '213 Patriot Drive', city: 'Weatherford', state: 'TX', zip: '76087', early: { date: '12/18/2026', time: '13:00' }, late, references: refs });
  const merged = mergeSameDrops([so(['PO 31420215', 'SI 2650112029'], { date: '12/18/2026', time: '13:00' }), so(['PO 31420216', 'SI 2650112029'], { date: '12/18/2026', time: '15:00' })]);
  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0].references, ['PO 31420215', 'SI 2650112029', 'PO 31420216']);
  assert.equal(merged[0].late.time, '15:00');
  // A different place stays its own drop.
  assert.equal(mergeSameDrops([so([], null), { ...so([], null), name: 'GG Distributing', address: '12621 FM-3311', zip: '75708' }]).length, 2);
});
