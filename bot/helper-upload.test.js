const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'helper-upload-'));
process.env.PRECHECKED_FILE = path.join(root, 'prechecked.json');
const { pickFileForHelper, waitingExports, HELPER_UPLOAD_MIN_READY, MAIN_BATCH_FILES } = require('./helper-upload');
const { markPrechecked, claim, release } = require('./prechecked');

const names = count => Array.from({ length: count }, (_, i) => `Landstar_Bulk_R_X_O_2429200___REEFER_${i + 1}of${count}.xlsx`);

// Daniel 2026-12-08: "make my imports and exports faster" - the helper posts from the back.
test('the helper takes the last rate-checked file, never the posting bot\'s next round', () => {
  const list = names(26);
  const checked = new Set(list);
  assert.equal(pickFileForHelper(list, { prechecked: f => checked.has(f), locked: () => false }), list[25]);
  // The last one is being posted (locked) or not rate-checked yet: the one before it.
  assert.equal(pickFileForHelper(list, { prechecked: f => checked.has(f), locked: f => f === list[25] }), list[24]);
  checked.delete(list[24]);
  assert.equal(pickFileForHelper(list, { prechecked: f => checked.has(f), locked: f => f === list[25] }), list[23]);
  // Only the first files are rate-checked: those belong to the posting bot.
  const front = new Set(list.slice(0, MAIN_BATCH_FILES));
  assert.equal(pickFileForHelper(list, { prechecked: f => front.has(f), locked: () => false }), null);
});

test('short lists are left to the posting bot alone', () => {
  const list = names(HELPER_UPLOAD_MIN_READY - 1);
  assert.equal(pickFileForHelper(list, { prechecked: () => true, locked: () => false }), null);
  assert.equal(pickFileForHelper(names(HELPER_UPLOAD_MIN_READY), { prechecked: () => true, locked: () => false }), names(HELPER_UPLOAD_MIN_READY).at(-1));
});

test('a file identical to one already posted is skipped', () => {
  const list = names(10);
  assert.equal(pickFileForHelper(list, { prechecked: () => true, locked: () => false, uploaded: f => f === list[9] }), list[8]);
});

test('real files: only today\'s finished exports, and a claimed file is never picked twice', () => {
  const folder = fs.mkdtempSync(path.join(root, 'dl-'));
  const files = names(10).map(name => path.join(folder, name));
  const old = Date.now() - 60 * 1000;
  files.forEach((file, i) => { fs.writeFileSync(file, `rows ${i}`); fs.utimesSync(file, old / 1000, old / 1000); });
  fs.writeFileSync(path.join(folder, 'notes.txt'), 'not an export');
  const waiting = waitingExports(folder);
  assert.equal(waiting.length, 10);
  files.forEach(markPrechecked);
  const first = pickFileForHelper(waiting);
  assert.equal(path.basename(first), names(10)[9]);
  assert.equal(claim(first), true);
  // While the helper holds it, the next pick is a different file and the posting bot cannot claim it.
  const second = pickFileForHelper(waitingExports(folder));
  assert.notEqual(second, first);
  release(first);
  // A file from yesterday is never posted late.
  const yesterday = (Date.now() - 26 * 3600 * 1000) / 1000;
  fs.utimesSync(files[0], yesterday, yesterday);
  assert.equal(waitingExports(folder).includes(files[0]), false);
});
