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

// ---------- Daily location update, delivered only when it's true, drafts, pickup ETA (2026-12-08) ----------
import {
  toTime, isDailyCustomerUpdateDue, hasReachedReceiver, isDeliveryConfirmed, isDeliveryConfirmationOverdue, getUnloadedWarning,
  markParamountEmail, confirmDelivered, snoozeDeliveryQuestion, isTrackingDraftStale, cleanPickupEta, buildRxoUpdateEmail, getDeliveredAt
} from './trackingEmails.js';

const local = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const iso = (day, hour, minute = 0) => new Date(local(day, hour, minute)).toISOString();
const receiver = { lat: 33.4355, lng: -112.1743 };
const milesFromReceiver = miles => ({ lat: receiver.lat + miles / 69, lng: receiver.lng });
// Picked up 12/04, delivers 12/07 (window 08:00 - 14:00).
const rollingLoad = {
  id: '2292460', status: 'BOOKED', truck: '584134', driver: 'MARIA LOPEZ', origCity: 'DALLAS', origSt: 'TX', destCity: 'PHOENIX', destSt: 'AZ',
  pickupTime: '12/04/2026 0800 - 1500', deliveryTime: '12/07/2026 0800 - 1400', trackingStage: 'Loaded',
  paramountTracking: { freightBill: '6213743', emails: { initial: { at: iso(3, 10) }, departed: { at: iso(4, 14) } } },
  driverEmails: { dispatch: { at: iso(3, 10) }, pickedUp: { at: iso(4, 14) }, deliveryMorning: { at: iso(7, 7) } }
};
const onTheRoad = {
  ok: true, customer, loadId: '2292460', freightBill: '6213743', trackingLink: 'https://t', deliveryCity: 'Phoenix, AZ', deliveryTimezone: 'America/Phoenix',
  pickupScheduled: iso(4, 8), arrivedShipperAt: iso(4, 9), leftShipperAt: iso(4, 13), deliveryPoint: receiver,
  lastLocation: 'Tucumcari, NM', lastLocationAt: iso(5, 8, 50), truckPoint: milesFromReceiver(600)
};

test('daily location update: the check time the bot saves is a number', () => {
  assert.equal(toTime(1796733745608), 1796733745608);
  assert.equal(toTime('2026-12-08T12:42:25.608Z'), 1796733745608);
  const now = local(5, 9, 5);
  // As saved on every load in production: checkedAt = Date.now() from the bot. It never counted before.
  assert.equal(isDailyCustomerUpdateDue(rollingLoad, { ...onTheRoad, checkedAt: now - 4 * 60000 }, now), true);
  assert.equal(isDailyCustomerUpdateDue(rollingLoad, { ...onTheRoad, checkedAt: new Date(now - 4 * 60000).toISOString() }, now), true);
  assert.equal(isDailyCustomerUpdateDue(rollingLoad, { ...onTheRoad, checkedAt: now - 31 * 60000 }, now), false, 'check older than 30 minutes');
  assert.equal(isDailyCustomerUpdateDue(rollingLoad, { ...onTheRoad, checkedAt: now - 60000 }, local(5, 8, 59)), false, 'before 9 AM');
  const sentToday = markParamountEmail(rollingLoad, 'location', { at: new Date(now).toISOString() });
  assert.equal(isDailyCustomerUpdateDue(sentToday, { ...onTheRoad, checkedAt: local(5, 15) }, local(5, 15)), false, 'once a day');
  assert.equal(isDailyCustomerUpdateDue(sentToday, { ...onTheRoad, checkedAt: local(6, 9, 1) }, local(6, 9, 2)), true, 'the next day again');
  assert.equal(isDailyCustomerUpdateDue(rollingLoad, { ...onTheRoad, checkedAt: now, arrivedReceiverAt: iso(5, 9) }, now), false, 'at the receiver: not rolling');
  assert.equal(isDailyCustomerUpdateDue({ ...rollingLoad, trackingStage: 'Delivered' }, { ...onTheRoad, checkedAt: now }, now), false);
});

const checkedInAtReceiver = {
  ...onTheRoad, arrivedReceiverAt: iso(7, 9, 57), deliveredAt: 'done', deliveredStatus: false, deliveryScheduled: iso(7, 8),
  lastLocation: 'Phoenix, AZ', lastLocationAt: iso(7, 9, 57), truckPoint: milesFromReceiver(0.05)
};

