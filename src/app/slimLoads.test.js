import assert from 'node:assert/strict';
import test from 'node:test';
import { slimDatRate, slimLoad, slimOrders } from './slimLoads.js';
import { datRateHeading, datRateTitle } from './datRateText.js';

// A real DAT block from 2026-12-09 (Evansville -> Allentown).
const details = {
  origin: { name: 'Evansville Mkt', type: 'mkt' }, bestFit: false, mileage: 849,
  perMile: { low: 2.6, high: 3.42, rate: 3.28 }, perTrip: { low: 2207.4, high: 2903.58, rate: 2784.72 },
  reports: 159, rateType: 'contract', companies: 10, fetchedAt: '2026-12-09T21:59:40.455Z',
  destination: { name: 'Allentown Mkt', type: 'mkt' }, fuelPerMile: 0.67, fuelPerTrip: 568.83,
  calculatedAt: '2026-12-09T20:34:45.724590095Z', rateStrength: 93, timeframeDays: 30
};

test('the DAT block keeps everything the DAT card shows and drops the rest', () => {
  const slim = slimDatRate(details);
  // What src/app/DatRateCard.jsx reads.
  assert.deepEqual(slim.perTrip, details.perTrip);
  assert.deepEqual([slim.reports, slim.companies, slim.rateStrength, slim.bestFit], [159, 10, 93, false]);
  assert.deepEqual([slim.origin, slim.destination], [details.origin, details.destination]);
  assert.deepEqual([slim.fuelPerTrip, slim.fuelPerMile, slim.perMile.rate], [568.83, 0.67, 3.28]);
  assert.equal(datRateHeading(slim), datRateHeading(details));
  assert.equal(datRateTitle(slim), datRateTitle(details));
  assert.equal(slim.fetchedAt, details.fetchedAt, 'when the rate was read stays');
  // What it never shows.
  assert.deepEqual(['mileage', 'calculatedAt'].filter(key => key in slim), []);
  assert.deepEqual(Object.keys(slim.perMile), ['rate']);
  assert.ok(JSON.stringify(slim).length < JSON.stringify(details).length - 80);
  // Already lean, or not a block: handed back as it is (the very same object).
  assert.equal(slimDatRate(slim), slim);
  assert.equal(slimDatRate(null), null);
  assert.equal(slimDatRate(undefined), undefined);
  const noPerMile = { perTrip: { rate: 1 }, mileage: 5 };
  assert.deepEqual(slimDatRate(noPerMile), { perTrip: { rate: 1 } });
});

test('a load whose rate is no longer a DAT rate drops its DAT block; a DAT-rate load keeps the card', () => {
  const dat = { id: '1', rateInput: '2785', rateSource: 'dat-api', datRate: details, notes: 'x' };
  const slimDat = slimLoad(dat);
  assert.deepEqual(slimDat.datRate, slimDatRate(details));
  assert.deepEqual({ ...slimDat, datRate: 0 }, { ...dat, datRate: 0 }, 'nothing else on the load changes');
  assert.equal(slimLoad(slimDat), slimDat, 'second time: the very same object');
  for (const rateSource of ['user-entered', 'dat-screenshot', 'customer-bin', '', undefined]) {
    const typed = { id: '2', rateInput: '3200', rateSource, datRate: details, landstarPosting: { originZip: '47708' } };
    const slim = slimLoad(typed);
    assert.equal('datRate' in slim, false, `rate source ${rateSource}`);
    assert.deepEqual(slim, { id: '2', rateInput: '3200', rateSource, landstarPosting: { originZip: '47708' } });
  }
  const plain = { id: '3', rateSource: 'user-entered' };
  assert.equal(slimLoad(plain), plain);
  assert.equal(slimLoad(null), null);
});

test('every account is slimmed; untouched accounts, lists and loads keep their identity; no load is removed', () => {
  const lean = { id: 'A', rateSource: 'user-entered' };
  const fat = { id: 'B', rateSource: 'user-entered', datRate: details };
  const datLoad = { id: 'C', rateSource: 'dat-api', datRate: details };
  const map = { 'Para 1522166 - VAN': [lean], 'R X O 2429200 - REEFER': [lean, fat, datLoad], Empty: [] };
  const slim = slimOrders(map);
  assert.notEqual(slim, map);
  assert.equal(slim['Para 1522166 - VAN'], map['Para 1522166 - VAN'], 'an untouched account keeps its list');
  assert.equal(slim.Empty, map.Empty);
  assert.equal(slim['R X O 2429200 - REEFER'][0], lean, 'an untouched load keeps its object');
  assert.deepEqual(slim['R X O 2429200 - REEFER'].map(load => load.id), ['A', 'B', 'C'], 'the same loads, in the same order');
  assert.equal('datRate' in slim['R X O 2429200 - REEFER'][1], false);
  assert.equal(slim['R X O 2429200 - REEFER'][2].datRate.perTrip.rate, 2784.72);
  // Nothing left to do: the very same map comes back (no screen update, no save).
  assert.equal(slimOrders(slim), slim);
  assert.equal(slimOrders(null), null);
  assert.deepEqual(slimOrders({ odd: 'not a list' }), { odd: 'not a list' });
});

test('lane rates of accounts no longer in the list are split off; every listed account keeps its rates', async () => {
  const { splitDeadLaneRates } = await import('./slimLoads.js');
  const { accountKey } = await import('../lib/accountAliases.js');
  const keyOf = name => accountKey(name);
  const lane = (customer, equipment = 'R') => JSON.stringify([customer, 'MANSFIELD', 'TX', '', 'OCALA', 'FL', '', equipment]);
  const rates = {
    [lane('R X O 2429200 - REEFER')]: '4500',
    [lane('R X O 2429200 - ATZ R')]: '4400', // the old name of the REEFER account: same account
    [lane('R X O 2429200 - ATZ')]: '4300', // the account before the split: gone
    [lane('Para 1522166 - ATZ')]: '2000',
    [lane('COOLM 2698845')]: '1800',
    'not a lane key': '1'
  };
  const brokers = ['R X O 2429200 - REEFER', 'Para 1522166 - VAN'];
  const { live, dead } = splitDeadLaneRates(rates, brokers, keyOf);
  assert.deepEqual(Object.values(live).sort(), ['1', '4400', '4500']);
  assert.deepEqual(Object.values(dead).sort(), ['1800', '2000', '4300']);
  assert.equal(Object.keys(live).length + Object.keys(dead).length, Object.keys(rates).length, 'nothing is lost');
  // No customer list yet (the TMS still loading): nothing is moved.
  assert.deepEqual(splitDeadLaneRates(rates, [], keyOf), { live: rates, dead: {} });
});
