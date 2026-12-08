import assert from 'node:assert/strict';
import test from 'node:test';
import { trackingEmailId, driverEmailId, dailyCustomerEmailId, buildManualUpdateEmail, manualUpdateKinds } from './trackingEmails.js';

const customer = 'Para 1522166 - ATZ';
const monday = new Date(2026, 10, 23, 8, 0).getTime();
const tuesday = new Date(2026, 10, 24, 8, 0).getTime();

test('email ids: one per real email, repeats tell themselves apart', () => {
  assert.equal(trackingEmailId(customer, '2283600', 'departed', monday), `${customer}|2283600|departed`);
  assert.notEqual(trackingEmailId(customer, '1', 'location', monday), trackingEmailId(customer, '1', 'location', tuesday), 'daily location: one per day');
  const load = { id: '2283600', driverEmails: {} };
  assert.equal(driverEmailId(customer, load, 'pod', monday), `driver|${customer}|2283600|pod`);
  assert.notEqual(driverEmailId(customer, load, 'podReminder', monday), driverEmailId(customer, load, 'podReminder', tuesday),
    'a POD reminder each morning: each day is its own email');
  assert.equal(driverEmailId(customer, load, 'podReminder', monday), `driver|${customer}|2283600|podReminder|2026-11-23`);
  assert.equal(driverEmailId(customer, load, 'trackingReminder', monday), `driver|${customer}|2283600|trackingReminder|1`);
  assert.equal(driverEmailId(customer, { ...load, driverEmails: { trackingReminder: { count: 2 } } }, 'trackingReminder', monday),
    `driver|${customer}|2283600|trackingReminder|3`);
  assert.equal(dailyCustomerEmailId(customer, '2283600', monday), `dailyCustomer|${customer}|2283600|2026-11-23`);
});

test('customer update written by hand uses the typed time', () => {
  const load = { id: '2287775', driver: 'JARMAL KENNEDY', origCity: 'LAFAYETTE', origSt: 'TN', destCity: 'BENTONVILLE', destSt: 'AR' };
  const loaded = buildManualUpdateEmail('departed', load, { time: '11/24 14:30 CST' });
  assert.match(loaded, /^Hello team,/);
  assert.match(loaded, /order 2287775: the truck is loaded and has left the shipper in Lafayette, TN \(11\/24 14:30 CST\), heading to Bentonville, AR\./);
  assert.match(loaded, /Daniel Gomez/);
  assert.match(buildManualUpdateEmail('correction', load, { time: '4 PM' }),
    /Correction on order 2287775: please disregard our earlier update\. Jarmal Kennedy has not loaded yet at the shipper in Lafayette, TN and is expected to be loaded by 4 PM\./);
  assert.doesNotMatch(buildManualUpdateEmail('arrived', load), /\(\)/, 'no empty time');
  assert.match(buildManualUpdateEmail('delivered', load, { time: '11/25 09:10' }), /delivered in Bentonville, AR \(11\/25 09:10\)/);
  assert.match(buildManualUpdateEmail('custom', load), /Quick update on order 2287775: \n/);
  assert.deepEqual(manualUpdateKinds.map(([kind]) => kind), ['departed', 'arrived', 'arrivedDelivery', 'delivered', 'correction', 'custom']);
});

// ---------- Tracking accuracy (review 2026-12-08) ----------
import {
  hasLeftShipper, getDueParamountEmails, getLoadedTimeWarning, getTrackingEmailWarning, applyParamountTrackingInfo,
  cleanTrackingInfo, isTrackingForLoad, trackingWatchEntry, getDueDriverEmails, buildParamountEmail
} from './trackingEmails.js';

