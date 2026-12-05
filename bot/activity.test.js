const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildActivity, describeFile } = require('./activity');

test('file names read like the customer list', () => {
  assert.equal(describeFile('Landstar_Bulk_R_X_O_2429200___VAN_1of2__1.xlsx'), 'R X O 2429200 - VAN (1 of 2)');
  assert.equal(describeFile('Landstar_Bulk_Para_1522166___HAZ.xlsx'), 'Para 1522166 - HAZ');
});

test('each export shows its step and its log lines; repeated problems are one line with a count', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'activity-'));
  const downloads = path.join(root, 'Downloads');
  const logDir = path.join(root, 'logs');
  for (const dir of [downloads, path.join(downloads, 'landstar-uploaded'), path.join(downloads, 'landstar-upload-errors'), logDir]) fs.mkdirSync(dir, { recursive: true });
  const write = (dir, name) => fs.writeFileSync(path.join(dir, name), 'x');
  write(downloads, 'Landstar_Bulk_Para_1522166___HAZ.xlsx');
  write(downloads, 'Landstar_Bulk_AMERI_18347__ATZ.xlsx');
  write(path.join(downloads, 'landstar-uploaded'), 'Landstar_Bulk_R_X_O_2429200___VAN_1of2__1.xlsx');
  write(path.join(downloads, 'landstar-upload-errors'), 'Landstar_Bulk_R_X_O_2429200___Flat.xlsx');
  write(downloads, 'notes.txt');
  const now = Date.now();
  const day = new Date(now);
  const pad = value => String(value).padStart(2, '0');
  const stamp = `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
  fs.writeFileSync(path.join(logDir, `upload-${stamp}.log`), [
    '[12:01:02]   Uploading: Landstar_Bulk_R_X_O_2429200___VAN_1of2__1.xlsx',
    '[12:01:20]   Done: Landstar_Bulk_R_X_O_2429200___VAN_1of2__1.xlsx',
    '[12:04:00] Removal bot signed in. Processing the removal queue and Bulk Postings error drafts.',
    '[12:05:00] ERROR Upload bot failed: Timeout',
    '[12:06:00] ERROR Upload bot failed: Timeout'
  ].join('\n'));
  fs.writeFileSync(path.join(logDir, `rates-${stamp}.log`), [
    '[12:00:30] ',
    'Rate check: Landstar_Bulk_R_X_O_2429200___VAN_1of2.xlsx',
    '[12:00:40] ERROR Rate worker blocked: fetch failed'
  ].join('\n'));
  const report = buildActivity({ now, downloads, logDir, isPrechecked: file => file.endsWith('AMERI_18347__ATZ.xlsx') });

  const byFile = Object.fromEntries(report.exports.map(item => [item.file, item]));
  assert.equal(Object.keys(byFile).length, 4, 'only export files');
  assert.equal(byFile['Landstar_Bulk_Para_1522166___HAZ.xlsx'].stage, 'waiting');
  assert.equal(byFile['Landstar_Bulk_AMERI_18347__ATZ.xlsx'].stage, 'checked');
  assert.equal(byFile['Landstar_Bulk_R_X_O_2429200___Flat.xlsx'].stage, 'error');
  const van = byFile['Landstar_Bulk_R_X_O_2429200___VAN_1of2__1.xlsx'];
  assert.equal(van.stage, 'uploaded');
  assert.equal(van.customer, 'R X O 2429200 - VAN (1 of 2)');
  assert.deepEqual(van.steps.map(step => `${step.time} ${step.bot}: ${step.text}`), [
    '12:00:30 rates: Rate check: R_X_O_2429200___VAN_1of2.xlsx',
    '12:01:02 upload: Uploading: R_X_O_2429200___VAN_1of2__1.xlsx',
    '12:01:20 upload: Done: R_X_O_2429200___VAN_1of2__1.xlsx'
  ]);

  assert.deepEqual(report.problems.map(item => [item.bot, item.time, item.count, item.text]), [
    ['upload', '12:06:00', 2, 'ERROR Upload bot failed: Timeout'],
    ['rates', '12:00:40', 1, 'ERROR Rate worker blocked: fetch failed']
  ]);
});
