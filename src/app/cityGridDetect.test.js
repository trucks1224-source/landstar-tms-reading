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
