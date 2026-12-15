import test from 'node:test';
import assert from 'node:assert/strict';
import { getDueParamountEmails, isTrackingDraftStale } from './trackingEmails.js';

// Daniel 2026-12-15 (COOLM 66053726): the POD email went at 11:56 AM, then "delivered, we'll send the signed POD"
// at 11:58 AM. After the POD went to the customer, no tracking email follows it.
test('no "delivered, we will send the POD" email after the POD was sent', () => {
  const load = { id: '66053726', status: 'BOOKED', pickupTime: '12/14/2026 0800', paramountTracking: { emails: { initial: { at: 'x' }, departed: { at: 'y' } } } };
  const sentPod = { ...load, paperworkSentAt: '2026-12-15T17:56:00Z' };
  const info = { ok: true, trackingLink: 'https://x', deliveredAt: '2026-12-15T17:50:00Z' };
  assert.deepEqual(getDueParamountEmails(sentPod, info, Date.parse('2026-12-15T17:58:00Z')), []);
  assert.equal(isTrackingDraftStale(sentPod, 'delivered', []), true, 'a delivered email already waiting is dropped');
  assert.equal(isTrackingDraftStale(load, 'delivered', []), false, 'without the POD it still goes');
});
