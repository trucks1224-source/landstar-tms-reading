import test from 'node:test';
import assert from 'node:assert/strict';
import { offerChatKind, offerRate, buildOfferMessage, postedRate, driverFromCall, offerDetails } from './offers.js';

test('offers go to the customer\'s chat', () => {
  assert.equal(offerChatKind('R X O 2429200 - REEFER'), 'rxo');
  assert.equal(offerChatKind('R X O 2429200 - VAN'), 'rxo');
  assert.equal(offerChatKind('R X O 2429200 - SNB'), 'rxo', "Ivan's offers go to LANDJA18 through Daniel's computer");
  assert.equal(offerChatKind('Para 1522166 - HAZ'), 'para');
  assert.equal(offerChatKind('CH 593772- ATZ H'), 'ch', "CH offers go to Josh's Hangout");
  assert.equal(offerChatKind('CH 593772 - SNB'), 'ch', "Ivan's CH offers too");
  assert.equal(offerChatKind('Square 2570577- ATZ'), '', 'no chat for other customers');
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

test('the driver\'s rate starts at the rate posted on Landstar', () => {
  assert.equal(postedRate({ rateSource: 'user-entered', rateInput: '$5,152' }), 5152);
  assert.equal(postedRate({ rateSource: 'dat-api', rateInput: '2800.40' }), 2800);
  assert.equal(postedRate({ rateSource: 'excel', rateInput: '3000' }), 0, 'not a posted rate');
  assert.equal(postedRate({}), 0);
});

test('an offer from a call fills only the empty driver boxes', () => {
  const call = { driver_name: 'Terry', callback_number: '+14846508300', truck: '427767' };
  const filled = driverFromCall({ id: 'L1', driver: '' }, call, { emptyLocation: 'Green Bay, WI' });
  assert.equal(filled.driver, 'Terry');
  assert.equal(filled.driverPhone, '484-650-8300');
  assert.equal(filled.truck, '427767');
  assert.equal(filled.emptyLocation, 'Green Bay, WI');
  const kept = driverFromCall({ driver: 'Rodney', driverPhone: '586-926-3292' }, call);
  assert.equal(kept.driver, 'Rodney');
  assert.equal(kept.driverPhone, '586-926-3292');
});

test('the offer carries the previous empty location and pickup ETA when the load has them', () => {
  const load = { id: '24785031', origCity: 'ONTARIO', origSt: 'CA', destCity: 'PHOENIX', destSt: 'AZ', pickupEta: '11/30/2026 18:30', emptyLocation: 'Fontana, CA' };
  assert.deepEqual(offerDetails(load), { eta: '11/30 18:30', empty: 'Fontana, CA' });
  assert.equal(buildOfferMessage(load, { rate: 1900, ...offerDetails(load) }),
    'Offer on load #24785031 ONTARIO, CA → PHOENIX, AZ: $1,900. Driver empty in Fontana, CA. Can pick up 11/30 18:30.');
  assert.deepEqual(offerDetails({ id: '1' }), { eta: '', empty: '' }, 'nothing added when the boxes are empty');
});

test('an offer the chat bot is still typing keeps waiting; a confirmed one is sent (12/09)', async () => {
  const { offerSendState } = await import('./offers.js');
  assert.equal(offerSendState({ state: 'check', detail: 'Sending...' }), 'queued');
  assert.equal(offerSendState({ state: 'sent', detail: '' }), 'sent');
  assert.equal(offerSendState({ state: 'check', detail: 'Sent, but it did not show in the chat; check the chat before sending again.' }), 'check');
});

test('Coolmore offers go to Kevin by email, written the way Daniel writes them (12/15)', async () => {
  const { offerEmailTarget, buildOfferEmail, offerChatKind } = await import('./offers.js');
  assert.deepEqual(offerEmailTarget('COOLM 2698845 - FLAT'), { to: 'kevin@coolmorelogistics.com', name: 'Kevin' });
  assert.deepEqual(offerEmailTarget('COOLM 2698845 - VAN'), { to: 'kevin@coolmorelogistics.com', name: 'Kevin' });
  assert.equal(offerEmailTarget('R X O 2429200 - VAN'), null);
  assert.equal(offerChatKind('COOLM 2698845 - FLAT'), '', 'no chat for Coolmore');
  const load = { id: 'DAT-GV9OYO', origCity: 'Houston', origSt: 'tx', destCity: 'BALLINGER', destSt: 'TX', pickupTime: '12/16/2026 0800 - 1600', deliveryTime: '12/17/2026 0800 - 1600' };
  const email = buildOfferEmail(load, { rate: 2118, name: 'Kevin', signature: 'Thank you\n\nDaniel Urdaneta' });
  assert.equal(email.subject, 'HOUSTON, TX → BALLINGER, TX | PU: 12/16/2026 0800 - 1600 | DEL: 12/17/2026 0800 - 1600');
  assert.equal(email.text, 'Hi Kevin,\n\nI have a driver asking for $2,118 on this load.\n\nThank you\n\nDaniel Urdaneta');
  const more = buildOfferEmail(load, { rate: 1900, eta: '12/16 9:00 AM', empty: 'Katy, TX', name: 'Kevin', signature: 'Thanks' });
  assert.equal(more.text, 'Hi Kevin,\n\nI have a driver asking for $1,900 on this load.\nThe driver is empty in Katy, TX.\nCan pick up 12/16 9:00 AM.\n\nThanks');
});
