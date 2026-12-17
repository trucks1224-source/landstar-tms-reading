const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { recordManualExport, isManualExport } = require('./manual-exports');

test('hand exports are remembered by file name for 2 days', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'manual-')), 'manual-exports.json');
  assert.equal(isManualExport('Landstar_Bulk_CH_593772__ATZ_H__.xlsx', { file }), false);
  recordManualExport('Landstar_Bulk_CH_593772__ATZ_H__.xlsx', { file, now: 1000 });
  assert.equal(isManualExport('Landstar_Bulk_CH_593772__ATZ_H__.xlsx', { file }), true);
  assert.equal(isManualExport('Landstar_Bulk_CH_593772__ATZ_H__ (1).xlsx', { file }), false, 'another file is not');
  recordManualExport('other.xlsx', { file, now: 1000 + 3 * 86400000 });
  assert.equal(isManualExport('Landstar_Bulk_CH_593772__ATZ_H__.xlsx', { file }), false, 'old entries drop off');
});

test('a hand export counts only for its own file, not a later file of the same name (Daniel 12/16)', () => {
  const { recordManualExport, isManualExport } = require('./manual-exports');
  const file = require('node:path').join(require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'manual-')), 'manual.json');
  recordManualExport('Landstar_Bulk_R_X_O_2429200___Haz.xlsx', { file, now: 1000000 });
  assert.equal(isManualExport('Landstar_Bulk_R_X_O_2429200___Haz.xlsx', { file, mtimeMs: 1000000 - 5000 }), true, 'the file it was written for');
  assert.equal(isManualExport('Landstar_Bulk_R_X_O_2429200___Haz.xlsx', { file, mtimeMs: 1000000 + 3 * 3600000 }), false, 'an automatic file of the same name hours later');
  assert.equal(isManualExport('Landstar_Bulk_Other.xlsx', { file }), false);
});
