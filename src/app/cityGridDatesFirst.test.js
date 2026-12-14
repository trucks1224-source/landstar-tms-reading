import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCityGridScreenshotText, isCityGridScreenshot } from './cityGrid.js';

// Daniel 2026-12-08: AMERI also sends the list with the dates and its order number first:
// Early P/U dt | Early del dt | Order | Brokerage | Carrier name | Origin city | O | Dest city | D | Dist.
test('AMERI list with dates and order number first imports like the usual layout', async () => {
  const zip = (await import('zipcodes')).default;
  const lines = [
    'Early P/U dt Early del dt Order Brokerag... Carrier name Origin city O... Dest city ... Dist...',
    '12/14/2026 0600 12/17/2026 0700 2555595 AVAIL COLONY WY HOLIDAY CITY OH 1146.0',
    '12/14/2026 0600 12/17/2026 0700 2555594 AVAIL COLONY WY HOLIDAY CITY OH 1146.0',
    '12/14/2026 0600 12/17/2026 0700 2555600 AVAIL COLONY WY PLANO IL 937.0',
    '12/14/2026 0600 12/16/2026 0700 2555602 AVAIL COLONY WY SHELL ROCK IA 679.0',
    '12/14/2026 0800 12/16/2026 0630 2555900 AVAIL YORK PA FORT PIERCE FL 1020.0',
    '12/10/2026 0800 12/10/2026 1731 2555798 AVAIL YORK PA SMYRNA DE 110.0'
  ];
  assert.equal(isCityGridScreenshot(lines), true);
  const { loads, skippedRows } = parseCityGridScreenshotText(lines, zip, 'AMERI 18347- ATZ');
  assert.deepEqual(skippedRows, []);
  assert.deepEqual(loads.map(load => load.id), ['1214HOL1', '1214HOL2', '1214PLA1', '1214SHE1', '1214FOR1', '1210SMY1']);
  assert.equal(loads[0].route, 'COLONY, WY → HOLIDAY CITY, OH');
  assert.equal(loads[0].pickupTime, '12/14/2026 0600 - 2300');
  assert.equal(loads[0].planningComment.includes('AMERI order 2555595'), true);
  assert.equal(loads[4].route, 'YORK, PA → FORT PIERCE, FL');
  assert.equal(loads[5].route, 'YORK, PA → SMYRNA, DE');
});

test('the usual layout (cities first) still imports', async () => {
  const zip = (await import('zipcodes')).default;
  const { loads } = parseCityGridScreenshotText(['Origin city Origin state Dest city Dest st Early P/U dt Early del dt',
    'COLONY WY BUCKEYE AZ 12/14/2026 0600 12/16/2026 0900'], zip, 'AMERI 18347- ATZ');
  assert.equal(loads[0].route, 'COLONY, WY → BUCKEYE, AZ');
  assert.equal(loads[0].planningComment.includes('AMERI order'), false);
});

test('a red pickup date on the left edge (dates-first layout) counts as a past pickup', async () => {
  const { isRedCityGridRow } = await import('./cityGrid.js');
  const width = 200;
  const height = 10;
  const pixels = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < 34; x += 1) {
    const offset = (y * width + x) * 4;
    pixels[offset] = 230; pixels[offset + 1] = 20; pixels[offset + 2] = 20;
  }
  assert.equal(isRedCityGridRow(pixels, width, height, { y0: 0, y1: 9 }), true);
  assert.equal(isRedCityGridRow(new Uint8ClampedArray(width * height * 4).fill(255), width, height, { y0: 0, y1: 9 }), false);
});

test('a clearly read state is trusted: no city in another state is taken for it (12/14 West Hazleton, PA -> West Pawlet, VT)', async () => {
  const zip = (await import('zipcodes')).default;
  const { loads, skippedRows } = parseCityGridScreenshotText([
    '12/21/2026 0700 12/21/2026 1100 2555660 AVAIL YORK PA WEST HAZLET... PA 106.0',
    '12/18/2026 0800 12/21/2026 1201 2556121 AVAIL YORK PA SMYRNA DE 110.0'
  ], zip, 'AMERI 18347- ATZ');
  assert.deepEqual(loads.map(load => load.route), ['YORK, PA → SMYRNA, DE']);
  assert.equal(skippedRows.length, 1);
  assert.match(skippedRows[0], /2555660/);
});
