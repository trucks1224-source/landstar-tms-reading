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
    assert.equal(getFixedLaneRate(customer, lane('LOVELL', 'WY', 'VR')), '1200');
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