const shipper = { lat: 39.8097, lng: -86.1366 };
const milesNorth = miles => ({ lat: shipper.lat + miles / 69, lng: shipper.lng });
const accuracyLoad = {
  id: '2293047', status: 'BOOKED', truck: '581481', driver: 'TIMOTHY', origCity: 'INDIANAPOLIS', origSt: 'IN',
  destCity: 'PHOENIX', destSt: 'AZ', pickupTime: '12/04/2026 1100 - 1400', deliveryTime: '12/07/2026 0100 - 1730',
  paramountTracking: { emails: { initial: { at: '2026-12-03T17:55:00Z' } } }
};
const checkedIn = {
  ok: true, customer, loadId: '2293047', freightBill: '6259114', pickupCity: 'Indianapolis, IN', pickupTimezone: 'America/Indiana/Indianapolis',
  pickupScheduled: '2026-12-04T16:00:00Z', pickupPoint: shipper,
  arrivedShipperAt: '2026-12-04T15:57:00Z', leftShipperAt: 'done', truckPoint: milesNorth(0.2), lastLocationAt: '2026-12-04T16:05:00Z'
};
const atNoon = Date.parse('2026-12-04T16:06:00Z');

test('pickup marked done at check-in: the truck is still at the shipper, no "left the shipper" yet', () => {
  assert.equal(hasLeftShipper(checkedIn), false);
  assert.deepEqual(getDueParamountEmails(accuracyLoad, checkedIn, atNoon), ['arrived'], 'the check-in email instead');
  assert.equal(applyParamountTrackingInfo(accuracyLoad, checkedIn).trackingStage, 'At Pickup');
  assert.deepEqual(getDueDriverEmails(accuracyLoad, checkedIn, atNoon).includes('pickedUp'), false, 'no "thanks for picking up" to the driver');
});

test('pickup done and the truck moved off: left the shipper, sent without a warning', () => {
  const moved = { ...checkedIn, truckPoint: milesNorth(5), lastLocationAt: '2026-12-04T17:00:00Z' };
  assert.equal(hasLeftShipper(moved), true);
  assert.deepEqual(getDueParamountEmails(accuracyLoad, moved, atNoon), ['departed']);
  assert.equal(getTrackingEmailWarning('departed', moved), '');
  assert.equal(applyParamountTrackingInfo(accuracyLoad, moved).trackingStage, 'Loaded');
  assert.doesNotMatch(buildParamountEmail('departed', accuracyLoad, moved), /\(\)/, 'no empty time in brackets');
});

test('a real departure time counts at once; a stale GPS ping or no GPS waits for Send', () => {
  assert.equal(hasLeftShipper({ ...checkedIn, leftShipperAt: '2026-12-04T16:55:00Z' }), true);
  const stalePing = { ...checkedIn, lastLocationAt: '2026-12-04T15:00:00Z' };
  assert.equal(hasLeftShipper(stalePing), true, 'a ping from before check-in says nothing: as before');
  assert.match(getLoadedTimeWarning(stalePing), /no departure time/);
  const noGps = { ...checkedIn, truckPoint: null };
  assert.deepEqual(getDueParamountEmails(accuracyLoad, noGps, atNoon), ['departed']);
  assert.match(getTrackingEmailWarning('departed', noGps), /Is the truck really loaded/);
  assert.equal(getLoadedTimeWarning({ ...noGps, arrivedReceiverAt: '2026-12-08T00:20:00Z' }), '', 'reached the receiver: it left');
});

test('tracking of another shipment of the same truck is ignored', () => {
  const lastWeek = { ...checkedIn, pickupScheduled: '2026-11-28T16:00:00Z', deliveredAt: '2026-11-29T13:02:00Z' };
  assert.equal(isTrackingForLoad(accuracyLoad, lastWeek), false);
  assert.equal(isTrackingForLoad(accuracyLoad, { ...checkedIn, pickupScheduled: '2026-12-03T20:00:00Z' }), true, 'a day off (rescheduled): same load');
  assert.equal(applyParamountTrackingInfo(accuracyLoad, lastWeek), accuracyLoad);
  assert.deepEqual(getDueParamountEmails(accuracyLoad, lastWeek, atNoon), []);
  const saved = { ...accuracyLoad, paramountTracking: { freightBill: '111', pickupScheduled: '2026-11-28T16:00:00Z' } };
  const entry = trackingWatchEntry(customer, saved, 'paramount');
  assert.equal(entry.freightBill, undefined, 'the wrong freight bill is not handed back to the bot');
  assert.ok(Date.parse(entry.pickupAt));
});

