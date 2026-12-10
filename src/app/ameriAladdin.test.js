import test from 'node:test';
import assert from 'node:assert/strict';
import { getFixedLaneRate } from './laneRates.js';

test('Aladdin, WY is Colony, WY on the AMERI rate sheet (Daniel 2026-12-09)', () => {
  assert.equal(getFixedLaneRate('AMERI 18347- ATZ', { origCity: 'ALADDIN', origSt: 'WY', destCity: 'OTTAWA', destSt: 'KS', eCode: 'V' }), '2400');
  assert.equal(getFixedLaneRate('AMERI 18347- ATZ', { origCity: 'Aladdin', origSt: 'WY', destCity: 'RED BLUFF', destSt: 'CA', eCode: 'V' }), '4500');
  assert.equal(getFixedLaneRate('AMERI 18347- ATZ', { origCity: 'COLONY', origSt: 'WY', destCity: 'SANGER', destSt: 'TX', eCode: 'V' }), '3500');
  assert.equal(getFixedLaneRate('AMERI 18347- ATZ', { origCity: 'YORK', origSt: 'PA', destCity: 'TOBYHANNA', destSt: 'PA', eCode: 'V' }), '', 'off the sheet stays $0');
});
