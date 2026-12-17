import assert from 'node:assert/strict';
import test from 'node:test';
import { ameriHasOrder, planAmeriTenders, ameriAccountFor, readHandled, TENDER_MAX_AGE_MS } from './ameriTenders.js';

const now = Date.UTC(2026, 11, 17, 16);
const map = {
  'AMERI 18347- ATZ': [
    { id: '2556036', status: 'OFFER' },
    { id: '2556245-ALTC', status: 'OPEN' },
    { id: '1221BEA1', planningComment: 'AMERI order 2555594' },
    { id: 'MANUAL-1', notes: 'Reference IDs: 2556212, 2556211' }
  ],
  'Para 1522166 - VAN': [{ id: '2555415' }]
};

test('an order already in an AMERI account is found by number, suffix, or comment', () => {
  assert.equal(ameriHasOrder(map, '2556036'), true);
  assert.equal(ameriHasOrder(map, '2556245'), true, 'the -ALTC copy');
  assert.equal(ameriHasOrder(map, '2555594'), true, 'named in the comment');
  assert.equal(ameriHasOrder(map, '2556212'), true, 'in the notes');
  assert.equal(ameriHasOrder(map, '2555415'), false, 'only another customer has that number');
  assert.equal(ameriHasOrder(map, '255603'), false, 'part of a number is not the order');
  assert.equal(ameriHasOrder(map, ''), false);
});

test('only new, recent, unhandled tenders are added', () => {
  const items = [
    { orderNumber: '2555415', acceptedAt: now - 25 * 3600 * 1000 },
    { orderNumber: '2556036', acceptedAt: now - 3600 * 1000 },
    { orderNumber: '2555001', acceptedAt: now - TENDER_MAX_AGE_MS - 1000 },
    { orderNumber: '2555002', acceptedAt: now },
    { orderNumber: 'abc', acceptedAt: now }
  ];
  assert.deepEqual(planAmeriTenders(items, map, { now }).map(item => item.orderNumber), ['2555415', '2555002']);
  assert.deepEqual(planAmeriTenders(items, map, { now, handled: { 2555415: now } }).map(item => item.orderNumber), ['2555002']);
  assert.deepEqual(planAmeriTenders(null, map, { now }), []);
});

test('the account follows the trailer and hazmat', () => {
  const brokers = ['Para 1522166 - VAN', 'AMERI 18347- ATZ', 'AMERI 18347- ATZ - REEFER', 'AMERI 18347- ATZ - FLAT', 'AMERI 18347- ATZ - HAZ'];
  assert.equal(ameriAccountFor({ eCode: 'V' }, brokers), 'AMERI 18347- ATZ');
  assert.equal(ameriAccountFor({ eCode: 'R' }, brokers), 'AMERI 18347- ATZ - REEFER');
  assert.equal(ameriAccountFor({ eCode: 'F' }, brokers), 'AMERI 18347- ATZ - FLAT');
  assert.equal(ameriAccountFor({ eCode: 'V', hazmat: 'true' }, brokers), 'AMERI 18347- ATZ - HAZ');
  assert.equal(ameriAccountFor({ eCode: 'R' }, ['AMERI 18347- ATZ']), 'AMERI 18347- ATZ', 'no reefer account: the main one');
  assert.equal(ameriAccountFor({ eCode: 'V' }, ['Para 1522166 - VAN']), '');
});

test('the handled list forgets entries after two weeks', () => {
  const text = JSON.stringify({ 1: now - 15 * 24 * 3600 * 1000, 2: now - 3600 * 1000 });
  assert.deepEqual(Object.keys(readHandled(text, now)), ['2']);
  assert.deepEqual(readHandled('not json', now), {});
});