test('a delivery time before the receiver check-in is not a real one', () => {
  const info = { ok: true, arrivedReceiverAt: '2026-12-03T22:29:53Z', deliveredAt: '2026-12-03T14:00:00Z' };
  assert.equal(cleanTrackingInfo(info).deliveredAt, 'done');
  const good = { ok: true, arrivedReceiverAt: '2026-12-08T00:20:00Z', deliveredAt: '2026-12-08T04:27:00Z' };
  assert.equal(cleanTrackingInfo(good), good);
  const stored = applyParamountTrackingInfo({ ...accuracyLoad, pickupTime: '12/01/2026 0730 - 1100' },
    { ...info, pickupScheduled: '2026-12-01T12:30:00Z' });
  assert.equal(stored.paramountTracking.deliveredAt, 'done');
});

// ---------- "Left the shipper" and the 10-mile rule (2026-12-08) ----------
import { getNearStopWarning } from './trackingEmails.js';

const dallas = { lat: 32.7722, lng: -96.893 };
const milesFromDallas = miles => ({ lat: dallas.lat + miles / 69, lng: dallas.lng });
const rolling = {
  ok: true, pickupPoint: dallas, pickupCity: 'Dallas, TX', pickupTimezone: 'America/Chicago',
  arrivedShipperAt: '2026-12-08T13:10:00Z', leftShipperAt: '2026-12-08T16:32:00Z',
  truckPoint: milesFromDallas(14), lastLocationAt: '2026-12-08T16:47:00Z'
};

test('left the shipper: a truck that drove off is not held by the 10-mile rule', () => {
  assert.equal(getTrackingEmailWarning('departed', rolling), '', '14 miles away 15 minutes after leaving: sends itself');
  assert.equal(getNearStopWarning('departed', { ...rolling, truckPoint: milesFromDallas(400), lastLocationAt: '2026-12-09T00:30:00Z' }), '',
    'found hours later (TMS was closed): still sends itself');
  assert.equal(getNearStopWarning('departed', { ...rolling, leftShipperAt: 'done', truckPoint: milesFromDallas(30), lastLocationAt: '2026-12-08T14:10:00Z' }), '',
    'no departure time: counted from check-in');
});

test('left the shipper: still waits for Send when the GPS does not fit', () => {
  assert.match(getNearStopWarning('departed', { ...rolling, truckPoint: milesFromDallas(40), lastLocationAt: '2026-12-08T16:35:00Z' }),
    /4\d\.\d mi from the shipper in Dallas, TX.*Is this check-out correct\?/, '40 miles in 3 minutes is not possible');
  assert.match(getNearStopWarning('departed', { ...rolling, lastLocationAt: '2026-12-08T16:00:00Z' }), /check-out correct/,
    'pinged 14 miles away before it left');
  assert.match(getNearStopWarning('departed', { ...rolling, lastLocationAt: null }), /check-out correct/, 'no ping time: as before');
  assert.match(getNearStopWarning('departed', { pickupPoint: dallas, truckPoint: milesFromDallas(14), lastLocationAt: '2026-12-08T16:47:00Z' }),
    /check-out correct/, 'no check-in or departure time: as before');
  assert.match(getNearStopWarning('arrived', rolling), /Is this check-in correct\?/, 'check-ins: unchanged');
  assert.match(getNearStopWarning('delivered', { ...rolling, deliveryPoint: dallas, arrivedReceiverAt: '2026-12-08T13:10:00Z', deliveredAt: '2026-12-08T16:32:00Z' }),
    /check-out correct/, 'delivered: unchanged');
});

test('gone by GPS minutes after check-in, with no departure time: asks before "loaded"', () => {
  const quick = { ...rolling, leftShipperAt: 'done', truckPoint: milesFromDallas(5), lastLocationAt: '2026-12-08T13:18:00Z' };
  assert.equal(hasLeftShipper(quick), true);
  assert.match(getLoadedTimeWarning(quick), /[45]\.\d mi from the shipper only 8 min after check-in \(12\/08 at 07:10 CST\)\. Is the truck really loaded\?/);
  assert.equal(getLoadedTimeWarning({ ...quick, lastLocationAt: '2026-12-08T13:40:00Z' }), '', '30 minutes: a real load');
  assert.equal(getLoadedTimeWarning({ ...quick, truckPoint: milesFromDallas(0.3) }), '', 'still at the shipper: nothing to ask');
});
