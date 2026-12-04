import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRxoCounterEmail, findCounterOffers, buildCounterForward, counterOnLoad, IVAN_COUNTER_EMAIL } from './rxoCounters.js';

// The Freight Optimizer email Daniel showed (2026-12-04), as Gmail gives its text.
const body = `RXO Freight Optimizer Notification
Offer on Order 24894478 has been Countered
Order Details
Order #
24894478
Sales Rep
Zach Abston
Offer Details
Carrier Code
LANDJA18
Carrier Name
LANDSTAR RANGER INC (FARINHAS LOGISTICS)
Customer Counter
$2,800.00
© 2026 RXO, Inc. All rights reserved.`;

test('reads the RXO counter email, forwarded or not, text or HTML', () => {
  const want = { orderId: '24894478', counter: 2800, salesRep: 'Zach Abston', carrierCode: 'LANDJA18' };
  assert.deepEqual(parseRxoCounterEmail('Offer on Order 24894478 has been Countered', body), want);
  assert.deepEqual(parseRxoCounterEmail('FW: Offer on Order 24894478 has been Countered', `From: donotreply@rxo.com\n\n${body}`), want);
  const html = '<table><tr><td>Order #</td></tr><tr><td><a>24894478</a></td></tr><tr><td>Sales Rep</td></tr><tr><td>Zach Abston</td></tr>'
    + '<tr><td>Carrier Code</td><td>LANDJA18</td></tr><tr><td>Customer Counter</td></tr><tr><td>$2,800.00</td></tr></table>';
  assert.deepEqual(parseRxoCounterEmail('Offer on Order 24894478 has been Countered', html), want);
  assert.equal(parseRxoCounterEmail('RXO - Rate Confirmation - Load 24894478', 'Rate con'), null);
});

test('the counter goes to whoever offered on that order', () => {
  const map = {
    'R X O 2429200 - Flat': [{ id: '24894478', offer: { rate: 3572, at: 1 } }, { id: '1', offer: { rate: 1 } }],
    'R X O 2429200 - SNB': [{ id: '24894478', offer: { rate: 3600, at: 2, text: 'SNB (Ivan Lopez): Offer on load #24894478 ...' } }],
    'R X O 2429200 - VAN': [{ id: '24894478' }]
  };
  const found = findCounterOffers(map, '24894478', { ownerId: 'daniel' });
  assert.deepEqual(found.map(item => [item.customer, item.teammate, item.email, item.who, item.offerRate]), [
    ['R X O 2429200 - SNB', true, IVAN_COUNTER_EMAIL, 'SNB (Ivan Lopez)', 3600],
    ['R X O 2429200 - Flat', false, '', 'Daniel', 3572]
  ]);
  // offer.by (saved since 12/04) decides; a teammate outside SNB gets their own email.
  const byMap = { Shared: [{ id: '5', offer: { rate: 10, by: { userId: 'u2', email: 'pat@example.com', name: 'Pat' } } }],
    Mine: [{ id: '5', offer: { rate: 11, by: { userId: 'daniel', email: 'd@example.com' } } }] };
  assert.deepEqual(findCounterOffers(byMap, '5', { ownerId: 'daniel' }).map(item => [item.teammate, item.email, item.who]),
    [[true, 'pat@example.com', 'Pat'], [false, '', 'Daniel']]);
  assert.deepEqual(findCounterOffers(map, '999', { ownerId: 'daniel' }), [], 'nobody offered: stays with Daniel');
});

test('forward email and the counter saved on the load', () => {
  const parsed = parseRxoCounterEmail('Offer on Order 24894478 has been Countered', body);
  const mail = buildCounterForward(parsed, { offerRate: 3600, customer: 'R X O 2429200 - SNB' }, body);
  assert.equal(mail.subject, 'RXO countered your offer: Order 24894478 – $2,800');
  assert.match(mail.text, /Your offer: \$3,600\nRXO counter: \$2,800\nSales rep: Zach Abston/);
  const load = { id: '24894478', offer: { rate: 3572 } };
  const record = { messageId: 'm1', counter: 2800, salesRep: 'Zach Abston', at: 5 };
  const updated = counterOnLoad(load, record);
  assert.deepEqual(updated.offer.counter, { amount: 2800, salesRep: 'Zach Abston', at: 5, messageId: 'm1' });
  assert.equal(counterOnLoad(updated, record), updated, 'applied once');
  assert.equal(counterOnLoad({ id: '1' }, record).offer, undefined, 'no offer, nothing to show');
});

test('counters land on the loads that carry the offer, once', async () => {
  const { applyCounters } = await import('./rxoCounters.js');
  const map = {
    'R X O 2429200 - Flat': [{ id: '24894478', offer: { rate: 3572 } }, { id: '2' }],
    'R X O 2429200 - VAN': [{ id: '24894478' }]
  };
  const records = [{ messageId: 'm1', orderId: '24894478', counter: 2800, salesRep: 'Zach Abston', at: 5,
    offers: [{ customer: 'R X O 2429200 - Flat', teammate: false, who: 'Daniel', offerRate: 3572 }] }];
  const first = applyCounters(map, records);
  assert.equal(first.applied.length, 1);
  assert.deepEqual([first.applied[0].customer, first.applied[0].teammate, first.applied[0].offerRate], ['R X O 2429200 - Flat', false, 3572]);
  assert.equal(first.orders['R X O 2429200 - Flat'][0].offer.counter.amount, 2800);
  assert.equal(first.orders['R X O 2429200 - VAN'], map['R X O 2429200 - VAN'], 'no offer there: untouched');
  const again = applyCounters(first.orders, records);
  assert.equal(again.applied.length, 0);
  assert.equal(again.orders, first.orders, 'nothing changes the second time');
});
