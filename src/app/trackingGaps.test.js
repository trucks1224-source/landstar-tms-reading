import assert from 'node:assert/strict';
import test from 'node:test';
import { trackingGapReason, trackingGaps } from './trackingGaps.js';
import { isTrackedBookedLoad } from '../lib/trackingEmails.js';

const NOW = new Date(2026, 11, 10, 13, 0).getTime();
const booked = extra => ({ id: '1', status: 'BOOKED', truck: '437029', pickupTime: '12/10/2026 0800', ...extra });

// Daniel 2026-12-10: 6 of 17 tracked loads could not be found in Clarity.
test('each reason Clarity cannot track a booked load', () => {
  assert.equal(trackingGapReason(booked({ paramountTracking: { freightBill: '6803993' } }), NOW), '', 'found: nothing to say');
  assert.equal(trackingGapReason(booked({ trackingStage: 'Delivered' }), NOW), '');
  assert.equal(trackingGapReason(booked({ status: 'OPEN' }), NOW), '');
  assert.match(trackingGapReason(booked({ landstarAssignment: { ok: false, message: 'its Landstar posting was not found on the board' } }), NOW), /^Not assigned on Landstar: its Landstar posting/);
  assert.equal(trackingGapReason(booked({ truck: '' }), NOW), 'No truck number on the load');
  assert.match(trackingGapReason(booked({ truck: '520' }), NOW), /Truck number "520" looks incomplete/);
  assert.match(trackingGapReason(booked({ truck: '560259', pickupTime: '12/04/2026 1400' }), NOW), /pickup was 5 days ago, so it is not looked for any more/);
  assert.equal(trackingGapReason(booked({}), NOW), 'Clarity has no freight bill with truck 437029 yet');
  assert.equal(trackingGapReason(booked({ truck: '', carrierMc: 'MC-547847' }), NOW), "Approved carrier: waiting for Landstar's Carrier Rate Confirmation email (its freight bill)");
  assert.equal(trackingGapReason(booked({ truck: '520', capacityType: 'carrier', carrierMc: '905347' }), NOW), "Approved carrier: waiting for Landstar's Carrier Rate Confirmation email (its freight bill)", 'a carrier truck # of any length is fine (12/12)');
  assert.equal(trackingGapReason(booked({ truck: '520', capacityType: 'carrier', carrierMc: '905347', paramountTracking: { freightBill: '6938111' } }), NOW), '');
  // Picking up in more than a day: too early to say.
  assert.equal(trackingGapReason(booked({ pickupTime: '12/14/2026 1200' }), NOW), '');
});

test('the list: every account, earliest pickup first', () => {
  const list = trackingGaps({
    'R X O 2429200 - SNB': [booked({ id: '24831417', truck: '560259', pickupTime: '12/04/2026 1400' })],
    'AMERI 18347- ATZ': [booked({ id: '2555768', truck: '520', pickupTime: '12/10/2026 0600' }), booked({ id: 'ok', paramountTracking: { freightBill: '1' } })],
    Empty: []
  }, NOW);
  assert.deepEqual(list.map(item => item.id), ['24831417', '2555768']);
  assert.equal(list[1].customer, 'AMERI 18347- ATZ');
  assert.deepEqual(trackingGaps(null, NOW), []);
});

test('a load never found in Clarity is not looked for 3 days after its pickup; one that was found is', () => {
  const old = booked({ truck: '560259', pickupTime: '12/04/2026 1400', bookedAt: '2026-12-02T15:24:00Z' });
  assert.equal(isTrackedBookedLoad(old, NOW), false);
  assert.equal(isTrackedBookedLoad({ ...old, paramountTracking: { freightBill: '6476687' } }, NOW), true, 'found: still tracked until delivered');
  assert.equal(isTrackedBookedLoad(booked({ pickupTime: '12/08/2026 0800' }), NOW), true, '2 days: still looked for');
});
