const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { nightlyClearDue, markNightlyClear, holdNightRxoExports, inNightHold, heldOvernight } = require('./nightly-rxo');

const at = (h, m = 0, day = 16) => new Date(2026, 11, day, h, m).getTime();

test('the nightly clear is due once a day from 7 PM (Daniel 12/16)', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nrxo-')), 'state.json');
  assert.equal(nightlyClearDue(at(18, 59), file), false);
  assert.equal(nightlyClearDue(at(19, 0), file), true);
  markNightlyClear(at(19, 1), file);
  assert.equal(nightlyClearDue(at(22, 0), file), false, 'once a day');
  assert.equal(nightlyClearDue(at(2, 0, 17), file), false, 'not after midnight');
  assert.equal(nightlyClearDue(at(19, 5, 17), file), true, 'the next evening');
});

test('from 7 PM to 6 AM exports are set aside, except AMERI and hand exports', () => {
  assert.equal(inNightHold(at(18, 59)), false);
  assert.equal(inNightHold(at(19)), true);
  assert.equal(inNightHold(at(5, 59)), true);
  assert.equal(inNightHold(at(6)), false);
  const manual = name => name.includes('HAND');
  assert.equal(heldOvernight('Landstar_Bulk_R_X_O_2429200___PANELS (3).xlsx', manual), true);
  assert.equal(heldOvernight('Landstar_Bulk_Para_1522166___VAN.xlsx', manual), false, 'Para stays up overnight too (12/16)');
  assert.equal(heldOvernight('Landstar_Bulk_AMERI_18347__ATZ.xlsx', manual), false, 'AMERI stays up overnight');
  assert.equal(heldOvernight('Landstar_Bulk_Para_HAND.xlsx', manual), false, 'exported by hand at night');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nrxo-'));
  const folder = path.join(root, 'in'); const held = path.join(root, 'held');
  fs.mkdirSync(folder);
  for (const name of ['Landstar_Bulk_R_X_O_2429200___HAZ.xlsx', 'Landstar_Bulk_AMERI_18347__ATZ.xlsx']) fs.writeFileSync(path.join(folder, name), 'x');
  assert.deepEqual(holdNightRxoExports(folder, { now: at(12), held, isManual: () => false }), [], 'daytime: nothing moved');
  assert.deepEqual(holdNightRxoExports(folder, { now: at(20), held, isManual: () => false }), ['Landstar_Bulk_R_X_O_2429200___HAZ.xlsx']);
  assert.deepEqual(fs.readdirSync(folder), ['Landstar_Bulk_AMERI_18347__ATZ.xlsx']);
});
