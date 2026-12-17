import test from 'node:test';
import assert from 'node:assert/strict';
import zipcodes from 'zipcodes';
import { parseCityGridScreenshotText, applyEmailTableNotes } from './cityGrid.js';

// Daniel 2026-12-07: Teresa Merritt's AMERI email, the table copied out of the email (tabs between cells).
const copied = [
  'Origin city\tOrigin state\tDest city\tDest st\tEarly P/U dt\tEarly del dt',
  'VANCOUVER\tWA\tLOVELL\tWY\t12/07/2026 0600\t12/09/2026 0700',
  'GREEN RIVER\tWY\tLOVELL\tWY\t12/07/2026 0700\t12/08/2026 0700',
  'LOVELL\tWY\tCITY OF INDUSTRY\tCA\t12/07/2026 0900\t12/09/2026 0900',
  'YORK\tPA\tHAGERSTOWN\tMD\t12/08/2026 1224\t12/08/2026 0700',
  'ALVIN\tTX\tLOVELL\tWY\t12/09/2026 0730\t12/11/2026 0900',
  '',
  'WY to CA is a flatbed',
  '',
  'TX to WY is HAZMAT load',
  '',
  'Thanks,'
].join('\n').split(/\r?\n/).map(line => line.replace(/\t+/g, ' | ').trim()).filter(Boolean);

test('an AMERI table copied out of an email imports, with its flatbed and HAZMAT notes', () => {
  // The TMS reads only the table rows (two dates each); the notes are read by applyEmailTableNotes.
  const rows = copied.filter(line => (line.match(/\d{1,2}\/\d{1,2}\/\d{2,4}/g) || []).length >= 2);
  const { loads, skippedRows } = parseCityGridScreenshotText(rows, zipcodes, 'AMERI 18347- ATZ');
  assert.deepEqual(skippedRows, []);
  assert.deepEqual(loads.map(load => load.route), [
    'VANCOUVER, WA → LOVELL, WY', 'GREEN RIVER, WY → LOVELL, WY', 'LOVELL, WY → CITY OF INDUSTRY, CA',
    'YORK, PA → HAGERSTOWN, MD', 'ALVIN, TX → LOVELL, WY'
  ]);
  const noted = applyEmailTableNotes(loads, copied);
  const byRoute = Object.fromEntries(noted.map(load => [load.route, load]));
  assert.equal(byRoute['LOVELL, WY → CITY OF INDUSTRY, CA'].eCode, 'F');
  assert.equal(byRoute['ALVIN, TX → LOVELL, WY'].commodity, 'HAZMAT');
  assert.equal(byRoute['VANCOUVER, WA → LOVELL, WY'].commodity, undefined);
  assert.notEqual(byRoute['VANCOUVER, WA → LOVELL, WY'].eCode, 'F');
});

// Daniel 2026-12-11 ("Why am I getting this when I import this"): the picture of Teresa's table read the
// table line in front of the state as a letter ("LOVELL MWY") and the year one back ("121412025").
test('a state with a table line read in front of it ("MWY") and a year read one back still import', () => {
  const { loads, skippedRows } = parseCityGridScreenshotText([
    'RANCHESTER WY LOVELL MWY 121120260700 121412025 0700',
    'ALVIN TX LOVELL WY 12/11/2026 0730 12/14/2026 0900'
  ], zipcodes, 'AMERI 18347- ATZ');
  assert.deepEqual(skippedRows, []);
  assert.deepEqual(loads.map(load => load.route), ['RANCHESTER, WY → LOVELL, WY', 'ALVIN, TX → LOVELL, WY']);
  assert.match(loads[0].deliveryTime, /^12\/14\/2026/);
});
