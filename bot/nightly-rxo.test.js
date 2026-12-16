const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { nightlyClearDue, markNightlyClear, holdNightRxoExports, inNightHold, isRxoExport } = require('./nightly-rxo');

const at = (h, m = 0, day = 16) => new Date(2026, 11, day, h, m).getTime();

test('the RXO clear is due once a day after 6 PM (Daniel 12/16)', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nrxo-')), 'state.json');
  assert.equal(nightlyClearDue(at(17, 59), file), false);
  assert.equal(nightlyClearDue(at(18, 0), file), true);
  markNightlyClear(at(18, 1), file);
  assert.equal(nightlyClearDue(at(22, 0), file), false, 'once a day');
  assert.equal(nightlyClearDue(at(2, 0, 17), file), false, 'not after midnight');
  assert.equal(nightlyClearDue(at(18, 5, 17), file), true, 'the next evening');
});

test('from 6 PM to 6 AM RXO exports are set aside, other customers post', () => {
  assert.equal(inNightHold(at(18)), true);
  assert.equal(inNightHold(at(5, 59)), true);
  assert.equal(inNightHold(at(6)), false);
  assert.equal(isRxoExport('Landstar_Bulk_R_X_O_2429200___PANELS (3).xlsx'), true);
  assert.equal(isRxoExport('Landstar_Bulk_Para_123.xlsx'), false);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nrxo-'));
  const folder = path.join(root, 'in'); const held = path.join(root, 'held');
  fs.mkdirSync(folder);
  for (const name of ['Landstar_Bulk_R_X_O_2429200___HAZ.xlsx', 'Landstar_Bulk_Para_1.xlsx']) fs.writeFileSync(path.join(folder, name), 'x');
  assert.deepEqual(holdNightRxoExports(folder, { now: at(12), held }), [], 'daytime: nothing moved');
  assert.deepEqual(holdNightRxoExports(folder, { now: at(19), held }), ['Landstar_Bulk_R_X_O_2429200___HAZ.xlsx']);
  assert.deepEqual(fs.readdirSync(folder), ['Landstar_Bulk_Para_1.xlsx']);
  assert.deepEqual(fs.readdirSync(held), ['Landstar_Bulk_R_X_O_2429200___HAZ.xlsx']);
});
