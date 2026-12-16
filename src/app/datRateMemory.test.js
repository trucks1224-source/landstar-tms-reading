import assert from 'node:assert/strict';
import test from 'node:test';
import { datLaneKey, recallDatRate, rememberDatRate, DAT_MEMORY_KEY } from './datRateMemory.js';

const memoryStorage = () => {
  const map = new Map();
  return { getItem: key => (map.has(key) ? map.get(key) : null), setItem: (key, value) => map.set(key, String(value)), map };
};
const order = { origZip: '60440', destZip: '59801', origCity: 'Bolingbrook', origSt: 'IL', destCity: 'Missoula', destSt: 'MT', eCode: 'V' };
const DAY = 24 * 60 * 60 * 1000;

test('a lane DAT answered is remembered for 30 days, for every customer (Daniel 12/16)', () => {
  const storage = memoryStorage();
  rememberDatRate(order, 2450, { rateType: 'spot' }, { storage, now: 0 });
  assert.deepEqual(recallDatRate(order, { storage, now: 29 * DAY }), { rate: '2450', details: { rateType: 'spot' } });
  assert.equal(recallDatRate(order, { storage, now: 30 * DAY }), null, 'after 30 days DAT is asked again');
  assert.equal(recallDatRate({ ...order, eCode: 'R' }, { storage, now: DAY }), null, 'another equipment is another lane');
});

test('lanes older than 30 days are dropped when a new one is saved', () => {
  const storage = memoryStorage();
  rememberDatRate(order, 2450, null, { storage, now: 0 });
  rememberDatRate({ ...order, destZip: '45402' }, 1800, null, { storage, now: 31 * DAY });
  assert.deepEqual(Object.keys(JSON.parse(storage.map.get(DAT_MEMORY_KEY))), ['60440|45402|V']);
});

test('lanes without a ZIP use city and state; no rate or no lane saves nothing', () => {
  assert.equal(datLaneKey({ origCity: 'Colony', origSt: 'WY', destCity: 'Hopkinsville', destSt: 'KY', eCode: 'F' }), 'COLONY,WY|HOPKINSVILLE,KY|F');
  assert.equal(datLaneKey({ eCode: 'V' }), '');
  const storage = memoryStorage();
  rememberDatRate(order, 0, null, { storage, now: 0 });
  assert.equal(storage.map.size, 0);
});