test('checked in at the receiver is not delivered: the customer gets "arrived", the driver no POD request', () => {
  const now = local(7, 10, 5);
  assert.equal(hasReachedReceiver(checkedInAtReceiver), true);
  assert.equal(isDeliveryConfirmed(rollingLoad, checkedInAtReceiver), false);
  assert.deepEqual(getDueParamountEmails(rollingLoad, checkedInAtReceiver, now), ['arrivedDelivery']);
  const saved = applyParamountTrackingInfo(rollingLoad, { ...checkedInAtReceiver, at: now });
  assert.equal(saved.trackingStage, 'At Delivery');
  assert.equal(saved.paramountTracking.deliveryDoneSeenAt, new Date(now).toISOString());
  assert.deepEqual(getDueDriverEmails(saved, saved.paramountTracking, now), [], 'no "thank you for delivering, send the POD" yet');
  assert.match(buildParamountEmail('arrivedDelivery', rollingLoad, checkedInAtReceiver),
    /Maria Lopez has arrived at the receiver in Phoenix, AZ \(12\/07 at .*\)\. We'll let you know as soon as the truck is unloaded\./);
  const told = markParamountEmail(saved, 'arrivedDelivery');
  assert.deepEqual(getDueParamountEmails(told, checkedInAtReceiver, now), [], 'then nothing until the delivery is confirmed');
  assert.equal(told.trackingStage, 'At Delivery');
  // The truck reached the receiver with "left the shipper" never sent: that update is out of date.
  const neverToldLoaded = { ...rollingLoad, paramountTracking: { emails: { initial: { at: iso(3, 10) } } } };
  assert.deepEqual(getDueParamountEmails(neverToldLoaded, checkedInAtReceiver, now), ['arrivedDelivery']);
  assert.ok(markParamountEmail(neverToldLoaded, 'arrivedDelivery').paramountTracking.emails.departed.skipped);
});

test('delivered once Clarity has the delivery time: email with the time, stage, POD request', () => {
  const now = local(7, 12, 20);
  const told = markParamountEmail(applyParamountTrackingInfo(rollingLoad, { ...checkedInAtReceiver, at: local(7, 10, 5) }), 'arrivedDelivery');
  const delivered = { ...checkedInAtReceiver, deliveredAt: iso(7, 12, 14), deliveredStatus: true };
  assert.equal(isDeliveryConfirmed(told, delivered), true);
  assert.deepEqual(getDueParamountEmails(told, delivered, now), ['delivered']);
  assert.equal(getTrackingEmailWarning('delivered', delivered, told), '', 'sends itself');
  assert.match(buildParamountEmail('delivered', told, delivered), /has been delivered in Phoenix, AZ \(12\/07 at .*\)/);
  const saved = applyParamountTrackingInfo(told, { ...delivered, at: now });
  assert.equal(saved.trackingStage, 'Delivered');
  assert.deepEqual(getDueDriverEmails(saved, saved.paramountTracking, now), ['pod']);
  const done = markParamountEmail(saved, 'delivered');
  assert.deepEqual(getDueParamountEmails(done, delivered, now), []);
});

test('a delivered status stamped with the appointment: delivered (no time) only after the check-in', () => {
  const now = local(7, 12, 20);
  const stamped = { ...checkedInAtReceiver, deliveredAt: iso(7, 8), deliveredStatus: true };
  const cleaned = cleanTrackingInfo(stamped);
  assert.equal(cleaned.deliveredAt, 'done', 'the appointment time is not when it delivered');
  assert.equal(cleaned.deliveredStatus, true);
  assert.equal(isDeliveryConfirmed(rollingLoad, cleaned), true);
  assert.deepEqual(getDueParamountEmails(rollingLoad, stamped, now), ['delivered']);
  assert.doesNotMatch(buildParamountEmail('delivered', rollingLoad, cleaned), /\(/, 'no time in the email');
  // Same status with no check-in and the truck 45 miles out (seen 2026-12-02): not there yet.
  const early = cleanTrackingInfo({ ...onTheRoad, deliveredAt: iso(7, 8), deliveryScheduled: iso(7, 8), truckPoint: milesFromReceiver(45), lastLocationAt: iso(7, 9, 40),
    deliveryEta: iso(7, 10, 35) });
  assert.equal(hasReachedReceiver(early), false);
  // Far away with no arrival estimate left (delivered and gone, no check-in on record): as Clarity
  // says, and the 10-mile rule asks about it.
  const gone = { ...early, deliveryEta: null };
  assert.equal(hasReachedReceiver(gone), true);
  assert.deepEqual(getDueParamountEmails(rollingLoad, gone, now), ['arrivedDelivery']);
  assert.match(getTrackingEmailWarning('arrivedDelivery', gone, rollingLoad), /mi from the receiver.*Is this check-in correct\?/);
  assert.equal(isDeliveryConfirmed(rollingLoad, early), false);
  assert.deepEqual(getDueParamountEmails(rollingLoad, early, now), []);
  assert.equal(applyParamountTrackingInfo(rollingLoad, { ...early, at: now }).trackingStage, 'Loaded');
  assert.deepEqual(getDueDriverEmails(rollingLoad, early, now), [], 'no POD request to a driver still on the road');
});

test('at the receiver for hours with no confirmation: "is the truck unloaded?" waits for Send', () => {
  const told = markParamountEmail(applyParamountTrackingInfo(rollingLoad, { ...checkedInAtReceiver, at: local(7, 10, 5) }), 'arrivedDelivery');
  assert.equal(isDeliveryConfirmationOverdue(told, checkedInAtReceiver, local(7, 12, 50)), false, 'under 3 hours since check-in');
  assert.equal(isDeliveryConfirmationOverdue(told, checkedInAtReceiver, local(7, 13)), true);
  assert.deepEqual(getDueParamountEmails(told, checkedInAtReceiver, local(7, 13)), ['delivered']);
  const arrivalWaiting = applyParamountTrackingInfo(rollingLoad, { ...checkedInAtReceiver, at: local(7, 10, 5) });
  assert.deepEqual(getDueParamountEmails(arrivalWaiting, checkedInAtReceiver, local(7, 13)), ['arrivedDelivery', 'delivered'], 'the arrival update still waiting for Send stays');
  assert.match(getTrackingEmailWarning('delivered', checkedInAtReceiver, told), /Clarity marked the delivery done at check-in \(12\/07 at .*\) and has no delivery time\. Is the truck unloaded\?/);
  assert.match(getUnloadedWarning(checkedInAtReceiver, told), /Is the truck unloaded\?/);
  // Checked in the evening before a morning appointment: asked 3 hours after the appointment starts.
  const nightBefore = { ...checkedInAtReceiver, arrivedReceiverAt: iso(6, 20), lastLocationAt: iso(6, 20) };
  assert.equal(isDeliveryConfirmationOverdue(told, nightBefore, local(7, 9)), false);
  assert.equal(isDeliveryConfirmationOverdue(told, nightBefore, local(7, 11, 1)), true);
  // "Don't send" = not unloaded yet: asked again two hours later, nothing is settled.
  const notYet = snoozeDeliveryQuestion(told, local(7, 13, 5));
  assert.equal(notYet.paramountTracking.emails.delivered, undefined);
  assert.deepEqual(getDueParamountEmails(notYet, checkedInAtReceiver, local(7, 14)), []);
  assert.deepEqual(getDueParamountEmails(notYet, checkedInAtReceiver, local(7, 15, 6)), ['delivered']);
  // Send = yes: the load is delivered, and the driver is asked for the POD.
  const yes = markParamountEmail(told, 'delivered', { at: iso(7, 13, 10) });
  assert.equal(yes.trackingStage, 'Delivered');
  assert.equal(yes.paramountTracking.deliveryConfirmedAt, iso(7, 13, 10));
  assert.equal(getDeliveredAt(yes), local(7, 13, 10));
  assert.deepEqual(getDueDriverEmails(yes, yes.paramountTracking, local(7, 13, 11)), ['pod']);
  assert.equal(markParamountEmail(told, 'delivered', { skipped: true }).trackingStage, 'At Delivery', 'a skipped email confirms nothing');
});

test('other confirmations: the POD after the check-in, the driver, Landstar\'s payment', () => {
  const atReceiver = applyParamountTrackingInfo(rollingLoad, { ...checkedInAtReceiver, at: local(7, 10, 5) });
  assert.equal(isDeliveryConfirmed({ ...atReceiver, paperworkReceivedAt: iso(7, 11, 30) }, checkedInAtReceiver), true, 'POD received after the check-in');
  assert.equal(isDeliveryConfirmed({ ...atReceiver, paperworkReceivedAt: iso(4, 13, 30) }, checkedInAtReceiver), false, 'a file from pickup day (the BOL) is not a POD');
  assert.equal(isDeliveryConfirmed({ ...atReceiver, settlementPaid: true }, checkedInAtReceiver), true);
  assert.equal(isDeliveryConfirmed({ ...rollingLoad, paperworkReceivedAt: iso(5, 9) }, onTheRoad), false, 'still on the road');
  const byDriver = confirmDelivered(atReceiver, iso(7, 12));
  assert.equal(byDriver.trackingStage, 'Delivered');
  assert.equal(isDeliveryConfirmed(byDriver, checkedInAtReceiver), true);
  assert.equal(getUnloadedWarning(checkedInAtReceiver, byDriver), '');
});

test('a drafted update that a later one replaced is out of date', () => {
  const emails = sent => ({ ...rollingLoad, paramountTracking: { emails: { initial: { at: 'x' }, ...sent } } });
  assert.equal(isTrackingDraftStale(emails({}), 'arrived', ['arrived']), false, 'still the current update');
  assert.equal(isTrackingDraftStale(emails({}), 'arrived', ['departed']), true, 'the truck left: "left the shipper" is due');
  // 2026-12-08, load 2292669: "left the shipper" went out, then the "arrived" draft was sent 22 minutes later.
  const departedSent = markParamountEmail(emails({}), 'departed');
  assert.equal(isTrackingDraftStale(departedSent, 'arrived'), true);
  assert.equal(isTrackingDraftStale(departedSent, 'pickupEta'), true);
  assert.equal(isTrackingDraftStale(emails({}), 'arrivedDelivery', ['delivered'], { deliveredAt: iso(7, 12) }), true, 'delivered is confirmed and due');
  assert.equal(isTrackingDraftStale(emails({}), 'arrivedDelivery', ['arrivedDelivery', 'delivered'], checkedInAtReceiver), false,
    '"is the truck unloaded?" is only a question: the arrival update can still go');
  assert.equal(isTrackingDraftStale(emails({}), 'delivered', ['delivered']), false);
  assert.equal(isTrackingDraftStale(emails({ arrivedDelivery: { at: 'x', skipped: true } }), 'departed'), false, 'a later update that was only skipped');
  assert.equal(isTrackingDraftStale(emails({}), 'driver', ['delivered']), false, 'only customer tracking updates');
});

test('pickup ETA in emails: the time from what was typed or dictated, nothing when there is none', () => {
  // Values from the Pickup ETA box in production.
  assert.equal(cleanPickupEta('ETA is 11:00 AM'), '11:00 AM');
  assert.equal(cleanPickupEta('ETA to pick US 10:00 AM'), '10:00 AM');
  assert.equal(cleanPickupEta('ATA to pick up at 4:00 PM'), '4:00 PM');
  assert.equal(cleanPickupEta('ETA is 1:00 PM Hmm'), '1:00 PM');
  assert.equal(cleanPickupEta('ETA to pick up noon'), '12:00 PM');
  assert.equal(cleanPickupEta('ETA will be 12:30'), '12:30');
  assert.equal(cleanPickupEta('ETA for pickup is'), '');
  assert.equal(cleanPickupEta('Oh my God this is putting'), '');
  assert.equal(cleanPickupEta('ETA 12/9 at 8am'), '12/9 at 8:00 AM');
  // A plain date / time (the box's own format) stays as typed.
  assert.equal(cleanPickupEta('11/06/2026 09:00'), '11/06/2026 09:00');
  assert.equal(cleanPickupEta(' 12/1 1:00pm '), '12/1 1:00pm');
  assert.equal(cleanPickupEta(''), '');
  const before = { ok: true, trackingLink: 'https://t', pickupCity: 'Dallas, TX' };
  const booked = { ...rollingLoad, trackingStage: 'Booked', pickupEta: 'ETA to pick US 10:00 AM', pickupEtaAt: new Date(local(4, 6)).toISOString(), paramountTracking: { emails: {} } };
  const fresh = { now: local(4, 7, 30) };
  assert.match(buildParamountEmail('initial', booked, before, fresh), /scheduled to pick up in Dallas, TX\. The driver told us they expect to arrive at the shipper around 10:00 AM on 12\/4\./);
  assert.match(buildParamountEmail('pickupEta', booked, before, fresh), /today, and the driver told us they expect to arrive at the shipper around 10:00 AM on 12\/4\. We'll confirm/);
  const noTime = { ...booked, pickupEta: 'ETA for pickup is', paramountTracking: { emails: { initial: { at: 'x' } } } };
  assert.match(buildParamountEmail('initial', noTime, before), /scheduled to pick up in Dallas, TX\./);
  assert.deepEqual(getDueParamountEmails(noTime, before, local(4, 7, 30)), [], 'no morning ETA email without a time');
  assert.deepEqual(getDueParamountEmails({ ...noTime, pickupEta: 'ETA is 11:00 AM' }, before, local(4, 7, 30)), ['pickupEta']);
  assert.match(buildRxoUpdateEmail({ ...booked, id: '24816336' }, { freightBill: '1', trackingLink: 'https://t', lastLocation: 'Waco, TX' }, fresh).text, /Pickup ETA: 10:00 AM on 12\/4\n/);
  assert.doesNotMatch(buildRxoUpdateEmail({ ...booked, id: '24816336' }, { freightBill: '1', trackingLink: 'https://t', lastLocation: 'Waco, TX' }, { now: local(5, 7, 30) }).text, /10:00 AM/, '26 hours later: not sent');
  assert.equal(buildRxoUpdateEmail({ ...noTime, id: '24816336' }, { freightBill: '1', trackingLink: 'https://t', lastLocation: 'Waco, TX' }).complete, false, 'no ETA to give: waits for Daniel');
});

import { getTrackingEmailBroker, getPaperworkTarget, isCoolmAccount, isParamountTrackingCustomer, trackingThreadParams, orderReference, getTrackingWatchList } from './trackingEmails.js';

const coolmLoad = {
  id: '45', status: 'BOOKED', truck: '433225', driver: 'LAZERICK', origCity: 'BLYTHEVILLE', origSt: 'AR', destCity: 'GRAPELAND', destSt: 'TX',
  pickupTime: '12/11/2026 0800 - 1600', deliveryTime: '12/14/2026 0800 - 1600', bookedAt: '2026-12-10T14:10:00.000Z'
};

test('Coolmore (COOLM) is tracked like Paramount and RXO, on the conversation found by the lane', () => {
  for (const account of ['COOLM 2698845 - FLAT', 'COOLM 2698845 - VAN', 'COOLM 2698845 - REEFER', 'COOLM 2698845 - HAZ']) {
    assert.equal(isCoolmAccount(account), true);
    assert.equal(getTrackingEmailBroker(account), 'coolm');
    assert.equal(getPaperworkTarget(account), 'coolm');
  }
  assert.equal(isCoolmAccount('Nolan 965974 - VAN'), false);
  assert.equal(getTrackingEmailBroker('Nolan 965974 - VAN'), 'ntg', 'Nolan is tracked too since 12/11');
  assert.deepEqual(trackingThreadParams('COOLM 2698845 - FLAT', coolmLoad), {
    broker: 'coolm', lane: { origCity: 'BLYTHEVILLE', origSt: 'AR', destCity: 'GRAPELAND', destSt: 'TX', pickupDay: '12/11/2026' }
  });
  assert.deepEqual(trackingThreadParams('R X O 2429200 - VAN', coolmLoad), { broker: 'rxo' });
  assert.deepEqual(trackingThreadParams('Para 1522166 - HAZ', coolmLoad), {});
  // The truck is still found in Clarity like any other booked load.
  assert.equal(getTrackingWatchList({ 'COOLM 2698845 - FLAT': [coolmLoad] }, Date.parse('2026-12-10T15:00:00Z'))[0].billTo, 'any');
});

test('Paramount equipment sections (VAN, FLAT, REEFER) are Paramount tracking customers too', () => {
  for (const account of ['Para 1522166 - HAZ', 'Para 1522166 - VAN', 'Para 1522166 - FLAT', 'Para 1522166 - REEFER', 'Para 1522166 - ATZ']) {
    assert.equal(isParamountTrackingCustomer(account), true, account);
    assert.equal(getTrackingEmailBroker(account), 'paramount', account);
  }
});

test('a load without a real order number is named with its lane in customer emails', () => {
  assert.equal(orderReference({ id: '2295507' }), 'order 2295507');
  assert.equal(orderReference({ id: 'MANUAL-1796579901542-aaoqpqh1' }), 'order MANUAL-1796579901542-aaoqpqh1');
  assert.equal(orderReference(coolmLoad), 'load 45 (Blytheville, AR to Grapeland, TX)');
  assert.equal(orderReference({ ...coolmLoad, id: '45-ALTB' }), 'load 45 (Blytheville, AR to Grapeland, TX)');
  assert.equal(orderReference({ ...coolmLoad, id: 'DAT-13SGF1Q' }), 'the Blytheville, AR to Grapeland, TX load');
  const first = buildParamountEmail('initial', coolmLoad, { ok: true, trackingLink: 'https://clarity.example/t' }, { greetingName: 'Kevin' });
  assert.match(first, /trusting us with load 45 \(Blytheville, AR to Grapeland, TX\)!/);
  assert.match(buildParamountEmail('arrived', { ...coolmLoad, id: '2295507' }, { ok: true }), /Quick update on order 2295507:/);
  assert.match(markParamountEmail(coolmLoad, 'initial', { customerName: 'Coolmore' }).notes, /^Coolmore email sent: tracking link/);
  assert.match(markParamountEmail(coolmLoad, 'initial').notes, /^Paramount email sent: tracking link/);
});

import { isRxoOwnSection, getTrackingAppName, findRxoLoadForRequest, getRxoEmailPostingCodes, isArrivalConfirmedByGps, mustAskBeforeSending, ARRIVED_CONFIRM_MILES } from './trackingEmails.js';

test('every RXO section of Daniel\'s is tracked the same: POD to RXO, update requests answered, MacroPoint (not Ivan\'s SNB list)', () => {
  for (const account of ['R X O 2429200 - ATZ', 'R X O 2429200 - VAN', 'R X O 2429200 - Panels', 'R X O 2429200 - REEFER', 'R X O 2429200 - Flat', 'R X O 2429200 - Haz', 'R X O 2429200 - UPS']) {
    assert.equal(isRxoOwnSection(account), true, account);
    assert.equal(getPaperworkTarget(account), 'rxo', account);
    assert.equal(getTrackingAppName(account), 'MacroPoint', account);
  }
  assert.equal(isRxoOwnSection('R X O 2429200 - SNB'), false);
  assert.equal(getPaperworkTarget('R X O 2429200 - SNB'), '');
  assert.equal(isRxoOwnSection('Para 1522166 - VAN'), false);
  const map = {
    'R X O 2429200 - Flat': [{ id: '24860525', status: 'BOOKED' }, { id: '24860526', status: 'OPEN' }],
    'R X O 2429200 - REEFER': [{ id: '24940025', status: 'BOOKED', postingCode: 'SNB' }],
    'R X O 2429200 - SNB': [{ id: '24811111', status: 'BOOKED' }]
  };
  // 2026-12-05: Flat load 24860525's POD came in with "no customer tracking email to send it to".
  assert.equal(findRxoLoadForRequest(map, '24860525').customer, 'R X O 2429200 - Flat');
  assert.equal(findRxoLoadForRequest(map, '24860526'), null, 'not booked');
  assert.equal(findRxoLoadForRequest(map, '24811111'), null, 'Ivan\'s list keeps its own handling');
  assert.deepEqual(getRxoEmailPostingCodes(map, 'ANQ'), { 24860525: 'ANQ', 24860526: 'ANQ', 24940025: 'SNB' });
});

test('"arrived at the shipper" goes by itself only when the truck\'s GPS confirms the check-in', () => {
  const pickupPoint = { lat: 35.9273, lng: -89.9190 }; // Blytheville, AR
  const milesNorthOf = miles => ({ lat: pickupPoint.lat + miles / 69, lng: pickupPoint.lng });
  const arrivedShipperAt = '2026-12-11T15:00:00.000Z';
  const at = minutes => new Date(Date.parse(arrivedShipperAt) + minutes * 60000).toISOString();
  const info = { arrivedShipperAt, pickupPoint, truckPoint: milesNorthOf(0.4), lastLocationAt: at(5) };
  assert.equal(isArrivalConfirmedByGps(info), true, 'a ping at the shipper after the check-in');
  assert.equal(mustAskBeforeSending('arrived', info), false);
  assert.equal(isArrivalConfirmedByGps({ ...info, lastLocationAt: at(-10) }), true, 'a ping from just before the check-in counts');
  assert.equal(isArrivalConfirmedByGps({ ...info, lastLocationAt: at(-40) }), false, 'an old ping says nothing about now');
  assert.equal(isArrivalConfirmedByGps({ ...info, truckPoint: milesNorthOf(ARRIVED_CONFIRM_MILES + 1) }), false, 'the truck is not at the shipper');
  assert.equal(isArrivalConfirmedByGps({ ...info, truckPoint: null }), false, 'no GPS from Clarity');
  assert.equal(isArrivalConfirmedByGps({ ...info, arrivedShipperAt: null }), false);
  assert.equal(mustAskBeforeSending('arrived', { ...info, truckPoint: null }), true, 'then it waits for Send, as before');
  assert.equal(mustAskBeforeSending('ameriAvailability', info), true, 'AMERICO\'s question always waits');
  assert.equal(mustAskBeforeSending('departed', info), false);
});

test('AMERI: never a tracking email to the customer; its drivers are still emailed and asked for the POD (12/11)', async () => {
  const { sendsCustomerEmail, countsAsDeliveredWithoutCustomerEmail, confirmDelivered } = await import('./trackingEmails.js');
  for (const kind of ['dailyCustomer', 'checkCall', 'driverStatus', 'customer', 'rxo', 'paperwork', undefined]) {
    assert.equal(sendsCustomerEmail({ kind, customer: 'AMERI 18347- ATZ' }), false, String(kind));
    assert.equal(sendsCustomerEmail({ kind, customer: 'AMERI 18347- ATZ - HAZ' }), false);
    assert.equal(sendsCustomerEmail({ kind, customer: 'Para 1522166 - HAZ' }), true);
    assert.equal(sendsCustomerEmail({ kind, customer: 'COOLM 2698845 - FLAT' }), true);
  }
  assert.equal(sendsCustomerEmail({ kind: 'driver', driverKind: 'pod', customer: 'AMERI 18347- ATZ' }), true, 'the driver of an AMERI load is still emailed');
  // At the receiver 3 hours with nobody to ask "is the truck unloaded?": it counts as delivered.
  const atReceiver = applyParamountTrackingInfo(rollingLoad, { ...checkedInAtReceiver, at: local(7, 10, 5) });
  assert.equal(countsAsDeliveredWithoutCustomerEmail('AMERI 18347- ATZ', atReceiver, checkedInAtReceiver, local(7, 12, 50)), false, 'under 3 hours');
  assert.equal(countsAsDeliveredWithoutCustomerEmail('AMERI 18347- ATZ', atReceiver, checkedInAtReceiver, local(7, 13, 10)), true);
  assert.equal(countsAsDeliveredWithoutCustomerEmail('Para 1522166 - HAZ', atReceiver, checkedInAtReceiver, local(7, 13, 10)), false, 'a customer with tracking emails is asked instead');
  assert.equal(countsAsDeliveredWithoutCustomerEmail('R X O 2429200 - Flat', atReceiver, checkedInAtReceiver, local(7, 13, 10)), false);
  const delivered = confirmDelivered(atReceiver, new Date(local(7, 13, 10)).toISOString());
  assert.equal(delivered.trackingStage, 'Delivered');
  assert.equal(countsAsDeliveredWithoutCustomerEmail('AMERI 18347- ATZ', delivered, checkedInAtReceiver, local(7, 14)), false, 'once only');
});

test('at the shipper by GPS with no check-in: the "arrived" email is drafted and waits for Send (12/11 Coolmore #45)', async () => {
  const lib = await import('./trackingEmails.js');
  const at = (hour, minute = 0) => new Date(2026, 11, 11, hour, minute).getTime();
  const load = {
    id: '45', status: 'BOOKED', driver: 'LAZERICK', truck: '433225', origCity: 'BLYTHEVILLE', origSt: 'AR', destCity: 'GRAPELAND', destSt: 'TX',
    pickupTime: '12/11/2026 0800 - 1600', deliveryTime: '12/14/2026 0800 - 1600',
    paramountTracking: { emails: { initial: { at: '2026-12-10T21:55:56.036Z', skipped: true } } }
  };
  // What Clarity had: no check-in, the truck 0.8 mi from the shipper's address.
  const info = {
    ok: true, customer: 'COOLM 2698845 - FLAT', loadId: '45', freightBill: '6803993', trackingLink: 'https://clarity.example/x',
    pickupCity: 'Blytheville, AR', deliveryCity: 'Grapeland, TX', pickupTimezone: 'America/Chicago', deliveryTimezone: 'America/Chicago',
    pickupScheduled: new Date(at(14)).toISOString(), arrivedShipperAt: null, leftShipperAt: null, deliveredAt: null, arrivedReceiverAt: null,
    lastLocation: 'Blytheville, AR', lastLocationAt: new Date(at(15, 45)).toISOString(),
    truckPoint: { lat: 35.93251, lng: -89.730531 }, pickupPoint: { lat: 35.941330012, lng: -89.721267726 }, deliveryPoint: { lat: 31.50366, lng: -95.480598 }, at: at(15, 50)
  };
  const now = at(15, 50);
  assert.equal(lib.isAtShipperByGps(load, info, now), true);
  assert.deepEqual(lib.getDueParamountEmails(load, info, now), ['arrived']);
  assert.match(lib.getTrackingEmailWarning('arrived', info, load), /^No check-in from the driver in Clarity\. The truck's GPS is 0\.8 mi from the shipper in Blytheville, AR \(as of .+\)\. Send if the driver is there\.$/);
  assert.equal(lib.mustAskBeforeSending('arrived', info), true, 'never by itself: there is no check-in to confirm');
  // Remembered on the load, with its time in the email.
  const seen = lib.applyParamountTrackingInfo(load, info);
  assert.equal(seen.paramountTracking.gpsArrivedAt, info.lastLocationAt);
  assert.match(lib.buildParamountEmail('arrived', seen, info, {}), /has arrived at the shipper in Blytheville, AR \(.+\)\. We'll let you know/);
  // Later, the ping is old but the truck is still there: the draft stays. Miles away: it has moved on.
  assert.deepEqual(lib.getDueParamountEmails(seen, info, at(17, 30)), ['arrived']);
  const gone = { ...info, truckPoint: { lat: 35.80, lng: -89.90 }, lastLocationAt: new Date(at(17, 20)).toISOString() };
  assert.deepEqual(lib.getDueParamountEmails(seen, gone, at(17, 30)), ['departed'], 'no late "arrived"; it has left (by GPS, waits for Send)');
  // Not from the GPS: an old ping, a truck 3 miles out, a load that picks up another day, a load with a check-in.
  assert.equal(lib.isAtShipperByGps(load, info, at(17, 30)), false, 'ping older than 45 minutes');
  assert.equal(lib.isAtShipperByGps(load, { ...info, truckPoint: { lat: 35.90, lng: -89.74 } }, now), false, 'almost 3 miles away');
  assert.equal(lib.isAtShipperByGps({ ...load, pickupTime: '12/12/2026 0800 - 1600' }, info, now), false, 'pickup is tomorrow');
  const checkedIn = { ...info, arrivedShipperAt: new Date(at(15, 40)).toISOString() };
  assert.equal(lib.isAtShipperByGps(load, checkedIn, now), false);
  assert.equal(lib.getTrackingEmailWarning('arrived', checkedIn, load), '', 'a real check-in near the shipper has no note');
  assert.equal(lib.mustAskBeforeSending('arrived', checkedIn), false, 'and still sends itself, as before');
  // Sent or skipped once: not drafted again.
  const sent = lib.markParamountEmail(seen, 'arrived');
  assert.deepEqual(lib.getDueParamountEmails(sent, info, now), []);
});

test('left the shipper and arrived at the receiver from the GPS when the driver never checks in or out (12/11 "All")', async () => {
  const lib = await import('./trackingEmails.js');
  const at = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
  const load = {
    id: '45', status: 'BOOKED', driver: 'LAZERICK', origCity: 'BLYTHEVILLE', origSt: 'AR', destCity: 'GRAPELAND', destSt: 'TX',
    pickupTime: '12/11/2026 0800 - 1600', deliveryTime: '12/14/2026 0800 - 1600',
    paramountTracking: { gpsArrivedAt: new Date(at(11, 15, 45)).toISOString(), emails: { initial: { at: 'x' }, arrived: { at: 'x' } } }
  };
  const base = { ok: true, customer: 'COOLM 2698845 - FLAT', loadId: '45', pickupTimezone: 'America/Chicago', deliveryTimezone: 'America/Chicago',
    pickupPoint: { lat: 35.94133, lng: -89.72127 }, deliveryPoint: { lat: 31.50366, lng: -95.4806 }, arrivedShipperAt: null, leftShipperAt: null, deliveredAt: null, arrivedReceiverAt: null };
  const rolling = { ...base, truckPoint: { lat: 35.2, lng: -90.5 }, lastLocationAt: new Date(at(11, 19)).toISOString() };
  assert.deepEqual(lib.getDueParamountEmails(load, rolling, at(11, 19, 10)), ['departed']);
  assert.match(lib.getTrackingEmailWarning('departed', rolling, load), /No check-out from the driver in Clarity.*Send if it is loaded/);
  const there = { ...base, truckPoint: { lat: 31.505, lng: -95.481 }, lastLocationAt: new Date(at(14, 9)).toISOString() };
  const sentDeparted = lib.markParamountEmail(load, 'departed');
  assert.deepEqual(lib.getDueParamountEmails(sentDeparted, there, at(14, 9, 5)), ['arrivedDelivery']);
  assert.match(lib.getTrackingEmailWarning('arrivedDelivery', there, load), /No check-in from the driver at the receiver/);
  // A real check-out / check-in has no note (sends as before); an old ping says nothing.
  assert.equal(lib.getGpsStopNote('departed', { ...rolling, leftShipperAt: 'done' }), '');
  assert.equal(lib.getGpsStopNote('arrivedDelivery', { ...there, arrivedReceiverAt: 'x' }), '');
  assert.equal(lib.isAtReceiverByGps(load, there, at(14, 12)), false, 'ping older than 45 minutes');
  assert.equal(lib.hasLeftShipperByGps({ ...load, paramountTracking: {} }, rolling, at(11, 19, 10)), false, 'never seen at the shipper');
});

test('approved carriers are followed by their freight bill, whatever their truck # (12/12 AMERI #2555768 truck "520")', async () => {
  const lib = await import('./trackingEmails.js');
  const now = new Date(2026, 11, 12, 15).getTime();
  const load = { id: '2555768', status: 'BOOKED', capacityType: 'carrier', carrierMc: '905347', carrier: 'Ags Trans Inc', truck: '520', driver: 'Daniel',
    pickupTime: '12/10/2026 0600 - 2300', deliveryTime: '12/11/2026 0530', landstarLoadId: '193999001', origCity: 'COLONY', origSt: 'WY' };
  assert.equal(lib.isCarrierCapacity(load), true);
  assert.equal(lib.isTrackedBookedLoad({ ...load, truck: '' }, now), false, 'no freight bill yet: nothing to follow');
  const bills = [{ freightBill: '6938111', loadNumber: '193999001' }, { freightBill: '6938222', loadNumber: '193999555' }];
  assert.equal(lib.carrierFreightBill(load, bills), '6938111');
  assert.equal(lib.carrierFreightBill({ ...load, capacityType: 'bco', carrierMc: '' }, bills), '', 'a BCO truck is found by its truck');
  const withBill = { ...load, truck: '', paramountTracking: { freightBill: '6938111' } };
  assert.equal(lib.carrierFreightBill(withBill, bills), '', 'already has one');
  assert.equal(lib.isTrackedBookedLoad(withBill, now), true);
  const entry = lib.getTrackingWatchList({ 'AMERI 18347- ATZ': [{ ...load, paramountTracking: { freightBill: '6938111' } }] }, now)[0];
  assert.deepEqual([entry.truck, entry.freightBill], ['', '6938111'], 'watched by the bill, not the truck "520"');
  assert.deepEqual(lib.getDueDriverEmails({ ...load, paramountTracking: { freightBill: '6938111' } }, { freightBill: '6938111' }, now), [], 'the carrier is chased on its rate confirmation thread instead');
});

test('carrier freight bills: by the Landstar # in the PDF, else by pickup city and day when only one load fits (12/12)', async () => {
  const { matchCarrierBills } = await import('./trackingEmails.js');
  const carrier = (id, ls, day) => ({ customer: 'AMERI 18347- ATZ', load: { id, status: 'BOOKED', capacityType: 'carrier', carrierMc: '1', landstarLoadId: ls, origCity: 'COLONY', origSt: 'WY', pickupTime: `${day} 0600` } });
  const entries = [carrier('2555768', '193782244', '12/10/2026'), carrier('1210BUC1', '193533917', '12/10/2026'), carrier('DAT-W51K7P', '194109526', '12/11/2026')];
  const bills = [
    { freightBill: '7020508', loadNumber: '193782244', city: 'COLONY', state: 'WY', pickupDate: '12/10/2026' },
    { freightBill: '6684862', loadNumber: '', city: 'COLONY', state: 'WY', pickupDate: '12/10/2026' },
    { freightBill: '7260319', loadNumber: '194109526', city: 'COLONY', state: 'WY', pickupDate: '12/11/2026' }
  ];
  assert.deepEqual(matchCarrierBills(entries, bills).map(item => `${item.loadId}=${item.freightBill}`).sort(), ['1210BUC1=6684862', '2555768=7020508', 'DAT-W51K7P=7260319']);
  // Two loads fit the city and day: no guess.
  assert.deepEqual(matchCarrierBills([carrier('A', '1', '12/10/2026'), carrier('B', '2', '12/10/2026')], [bills[1]]), []);
});

test('a driver ETA goes to every customer with tracking emails, RXO too, never AMERI (12/13)', async () => {
  const { getsDriverEtaEmail } = await import('./trackingEmails.js');
  for (const customer of ['Para 1522166 - HAZ', 'R X O 2429200 - Flat', 'R X O 2429200 - VAN', 'COOLM 2698845 - FLAT', 'Nolan 965974 - VAN']) assert.equal(getsDriverEtaEmail(customer), true, customer);
  for (const customer of ['AMERI 18347- ATZ', 'AMERI 18347- ATZ - HAZ', 'Square 2570577- ATZ', '']) assert.equal(getsDriverEtaEmail(customer), false, customer);
});

import { hasLeftReceiver, isDeliveryConfirmed as confirmedDelivery, applyParamountTrackingInfo as applyInfo, getDueParamountEmails as dueEmails } from './trackingEmails.js';
test('checked in, stop done and the truck gone from the receiver: delivered without anyone pressing Send (12/14)', () => {
  const receiver = { lat: 36.66, lng: -87.44 };
  const base = { deliveredAt: 'done', arrivedReceiverAt: '2026-12-12T01:46:00Z', deliveryPoint: receiver };
  const gone = { ...base, lastLocationAt: '2026-12-12T09:00:00Z', truckPoint: { lat: 37.2, lng: -86.9 } };
  assert.equal(hasLeftReceiver(gone), true);
  assert.equal(hasLeftReceiver({ ...base, lastLocationAt: '2026-12-12T02:30:00Z', truckPoint: receiver }), false, 'still at the dock');
  assert.equal(hasLeftReceiver({ ...gone, lastLocationAt: '2026-12-12T01:50:00Z' }), false, 'a ping minutes after check-in is not enough');
  assert.equal(hasLeftReceiver({ ...gone, arrivedReceiverAt: '' }), false, 'no check-in time: marked done on the way does not count');
  assert.equal(hasLeftReceiver({ ...gone, deliveredAt: '' }), false);
  const load = { id: '24938490', status: 'BOOKED', trackingStage: 'At Delivery', pickupTime: '12/09/2026 1830', deliveryTime: '12/10/2026 1200', paramountTracking: { freightBill: '6938814', emails: { initial: { at: 1 }, arrivedDelivery: { at: 2 } } } };
  assert.equal(confirmedDelivery(load, gone), true);
  const info = { ok: true, ...gone, pickupScheduled: '2026-12-09T23:30:00Z' };
  assert.equal(applyInfo(load, info).trackingStage, 'Delivered');
  assert.deepEqual(dueEmails(load, info, Date.parse('2026-12-12T10:00:00Z')), ['delivered']);
});

test('carrier offers and the "still available?" email on an AMERI load are not tracking emails: they go (12/14)', async () => {
  const { sendsCustomerEmail } = await import('./trackingEmails.js');
  assert.equal(sendsCustomerEmail({ kind: 'carrierOffer', customer: 'AMERI 18347- ATZ' }), true);
  assert.equal(sendsCustomerEmail({ kind: 'ameriAvailability', customer: 'AMERI 18347- ATZ' }), true);
  assert.equal(sendsCustomerEmail({ kind: 'dailyCustomer', customer: 'AMERI 18347- ATZ' }), false, 'tracking emails to AMERI still never go');
  assert.equal(sendsCustomerEmail({ kind: 'driverStatus', customer: 'AMERI 18347- ATZ' }), false);
});

test('RXO reference: due once per mode for his RXO loads booked from 12/15 on, with a freight bill (12/14)', async () => {
  const { getDueRxoReference, RXO_REFERENCE_FROM } = await import('./trackingEmails.js');
  const load = { id: '24996487', status: 'BOOKED', bookedAt: new Date(RXO_REFERENCE_FROM + 60000).toISOString() };
  const tracking = { freightBill: '7457212' };
  assert.deepEqual(getDueRxoReference(load, tracking, { isRxo: true, mode: 'practice' }), { mode: 'practice', key: 'referencePractice' });
  assert.deepEqual(getDueRxoReference({ ...load, mercurygate: { referencePractice: 'x' } }, tracking, { isRxo: true, mode: 'save' }), { mode: 'save', key: 'reference' }, 'a practice run does not count as saved');
  assert.equal(getDueRxoReference({ ...load, mercurygate: { referencePractice: 'x' } }, tracking, { isRxo: true, mode: 'practice' }), null, 'once');
  assert.equal(getDueRxoReference(load, tracking, { isRxo: false, mode: 'practice' }), null, 'RXO only');
  assert.equal(getDueRxoReference(load, tracking, { isRxo: true }), null, 'no switch given: off');
  assert.equal(getDueRxoReference(load, {}, { isRxo: true, mode: 'practice' }), null, 'no freight bill yet');
  assert.equal(getDueRxoReference({ ...load, bookedAt: '2026-12-14T12:00:00Z' }, tracking, { isRxo: true, mode: 'practice' }), null, 'booked before: done by hand');
  assert.equal(getDueRxoReference({ ...load, status: 'OPEN' }, tracking, { isRxo: true, mode: 'practice' }), null);
  assert.equal(getDueRxoReference({ ...load, id: 'DAT-101DTAA' }, tracking, { isRxo: true, mode: 'practice' }), null, 'a load without a number has no reference');
});

test('RXO delivery stop: due like the reference, its own marks, asked again an hour after "not out yet" (12/15)', async () => {
  const { getDueRxoDelivery, rxoDeliveryWaiting, RXO_REFERENCE_FROM, RXO_DELIVERY_RETRY_MS } = await import('./trackingEmails.js');
  const load = { id: '24996487', status: 'BOOKED', bookedAt: new Date(RXO_REFERENCE_FROM + 60000).toISOString() };
  const tracking = { freightBill: '7459900' };
  const now = Date.parse('2026-12-15T15:00:00Z');
  const on = { isRxo: true, mode: 'practice', now };
  assert.deepEqual(getDueRxoDelivery(load, tracking, on), { mode: 'practice', key: 'deliveryPractice' });
  assert.deepEqual(getDueRxoDelivery({ ...load, mercurygate: { referencePractice: 'x', reference: 'y' } }, tracking, on), { mode: 'practice', key: 'deliveryPractice' }, 'the reference being done does not count for the delivery');
  assert.equal(getDueRxoDelivery({ ...load, mercurygate: { deliveryPractice: 'x' } }, tracking, on), null, 'once');
  assert.deepEqual(getDueRxoDelivery({ ...load, mercurygate: { deliveryPractice: 'x' } }, tracking, { ...on, mode: 'save' }), { mode: 'save', key: 'delivery' }, 'a practice run does not count as saved');
  assert.equal(getDueRxoDelivery(load, tracking, { ...on, isRxo: false }), null, 'RXO only');
  assert.equal(getDueRxoDelivery(load, tracking, { isRxo: true, now }), null, 'no switch given: off');
  assert.equal(getDueRxoDelivery(load, {}, on), null, 'no freight bill yet');
  assert.equal(getDueRxoDelivery({ ...load, status: 'DELIVERED' }, tracking, on), null);
  // The bot answered "waiting": the mark is taken back and the load rests for an hour.
  const waiting = rxoDeliveryWaiting({ ...load, mercurygate: { deliveryPractice: 'x', referencePractice: 'r' } }, 'practice', now);
  assert.deepEqual(waiting.mercurygate, { referencePractice: 'r', deliveryWaitUntil: now + RXO_DELIVERY_RETRY_MS });
  assert.equal(getDueRxoDelivery(waiting, tracking, on), null);
  assert.deepEqual(getDueRxoDelivery(waiting, tracking, { ...on, now: now + RXO_DELIVERY_RETRY_MS + 1 }), { mode: 'practice', key: 'deliveryPractice' });
});

test('Para loads booked from 12/17 get the reference number and delivery too (Daniel 12/16)', async () => {
  const { getDueRxoReference, getDueRxoDelivery, PARA_MERCURYGATE_FROM } = await import('./trackingEmails.js');
  const booked = at => ({ id: '2283600', status: 'BOOKED', bookedAt: new Date(at).toISOString() });
  const tracking = { freightBill: '7368843' };
  assert.deepEqual(getDueRxoReference(booked(PARA_MERCURYGATE_FROM + 3600000), tracking, { isRxo: true, mode: 'save', from: PARA_MERCURYGATE_FROM }), { mode: 'save', key: 'reference' });
  assert.equal(getDueRxoReference(booked(PARA_MERCURYGATE_FROM - 3600000), tracking, { isRxo: true, mode: 'save', from: PARA_MERCURYGATE_FROM }), null, 'booked before: done by hand');
  assert.deepEqual(getDueRxoDelivery(booked(PARA_MERCURYGATE_FROM + 3600000), tracking, { isRxo: true, mode: 'save', from: PARA_MERCURYGATE_FROM }), { mode: 'save', key: 'delivery' });
});
