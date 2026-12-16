const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { clearExports } = require('./clear-exports');

// Daniel 2026-12-16: one click deletes the export spreadsheets the bot is done with; waiting ones and recent AMERI ones stay.
test('Clear export files deletes finished exports only', () => {
  const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'dl-'));
  const put = (folder, name) => { const dir = path.join(downloads, folder); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, name), 'x'); };
  put('landstar-uploaded', 'Landstar_Bulk_R_X_O_2429200___VAN.xlsx');
  put('landstar-uploaded', 'Landstar_Bulk_AMERI_18347__ATZ.xlsx');
  put('landstar-skipped-atz', 'Landstar_Bulk_Para.xlsx');
  put('landstar-old-exports', 'Landstar_Bulk_Old.xlsx');
  put('landstar-review', 'Landstar_Bulk_Review.xlsx');
  fs.writeFileSync(path.join(downloads, 'Landstar_Bulk_Waiting.xlsx'), 'x');
  const result = clearExports({ downloads, isAmeri: name => /AMERI/.test(name) });
  assert.deepEqual(result, { removed: 3, keptAmeri: 1 });
  assert.ok(fs.existsSync(path.join(downloads, 'Landstar_Bulk_Waiting.xlsx')), 'a waiting export stays');
  assert.ok(fs.existsSync(path.join(downloads, 'landstar-review', 'Landstar_Bulk_Review.xlsx')), 'files waiting for a look stay');
  assert.ok(fs.existsSync(path.join(downloads, 'landstar-uploaded', 'Landstar_Bulk_AMERI_18347__ATZ.xlsx')));
});
