import test from 'node:test';
import assert from 'node:assert/strict';
import { offerChatKind, offerRate, buildOfferMessage } from './offers.js';

test('offers go to the customer\'s chat', () => {
  assert.equal(offerChatKind('R X O 2429200 - REEFER'), 'rxo');
  assert.equal(offerChatKind('R X O 2429200 - VAN'), 'rxo');
  assert.equal(offerChatKind('R X O 2429200 - SNB'), '', "Ivan's account: not from Daniel's chat");
  assert.equal(offerChatKind('Para 1522166 - HAZ'), 'para');
  assert.equal(offerChatKind('CH 593772- ATZ H'), '', 'no chat for CH');
});

test("the customer sees the driver's rate plus the margin", () => {
  assert.equal(offerRate('3,000'), 3200);
  assert.equal(offerRate(3000, 350), 3350);
  assert.equal(offerRate('', 200), 0);
});

test('the message has the load, lane, rate and pickup time; never the driver rate', () => {
  const load = { id: '24808328-ALTA', origCity: 'LAREDO', origSt: 'TX', destCity: 'MONMOUTH JUNCTION', destSt: 'NJ' };
  const text = buildOfferMessage(load, { rate: 3200, eta: '11/30 8 AM' });
  assert.equal(text, 'Offer on load #24808328 LAREDO, TX → MONMOUTH JUNCTION, NJ: $3,200. Can pick up 11/30 8 AM.');
  assert.doesNotMatch(text, /3,000/);
  assert.equal(buildOfferMessage({ id: '1' }, { rate: 900 }), 'Offer on load #1: $900.');
});
