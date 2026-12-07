import assert from 'node:assert/strict';
import test from 'node:test';
import { getDueDriverEmails } from './trackingEmails.js';
import { driverSaysPaperworkSent } from '../../api/_lib/gmailThread.js';

// Daniel 2026-12-07: "it's sometimes asking drivers multiple times after they even send the
// paperwork. If I get paid on a load that load is already completed".
const now = new Date(2026, 11, 7, 9, 0).getTime();
const delivered = {
  id: '24884044', status: 'BOOKED', trackingStage: 'Delivered', pickupTime: '12/04/2026 0800', deliveryTime: '12/05/2026 0800',
  driverEmails: { dispatch: { at: '2026-12-04T10:00:00Z' }, pod: { at: '2026-12-05T20:00:00Z' } }
};
const tracking = { freightBill: '4253383', deliveredAt: '2026-12-05T18:00:00Z' };

test('no paperwork reminder once the load is paid, done, sent on, or the driver said it is sent', () => {
  assert.deepEqual(getDueDriverEmails(delivered, tracking, now), ['podReminder'], 'still waiting: one reminder');
  for (const done of [{ settlementPaid: { date: '2026-12-06', gross: 2825 } }, { paperworkDone: true }, { paperworkSentAt: '2026-12-06T10:00:00Z' }, { paperworkSaidSentAt: '2026-12-06T10:00:00Z' }]) {
    assert.deepEqual(getDueDriverEmails({ ...delivered, ...done }, tracking, now), [], JSON.stringify(done));
  }
});

test('a driver saying the paperwork is sent counts; questions and plans do not', () => {
  for (const text of ['Sent the POD on the Landstar app', 'BOL uploaded', 'paperwork submitted this morning', 'I scanned in the docs at the truck stop.', 'already emailed the bills of lading']) {
    assert.equal(driverSaysPaperworkSent(text), true, text);
  }
  for (const text of ['Will send the paperwork tomorrow', 'Where do I send the POD?', "haven't sent the paperwork yet", 'Delivered, empty now', 'Sent you my ETA', 'Can you resend the BOL?']) {
    assert.equal(driverSaysPaperworkSent(text), false, text);
  }
});
