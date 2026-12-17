import test from 'node:test';
import assert from 'node:assert/strict';
import { payToRetry, payRetryKey } from './payRetry.js';

const refused = { ok: false, message: 'MC 819284: no carrier pay on the load. Type what you booked the carrier at in the TMS (Carrier pay $) and book it again, or assign it by hand. Nothing was clicked' };

test('a booked load the bot refused for no carrier pay is sent again once pay is typed (2555744, 12/17)', () => {
  assert.equal(payToRetry({ id: '2555744', status: 'BOOKED', carrierPay: '3400', landstarAssignment: refused }), 3400);
  assert.equal(payToRetry({ id: '2555744', status: 'BOOKED', carrierPay: '', landstarAssignment: refused }), 0, 'no pay yet');
  assert.equal(payToRetry({ id: '2555744', status: 'OPEN', carrierPay: '3400', landstarAssignment: refused }), 0, 'not booked');
  assert.equal(payToRetry({ id: '2555744', status: 'BOOKED', carrierPay: '3400', landstarAssignment: { ok: true, message: 'Assigned' } }), 0);
  assert.equal(payToRetry({ id: '2555744', status: 'BOOKED', carrierPay: '3400', landstarAssignment: { ok: false, message: 'MC 819284: the carrier is not Qualified on Landstar' } }), 0, 'other refusals are not retried');
  assert.equal(payRetryKey('AMERI 18347- ATZ', { id: '2555744', landstarAssignment: { at: 5 } }, 3400), 'AMERI 18347- ATZ|2555744|3400|5');
});
