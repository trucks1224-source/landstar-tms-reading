import test from 'node:test';
import assert from 'node:assert/strict';
import { isCityGridScreenshot } from './cityGrid.js';

test('AMERI list is recognized even when OCR misreads the header (Jorge 2026-12-04)', () => {
  assert.equal(isCityGridScreenshot(['Origin city Origin state Dest city Dest st Early PU dt']), true);
  assert.equal(isCityGridScreenshot(['ongin city ongin state |oest ty vest si..|eany ru at early adel at']), true);
  // No readable header: rows shaped like the list are enough (three or more).
  const rows = ['COLONY [WY OTTAWA __ KS [12/04/2026 0600 [12/06/2026 0500', 'COLONY WY SAINT JAMES MO 12/04/2026 0600 12/06/2026 0630',
    'COLONY WY BENTONVILLE AR 12/04/2026 0600 12/06/2026 0900'];
  assert.equal(isCityGridScreenshot(['Nain cy. state', ...rows]), true);
  assert.equal(isCityGridScreenshot(['Load # 2292682 Pickup 12/04/2026', 'Total 3 loads']), false);
});

test('AMERI flatbed lanes from the sheet: Tacoma is flatbed at $2,800; Lovell $1,200 van, $1,400 flatbed (2026-12-04)', async () => {
  const { getFixedLaneRate, fixedLaneEquipment } = await import('./laneRates.js');
  const { parseCityGridScreenshotText } = await import('./cityGrid.js');
  const lane = (destCity, destSt, eCode) => ({ origCity: 'COLONY', origSt: 'WY', destCity, destSt, eCode });
  for (const customer of ['AMERI 18347- ATZ', 'americo 18347', 'AMERI 18347']) {
    assert.equal(fixedLaneEquipment(customer, lane('TACOMA', 'WA')), 'F', customer);
    assert.equal(getFixedLaneRate(customer, lane('TACOMA', 'WA', 'F')), '2800', customer);
    assert.equal(fixedLaneEquipment(customer, lane('LOVELL', 'WY')), '', 'Lovell has both: no forced equipment');
    assert.equal(getFixedLaneRate(customer, lane('LOVELL', 'WY', 'VR')), '1500'); // was 1200 (Daniel 2026-12-08)
    assert.equal(getFixedLaneRate(customer, lane('LOVELL', 'WY', 'F')), '1400');
    assert.equal(getFixedLaneRate(customer, lane('OTTAWA', 'KS', 'VR')), '2400');
    assert.equal(fixedLaneEquipment(customer, lane('OTTAWA', 'KS')), '');
  }
  const zip = (await import('zipcodes')).default;
  const read = parseCityGridScreenshotText(['Origin city Origin state Dest city Dest st Early PU dt Early del dt',
    'COLONY WY TACOMA WA 12/17/2026 0600 12/19/2026 0800',
    'COLONY WY OTTAWA KS 12/17/2026 0600 12/19/2026 0500'], zip, 'americo 18347');
  assert.deepEqual(read.loads.map(load => [load.destCity, load.eCode]), [['TACOMA', 'F'], ['OTTAWA', 'VR']]);
});

test('a sheet city in one state wins over a misread state: Mount Pleasant is Iowa (1209MOU1, 2026-12-04)', async () => {
  const { parseCityGridScreenshotText } = await import('./cityGrid.js');
  const zip = (await import('zipcodes')).default;
  const head = 'Origin city Origin state Dest city Dest st Early PU dt Early del dt';
  for (const customer of ['AMERI 18347- ATZ', 'americo 18347']) {
    for (const state of ['IA', '|A', 'A', 'IN']) {
      const read = parseCityGridScreenshotText([head, `COLONY WY MOUNT PLEASANT ${state} 12/09/2026 0600 12/11/2026 0500`], zip, customer);
      assert.equal(`${read.loads[0]?.destCity}, ${read.loads[0]?.destSt}`, 'MOUNT PLEASANT, IA', `${customer} "${state}"`);
    }
  }
  // A clearly printed other state of a city not on the sheet stays as read.
  const texas = parseCityGridScreenshotText([head, 'COLONY WY PALESTINE TX 12/09/2026 0600 12/11/2026 0500'], zip, 'americo 18347');
  assert.equal(texas.loads[0].destSt, 'TX');
});

test('a sentence above the AMERI table is not a row (12/09 "Here 1s my list of loads.")', async () => {
  const { parseCityGridScreenshotText } = await import('./cityGrid.js');
  const zip = (await import('zipcodes')).default;
  const result = parseCityGridScreenshotText([
    'Here 1s my list of loads.',
    'ALVIN TX LOVELL WY 12/09/2026 0730 12/09/2026 1630 12/11/2026 0900 12/11/2026 1100',
    'RANCHESTER WY LOVELL WY 12/10/2026 0700 12/10/2026 1600 12/11/2026 0700 12/11/2026 1400'
  ], zip, 'AMERI 18347- ATZ');
  assert.deepEqual(result.skippedRows, []);
  assert.deepEqual(result.loads.map(load => `${load.origCity}-${load.destCity}`), ['ALVIN-LOVELL', 'RANCHESTER-LOVELL']);
});

test("Teresa's 4-date table: pickup window, then delivery window (12/09 Ranchester got the late pickup as delivery)", async () => {
  const { parseCityGridScreenshotText } = await import('./cityGrid.js');
  const zip = (await import('zipcodes')).default;
  const { loads } = parseCityGridScreenshotText([
    'Origin city | Origin state | Dest city | Dest st... | Early P/U dt | Late P/U dt | Early del dt | Late del dt',
    'ALVIN | TX | LOVELL | WY | 12/09/2026 0730 | 12/09/2026 1630 | 12/11/2026 0900 | 12/11/2026 1100',
    'RANCHESTER | WY | LOVELL | WY | 12/10/2026 0700 | 12/10/2026 1600 | 12/11/2026 0700 | 12/11/2026 1400'
  ], zip, 'AMERI 18347- ATZ');
  const ran = loads.find(load => load.origCity === 'RANCHESTER');
  assert.equal(ran.pickupTime, '12/10/2026 0700 - 12/10/2026 1600');
  assert.equal(ran.deliveryTime, '12/11/2026 0700 - 12/11/2026 1400');
  assert.equal(loads.find(load => load.origCity === 'ALVIN').deliveryTime, '12/11/2026 0900 - 12/11/2026 1100');
});
