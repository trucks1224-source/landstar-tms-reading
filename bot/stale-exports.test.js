const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { setAsideStaleExports, savedAt, OLD_FOLDER } = require('./stale-exports');

const HOUR = 60 * 60 * 1000;

function folderWith(files) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'stale-exports-'));
  for (const [name, ageHours] of Object.entries(files)) {
    const full = path.join(folder, name);
    fs.writeFileSync(full, 'x');
    const when = new Date(Date.now() - ageHours * HOUR);
    fs.utimesSync(full, when, when);
  }
  return folder;
}

test("exports saved before today are set aside, today's stay to be posted", () => {
  // "Now" is 9 AM, so 10 hours ago is last night and 1 hour ago is this morning.
  const now = new Date(); now.setHours(9, 0, 0, 0);
  const folder = folderWith({
    'Landstar_Bulk_R_X_O_SNB_1of44.xlsx': 30 + (Date.now() - now.getTime()) / HOUR,
    'Landstar_Bulk_R_X_O_SNB_2of44.xlsx': 10 + (Date.now() - now.getTime()) / HOUR,
    'Landstar_Bulk_R_X_O_SNB_1of2.xlsx': 1 + (Date.now() - now.getTime()) / HOUR,
    'notes.xlsx': 50
  });
  const moved = setAsideStaleExports(folder, { now: now.getTime() }).sort();
  assert.deepEqual(moved, ['Landstar_Bulk_R_X_O_SNB_1of44.xlsx', 'Landstar_Bulk_R_X_O_SNB_2of44.xlsx']);
  assert.ok(fs.existsSync(path.join(folder, 'Landstar_Bulk_R_X_O_SNB_1of2.xlsx')), 'a fresh export stays');
  assert.ok(fs.existsSync(path.join(folder, 'notes.xlsx')), 'other files are not touched');
  assert.ok(fs.existsSync(path.join(folder, OLD_FOLDER, 'Landstar_Bulk_R_X_O_SNB_1of44.xlsx')));
});

test('a file being rate-checked is left alone; a name already set aside gets a new name', () => {
  const folder = folderWith({ 'Landstar_Bulk_A_1of1.xlsx': 30, 'Landstar_Bulk_B_1of1.xlsx': 30 });
  fs.writeFileSync(path.join(folder, 'Landstar_Bulk_A_1of1.xlsx.helper-lock'), '');
  fs.mkdirSync(path.join(folder, OLD_FOLDER));
  fs.writeFileSync(path.join(folder, OLD_FOLDER, 'Landstar_Bulk_B_1of1.xlsx'), 'older');
  assert.deepEqual(setAsideStaleExports(folder), ['Landstar_Bulk_B_1of1.xlsx']);
  assert.ok(fs.existsSync(path.join(folder, 'Landstar_Bulk_A_1of1.xlsx')));
  assert.ok(fs.existsSync(path.join(folder, OLD_FOLDER, 'Landstar_Bulk_B_1of1 (old 2).xlsx')));
});

test('a rate check rewriting an old file does not make it look new', () => {
  assert.equal(savedAt({ mtimeMs: 5000, birthtimeMs: 1000 }), 1000);
  assert.equal(savedAt({ mtimeMs: 5000, birthtimeMs: 0 }), 5000);
});
