import assert from 'node:assert/strict';
import test from 'node:test';
import { getSavedLaneRate, createLaneRateKey } from './laneRates.js';

const order = { origCity: 'Allentown', origSt: 'PA', destCity: 'Atlanta', destSt: 'GA', eCode: 'V' };

test('saved lane rates: current keys, older ZIP keys (newest wins), and unknown lanes', () => {
  const current = createLaneRateKey('R X O 2429200 - VAN', order);
  assert.equal(getSavedLaneRate({ [current]: '2500' }, 'R X O 2429200 - VAN', order), '2500');

  const legacy = zip => JSON.stringify(['R X O 2429200 - VAN', 'ALLENTOWN', 'PA', zip, 'ATLANTA', 'GA', '30301', 'V']);
  const rates = { [legacy('18101')]: '2100', [legacy('18103')]: '2300', [legacy('18104')]: '' };
  assert.equal(getSavedLaneRate(rates, 'R X O 2429200 - VAN', order), '2300', 'the newest saved rate wins; empty ones are skipped');
  assert.equal(getSavedLaneRate(rates, 'R X O 2429200 - VAN', { ...order, destCity: 'Macon' }), '');

  // A new saved-rates list (after a rate is saved) is read fresh, not from the old index.
  const updated = { ...rates, [legacy('18105')]: '2400' };
  assert.equal(getSavedLaneRate(updated, 'R X O 2429200 - VAN', order), '2400');
});

test('a big import reads saved rates quickly (8,315 saved rates, 1,294 loads)', () => {
  const rates = {};
  for (let index = 0; index < 8315; index += 1) {
    rates[JSON.stringify(['RXO', `CITY${index}`, 'PA', `1${index}`, `TOWN${index}`, 'GA', `3${index}`, 'V'])] = String(1000 + index);
  }
  const started = Date.now();
  for (let index = 0; index < 1294; index += 1) {
    getSavedLaneRate(rates, 'R X O 2429200 - VAN', { origCity: `NEW${index}`, origSt: 'TX', destCity: `X${index}`, destSt: 'OH', eCode: 'V' });
  }
  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms (was about 12 seconds)`);
});
