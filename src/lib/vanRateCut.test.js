import test from 'node:test';
import assert from 'node:assert/strict';
import { vanCut, applyVanRateCut } from './vanRateCut.js';

const dat = rate => ({ rateInput: String(rate), rateSource: 'dat-api' });

// Daniel 2026-12-16: under 1000 -100, 1000-2000 -200, 2000-3000 -250, 3000 and up -350.
test('the van cut by rate', () => {
  assert.equal(vanCut(999), 100);
  assert.equal(vanCut(1000), 200);
  assert.equal(vanCut(1999), 200);
  assert.equal(vanCut(2000), 250);
  assert.equal(vanCut(2999), 250);
  assert.equal(vanCut(3000), 350);
  assert.equal(vanCut(0), 0);
});

test('only RXO VAN and Para van loads, only a DAT-looked-up rate', () => {
  assert.deepEqual(applyVanRateCut(dat(1200), 'R X O 2429200 - VAN', { eCode: 'V' }),
    { rateInput: '1000', rateSource: 'dat-api', datRateBeforeCut: 1200, datRateCut: 200 });
  assert.equal(applyVanRateCut(dat(3500), 'Para 1522166 - VAN', { eCode: 'V' }).rateInput, '3150');
  assert.equal(applyVanRateCut(dat(800), 'Para 1522166 - ATZ', { eCode: 'V' }).rateInput, '700', 'a van on the non-hazmat Para list');
  // Not cut:
  assert.equal(applyVanRateCut(dat(1200), 'R X O 2429200 - REEFER', { eCode: 'R' }).rateInput, '1200');
  assert.equal(applyVanRateCut(dat(1200), 'R X O 2429200 - Haz', { eCode: 'VZ' }).rateInput, '1200');
  assert.equal(applyVanRateCut(dat(1200), 'R X O 2429200 - SNB', { eCode: 'V' }).rateInput, '1000', 'SNB vans from the big list (12/16)');
  assert.equal(applyVanRateCut(dat(2500), 'R X O 2429200 - AHP', { eCode: 'V' }).rateInput, '2250', 'AHP vans');
  assert.equal(applyVanRateCut(dat(1200), 'R X O 2429200 - Panels', { eCode: 'V' }).rateInput, '1200', 'other RXO lists');
  assert.equal(applyVanRateCut(dat(1200), 'Para 1522166 - ATZ H', { eCode: 'VZ' }).rateInput, '1200', 'Para hazmat');
  assert.equal(applyVanRateCut(dat(1200), 'Para 1522166 - HAZ', { eCode: 'V', hazmat: 'true' }).rateInput, '1200');
  assert.equal(applyVanRateCut(dat(1200), 'Para 1522166 - FLAT', { eCode: 'F' }).rateInput, '1200');
  assert.equal(applyVanRateCut(dat(1200), 'Para 1522166 - ATZ', { eCode: 'F' }).rateInput, '1200', 'a flatbed on the ATZ list');
  assert.equal(applyVanRateCut(dat(1200), 'COOLM 2698845 - VAN', { eCode: 'V' }).rateInput, '1200');
  assert.deepEqual(applyVanRateCut({ rateInput: '2000', rateSource: 'user-entered' }, 'R X O 2429200 - VAN', { eCode: 'V' }), { rateInput: '2000', rateSource: 'user-entered' });
  // Never cut twice.
  const once = applyVanRateCut(dat(1200), 'R X O 2429200 - VAN', { eCode: 'V' });
  assert.equal(applyVanRateCut(once, 'R X O 2429200 - VAN', { eCode: 'V' }).rateInput, '1000');
});
