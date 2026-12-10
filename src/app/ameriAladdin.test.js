import test from 'node:test';
import assert from 'node:assert/strict';
import { getFixedLaneRate } from './laneRates.js';

test('Aladdin, WY is Colony, WY on the AMERI rate sheet (Daniel 2026-12-09)', () => {
  assert.equal(getFixedLaneRate('AMERI 18347- ATZ', { origCity: 'ALADDIN', origSt: 'WY', destCity: 'OTTAWA', destSt: 'KS', eCode: 'V' }), '2400');
  assert.equal(getFixedLaneRate('AMERI 18347- ATZ', { origCity: 'Aladdin', origSt: 'WY', destCity: 'RED BLUFF', destSt: 'CA', eCode: 'V' }), '4500');
  assert.equal(getFixedLaneRate('AMERI 18347- ATZ', { origCity: 'COLONY', origSt: 'WY', destCity: 'SANGER', destSt: 'TX', eCode: 'V' }), '3500');
  assert.equal(getFixedLaneRate('AMERI 18347- ATZ', { origCity: 'YORK', origSt: 'PA', destCity: 'TOBYHANNA', destSt: 'PA', eCode: 'V' }), '', 'off the sheet stays $0');
});

test('AMERI sections (AMERI 18347- ATZ - FLAT ...) are AMERI: sheet rates, AMERI rules; bots treat their files as AMERI', async () => {
  const { isAmeriCustomer } = await import('./laneRates.js');
  for (const name of ['AMERI 18347- ATZ', 'AMERI 18347- ATZ - FLAT', 'AMERI 18347- ATZ - REEFER', 'AMERI 18347- ATZ - HAZ']) assert.equal(isAmeriCustomer(name), true, name);
  assert.equal(isAmeriCustomer('AMERI 18347- ATZ - OTHER'), false);
  assert.equal(getFixedLaneRate('AMERI 18347- ATZ - FLAT', { origCity: 'COLONY', origSt: 'WY', destCity: 'TACOMA', destSt: 'WA', eCode: 'F' }), '2800');
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const slug = 'AMERI 18347- ATZ - FLAT'.replace(/[^a-zA-Z0-9]/g, '_');
  const file = `Landstar_Bulk_${slug}.xlsx`;
  const src = require('node:fs').readFileSync(new URL('../../bot/rate-check.js', import.meta.url), 'utf8');
  const pattern = new RegExp(src.match(/const CONTRACT_RATE_FILE = \/(.+)\/i;/)[1], 'i');
  assert.equal(pattern.test(file), true, file);
});
