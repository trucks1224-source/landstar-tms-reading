import test from 'node:test';
import assert from 'node:assert/strict';
import { coolmFlatCut, applyCoolmFlatCut } from './coolmRateCut.js';

test('Coolmore flatbed DAT rates come down by tier (12/15)', () => {
  assert.equal(coolmFlatCut(1148), 200);
  assert.equal(coolmFlatCut(1499), 200);
  assert.equal(coolmFlatCut(1500), 300);
  assert.equal(coolmFlatCut(1918), 300);
  assert.equal(coolmFlatCut(2200), 300);
  assert.equal(coolmFlatCut(2201), 350);
  assert.equal(coolmFlatCut(2748), 350);
  assert.equal(coolmFlatCut(3000), 350);
  assert.equal(coolmFlatCut(3191), 400);
  assert.equal(coolmFlatCut(0), 0);

  const dat = rate => ({ rateInput: String(rate), rateSource: 'dat-api', datRate: { reports: 35 } });
  assert.deepEqual(applyCoolmFlatCut(dat(1918), 'COOLM 2698845 - FLAT', { eCode: 'F' }),
    { rateInput: '1618', rateSource: 'dat-api', datRate: { reports: 35 }, datRateBeforeCut: 1918, datRateCut: 300 });
  assert.equal(applyCoolmFlatCut(dat(3191), 'COOLM 2698845 - FLAT', { eCode: 'FD' }).rateInput, '2791');
  // A flatbed in another Coolmore section (no FLAT in its name) is cut too; a van is not.
  assert.equal(applyCoolmFlatCut(dat(1200), 'COOLM 2698845', { eCode: 'F' }).rateInput, '1000');
  assert.equal(applyCoolmFlatCut(dat(1918), 'COOLM 2698845 - VAN', { eCode: 'V' }).rateInput, '1918');
  // Other customers, saved lane rates and typed rates are never touched.
  assert.equal(applyCoolmFlatCut(dat(1918), 'R X O 2429200 - Flat', { eCode: 'F' }).rateInput, '1918');
  assert.deepEqual(applyCoolmFlatCut({ rateInput: '2000', rateSource: 'user-entered' }, 'COOLM 2698845 - FLAT', { eCode: 'F' }), { rateInput: '2000', rateSource: 'user-entered' });
  assert.deepEqual(applyCoolmFlatCut({ rateInput: '', rateSource: undefined }, 'COOLM 2698845 - FLAT', { eCode: 'F' }), { rateInput: '', rateSource: undefined });
});
