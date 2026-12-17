const assert = require('node:assert/strict');
const test = require('node:test');
const { rateChangeReports } = require('./rate-check');

// Daniel 2026-12-16: #32335314 Cartersville -> Statesville went up on Landstar at $2,325 (the export check beat NYG's
// $2,300) while the TMS still showed $1,144 and said nothing.
test('a rate the export check changed is reported to the TMS with the posting key the TMS knows', () => {
  const loads = [
    { rowNumber: 7, originCity: 'Cartersville', originState: 'GA', originZip: '30120', destCity: 'Statesville', destState: 'NC', destZip: '28625', pickupThru: '12/16/26 16:00', weight: 1, rate: 1144, hazmat: true },
    { rowNumber: 8, originCity: 'A', originState: 'TX', originZip: '75001', destCity: 'B', destState: 'TX', destZip: '75002', pickupThru: '12/16/26 16:00', weight: 40000, rate: 900 }
  ];
  const reports = rateChangeReports(loads, [
    { rowNumber: 7, newRate: 2325, top: { Agency: 'NYG ', TotalRevenue: 2300 } },
    { rowNumber: 8, newRate: 900 }
  ]);
  assert.deepEqual(reports, [{
    landstarLoadId: '', posting: { originZip: '30120', destZip: '28625', pickupThru: '12/16/26 16:00', weight: 1 },
    lane: 'Cartersville, GA -> Statesville, NC', from: 1144, to: 2325, competitor: 'NYG', competitorRate: 2300, hazmat: true
  }], 'an unchanged rate is not reported');
});

// Daniel 2026-12-16: "If another agent jacks you up more than $1500 ... do not post the load. Let me know".
test('the export hold is $1,500 over the exported rate', () => {
  const { MAX_EXPORT_RAISE } = require('./rate-check');
  assert.equal(MAX_EXPORT_RAISE, 1500);
  const src = require('fs').readFileSync(require('path').join(__dirname, 'rate-check.js'), 'utf8');
  assert.match(src, /if \(isRxoExportFile\(fileName\) && newRate - Number\(load\.rate\) > MAX_EXPORT_RAISE\) \{\s+skips\.push\(load\.rowNumber\);\s+holds\.push/);
});

test('the $1,500 hold is for RXO loads only (Daniel 12/16)', () => {
  const { isRxoExportFile } = require('./rate-check');
  assert.equal(isRxoExportFile('Landstar_Bulk_R_X_O_2429200___Haz.xlsx'), true);
  assert.equal(isRxoExportFile('C:\\Users\\x\\Downloads\\Landstar_Bulk_R_X_O_2429200___VAN_6of6.xlsx'), true);
  assert.equal(isRxoExportFile('Landstar_Bulk_Para_1522166.xlsx'), false);
  assert.equal(isRxoExportFile('Landstar_Bulk_COOLM_1.xlsx'), false);
});
