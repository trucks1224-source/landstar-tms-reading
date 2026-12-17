// Tracking-email rules shared by the TMS and (later) the email bot: which customer, driver,
// RXO and paperwork emails are due, their text, and how a sent email is recorded on a load.
// Pure functions only: no browser storage, network or timers, so a Node process can use them.
// Moved out of App.jsx unchanged (stage 1 of the email-bot plan).
import { accountKey } from './accountAliases.js';

// Splits a schedule into start/end parts, handling ranges with a full date on both
// sides even when the dash has no spaces (10/29/2026 09:00-10/30/2026 16:00).
export function splitScheduleRange(value) {
  const text = String(value || '').replace(/[–—]/g, '-');
  const spaced = Array.from(
    text.matchAll(/(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\s+(\d{1,2}):?(\d{2})/g)
  ).map(match => `${match[1]}/${match[2]}/${match[3].length === 2 ? `20${match[3]}` : match[3]} ${match[4]}${match[5]}`);
  if (spaced.length >= 2) return spaced;
  const parts = text.split(' - ');
  if (parts.length >= 2) return parts;
  const timeRange = text.match(/^(.*?)-(\d{1,2}:?\d{2}\s*(?:AM|PM)?)$/i);
  return timeRange ? [timeRange[1].trim(), timeRange[2].trim()] : parts;
}

export const rxoCustomerName = 'R X O 2429200 - ATZ';

export const rxoPayerCustomerName = 'R X O 2429200 - ATZ P';

export const ntgCustomerName = 'Nolan 965974 - ATZ H';

export function normalizeCustomerName(name) {
  const normalized = String(name || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (normalized === 'RXO2429200ATZP') {
    return rxoPayerCustomerName;
  }
  if (['NOLAN965974ATZH', 'NTG965974ATZH'].includes(normalized)) {
    return ntgCustomerName;
  }
  if (normalized === 'RXO' || normalized === 'RXL' || normalized === 'RXO2429200ATZ') {
    return rxoCustomerName;
  }
  return String(name || '').trim();
}

export function formatPhone(digits) {
  const value = String(digits || '').replace(/\D/g, '');
  return value.length === 10 ? `${value.slice(0, 3)}-${value.slice(3, 6)}-${value.slice(6)}` : value;
}

export const trackingStages = ['Booked', 'Dispatched', 'At Pickup', 'Loaded', 'In Transit', 'At Delivery', 'Delivered'];

// First date/time in a schedule like "11/06/2026 1100 - 1300" as a local timestamp.
export function parseScheduleStart(value) {
  const match = String(splitScheduleRange(value)[0] || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\s+(\d{1,2}):?(\d{2})/);
  if (!match) return null;
  const year = match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]);
  return new Date(year, Number(match[1]) - 1, Number(match[2]), Number(match[4]), Number(match[5])).getTime();
}

export function hasPickupDayStarted(load, now = Date.now()) {
  const pickupAt = parseScheduleStart(load.pickupTime);
  if (!Number.isFinite(pickupAt)) return false;
  const day = new Date(pickupAt);
  day.setHours(0, 0, 0, 0);
  return now >= day.getTime();
}

// Every booked load across all customers, earliest pickup first.
export function getBookedLoads(customerOrdersMap) {
  return Object.entries(customerOrdersMap || {})
    .flatMap(([customer, loads]) => (loads || []).filter(load => load.status === 'BOOKED').map(load => ({ customer, load })))
    .sort((a, b) => {
      return (parseScheduleStart(a.load.pickupTime) ?? Infinity) - (parseScheduleStart(b.load.pickupTime) ?? Infinity);
    });
}

export function formatCheckTime(iso) {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return '';
  return new Date(time).toLocaleString('en-US', { month: '2-digit', day: '2-digit', hour: 'numeric', minute: '2-digit' });
}

// The equipment sections made on 2026-12-09 (Para 1522166 - VAN / - FLAT / - REEFER) are Paramount too:
// without them a load booked there got no Paramount emails, MercuryGate entry or Trucker Tools check.
export const paramountTrackingCustomers = new Set(['PARA1522166ATZ', 'PARA1522166ATZH', 'PARA1522166VAN', 'PARA1522166FLAT', 'PARA1522166REEFER']);

export const PARAMOUNT_AUTO_SEND_AFTER = 3;

// Arrived at the shipper waits for Daniel's Send click (his rule, 2026-11-06) unless the truck's GPS
// confirms it (2026-12-10: mustAskBeforeSending below).
export const paramountAlwaysAskKinds = new Set(['arrived', 'ameriAvailability']);

// Loaded / left the shipper (rule 2026-11-07): sent automatically with the loaded time, unless
// the truck was at the shipper under 15 minutes (or Clarity has no arrival): then Daniel is
// asked whether it really is the loaded time.
export const MIN_LOADING_MINUTES = 15;

const isTime = value => Number.isFinite(Date.parse(value));

// Times the bot saves are numbers (Date.now()); Clarity's and typed ones are ISO text.
// Date.parse(number) is NaN, which kept the daily location update from ever being due (2026-12-08).
export const toTime = value => (typeof value === 'number' ? value : Date.parse(value));

// Clarity can mark the pickup stop complete as soon as the driver checks in, long before he is
// loaded: leftShipperAt is then 'done' with no time. Review 2026-12-08: 21 of 30 "left the
// shipper" emails went out 15-200 minutes before the truck really left, most within 10 minutes
// of check-in. Without a departure time, the truck counts as gone only once the load reached
// the receiver or a GPS ping taken since check-in is more than DEPARTED_MOVED_MILES from the
// shipper.
export const DEPARTED_MOVED_MILES = 2;

// Miles from the shipper of the truck's last ping, or null when there is no ping taken since
// check-in (an older ping says nothing about whether the truck left).
export function milesFromShipperSinceCheckIn(tracking = {}) {
  const pingAt = Date.parse(tracking.lastLocationAt);
  const arrivedAt = Date.parse(tracking.arrivedShipperAt);
  if (Number.isFinite(pingAt) && Number.isFinite(arrivedAt) && pingAt < arrivedAt) return null;
  return milesBetween(tracking.truckPoint, tracking.pickupPoint);
}

// True when the truck has really left the shipper (see DEPARTED_MOVED_MILES). A pickup marked
// done with no departure time and no GPS still counts, as before, but its email waits for
// Daniel's Send (getLoadedTimeWarning).
export function hasLeftShipper(tracking = {}) {
  if (!tracking?.leftShipperAt) return false;
  if (isTime(tracking.leftShipperAt) || tracking.arrivedReceiverAt || tracking.deliveredAt) return true;
  const miles = milesFromShipperSinceCheckIn(tracking);
  return miles === null || miles > DEPARTED_MOVED_MILES;
}

// Clarity's results checked against themselves (review 2026-12-08): a delivery time before the
// truck reached the receiver or left the shipper, or exactly the appointment time, is not a real
// one (Clarity fills in the appointment when a load is closed without the driver's time). It
// becomes 'done' (no time), with deliveredStatus kept: Clarity does have a delivered status.
export function cleanTrackingInfo(info) {
  if (!info?.ok || !isTime(info.deliveredAt)) return info;
  const delivered = Date.parse(info.deliveredAt);
  const before = [info.arrivedReceiverAt, info.leftShipperAt, info.arrivedShipperAt].map(time => Date.parse(time)).filter(Number.isFinite);
  return before.some(time => delivered < time) || delivered === Date.parse(info.deliveryScheduled)
    ? { ...info, deliveredAt: 'done', deliveredStatus: true } : info;
}

// Tracking found for a load must be for its pickup: Clarity's scheduled pickup within
// TRACKING_DATE_TOLERANCE_DAYS of the load's. Review 2026-12-08: load 2294588 (pickup 12/07) got
// a 12/01 freight bill of the same truck, so its customer saw last week's pickup and delivery.
export const TRACKING_DATE_TOLERANCE_DAYS = 2;

export function isTrackingForLoad(load, tracking = {}) {
  const ours = parseScheduleStart(load?.pickupTime);
  const theirs = Date.parse(tracking?.pickupScheduled);
  if (!Number.isFinite(ours) || !Number.isFinite(theirs)) return true;
  return Math.abs(ours - theirs) <= TRACKING_DATE_TOLERANCE_DAYS * 86400000;
}

export function getLoadedTimeWarning(info = {}) {
  const left = Date.parse(info.leftShipperAt);
  const arrived = Date.parse(info.arrivedShipperAt);
  if (info.leftShipperAt && !Number.isFinite(left) && !info.arrivedReceiverAt && !info.deliveredAt) {
    const miles = milesFromShipperSinceCheckIn(info);
    if (miles === null) {
      return 'Clarity marked the pickup done with no departure time and has no GPS ping since check-in. Is the truck really loaded and gone?';
    }
    // Gone by GPS alone, minutes after check-in: the same doubt as a short loaded time (the
    // driver may have been sent to wait elsewhere).
    const minutes = Math.round((Date.parse(info.lastLocationAt) - arrived) / 60000);
    if (miles > DEPARTED_MOVED_MILES && Number.isFinite(minutes) && minutes < MIN_LOADING_MINUTES) {
      return `Clarity has no departure time, and the truck's GPS was ${miles.toFixed(1)} mi from the shipper only ${minutes} min after check-in (${formatParamountTime(info.arrivedShipperAt, info.pickupTimezone)}). Is the truck really loaded?`;
    }
  }
  if (!Number.isFinite(left)) return '';
  if (!Number.isFinite(arrived)) return 'Clarity has no arrival time at the shipper. Is this really the loaded time?';
  const minutes = Math.round((left - arrived) / 60000);
  return minutes < MIN_LOADING_MINUTES
    ? `The truck was at the shipper only ${minutes} min (arrived ${formatParamountTime(info.arrivedShipperAt, info.pickupTimezone)}, left ${formatParamountTime(info.leftShipperAt, info.pickupTimezone)}). Is this really the loaded time?`
    : '';
}

// Check-in / check-out emails (pickup arrived / loaded, delivery arrived / delivered) wait for
// Daniel's Send when the truck's last GPS ping is more than 10 miles from that stop (his rule,
// changed 2026-11-24; it was "under 10 miles" on 2026-11-23). No GPS from Clarity: the usual
// rules apply.
export const NEAR_STOP_HOLD_MILES = 10;

// "Left the shipper": the truck drives away afterwards. Since that email waits for a real
// departure (2026-12-08) and Clarity's GPS pings can come 15+ minutes apart, the last ping is
// often past 10 miles by the time the email is due, and those would all wait for Send. It waits only
// when the truck could not have driven that far since it left (straight-line miles at
// CHECK_OUT_MPH), or when there are no times to tell. Delivered is unchanged: Clarity stops
// reporting the truck's GPS once it checks in at the receiver.
export const CHECK_OUT_MPH = 70;

// When the truck left the shipper: the departure time, else its check-in there (the earliest it
// could have left). null without either.
function leftShipperSince(info) {
  return [info.leftShipperAt, info.arrivedShipperAt].map(time => Date.parse(time)).find(Number.isFinite) ?? null;
}

export const checkInOutStops = { arrived: 'pickup', departed: 'pickup', arrivedDelivery: 'delivery', delivered: 'delivery' };

export function milesBetween(a, b) {
  const valid = p => p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng));
  if (!valid(a) || !valid(b)) return null;
  const rad = degrees => (Number(degrees) * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function getNearStopWarning(kind, info = {}) {
  const stop = checkInOutStops[kind];
  if (!stop) return '';
  const miles = milesBetween(info.truckPoint, stop === 'pickup' ? info.pickupPoint : info.deliveryPoint);
  if (miles === null || miles <= NEAR_STOP_HOLD_MILES) return '';
  if (kind === 'departed') {
    const since = leftShipperSince(info);
    const pingAt = Date.parse(info.lastLocationAt);
    if (since !== null && Number.isFinite(pingAt) && pingAt > since
      && miles <= NEAR_STOP_HOLD_MILES + CHECK_OUT_MPH * ((pingAt - since) / 3600000)) return '';
  }
  const place = stop === 'pickup' ? info.pickupCity : info.deliveryCity;
  const asOf = info.lastLocationAt ? ` (as of ${formatParamountTime(info.lastLocationAt, stop === 'pickup' ? info.pickupTimezone : info.deliveryTimezone)})` : '';
  return `The truck's last GPS ping is ${miles.toFixed(1)} mi from the ${stop === 'pickup' ? 'shipper' : 'receiver'}${place ? ` in ${place}` : ''}${asOf}. Is this ${kind === 'arrived' || kind === 'arrivedDelivery' ? 'check-in' : 'check-out'} correct?`;
}

// "Arrived at the shipper" waited for Daniel's Send every time (his rule, 2026-11-06). Review
// 2026-12-10: in two weeks it went out 3 times and was skipped 24 times, because the truck had left
// before he saw it. It now sends itself when the truck's GPS confirms the check-in: a ping taken
// no more than ARRIVED_PING_BEFORE_MINUTES before the check-in (or any time after it), within
// ARRIVED_CONFIRM_MILES of the shipper. Without such a ping it still waits for Send.
export const ARRIVED_CONFIRM_MILES = 2;
export const ARRIVED_PING_BEFORE_MINUTES = 15;
export function isArrivalConfirmedByGps(info = {}) {
  const arrivedAt = Date.parse(info.arrivedShipperAt);
  const pingAt = Date.parse(info.lastLocationAt);
  if (!Number.isFinite(arrivedAt) || !Number.isFinite(pingAt) || pingAt < arrivedAt - ARRIVED_PING_BEFORE_MINUTES * 60 * 1000) return false;
  const miles = milesBetween(info.truckPoint, info.pickupPoint);
  return miles !== null && miles <= ARRIVED_CONFIRM_MILES;
}

// 📍 At the shipper by GPS, with no check-in at all (Daniel 2026-12-11: "Why wasn't there a track email
// sent to this customer about the driver arriving to the shipper"). Coolmore #45: the driver does not
// use the tracking app ("What tracking app are you specifically talking about?"), so Clarity never got
// a check-in and no "arrived" email was ever due, while Clarity's own GPS had the truck 0.8 mi from the
// shipper's address, a steel mill a mile across. On the pickup day a ping no older than
// ARRIVED_GPS_PING_MINUTES within ARRIVED_GPS_MILES of the shipper now counts as arrived for the
// customer's email. With no check-in to confirm it, that email always waits for Send and says where
// the GPS has the truck (getGpsArrivalNote).
export const ARRIVED_GPS_MILES = 1;
export const ARRIVED_GPS_PING_MINUTES = 45;
const movedOn = info => Boolean(info.arrivedShipperAt || info.leftShipperAt || info.arrivedReceiverAt || info.deliveredAt);
export function isAtShipperByGps(load, info = {}, now = Date.now()) {
  if (movedOn(info)) return false;
  const pingAt = Date.parse(info.lastLocationAt);
  if (!Number.isFinite(pingAt) || now - pingAt > ARRIVED_GPS_PING_MINUTES * 60 * 1000) return false;
  const miles = milesBetween(info.truckPoint, info.pickupPoint);
  return miles !== null && miles <= ARRIVED_GPS_MILES && hasPickupDayStarted(load, pingAt);
}
// When the truck was first seen at the shipper that way; '' when never, when there is a check-in, or
// when the truck has since moved away (no "arrived" email hours after it left).
export function gpsArrivalTime(load, info = {}, now = Date.now()) {
  if (movedOn(info)) return '';
  const seen = load?.paramountTracking?.gpsArrivedAt || (isAtShipperByGps(load, info, now) ? info.lastLocationAt : '');
  if (!seen) return '';
  const miles = milesBetween(info.truckPoint, info.pickupPoint);
  return miles !== null && miles > DEPARTED_MOVED_MILES ? '' : seen;
}
// The same for the other stops (12/11 "All"): the truck's GPS, fresh, within ARRIVED_GPS_MILES of the
// receiver with no check-in there; or seen at the shipper and now more than LEFT_GPS_MILES away from
// it with no check-out. Those emails always wait for Send too (getGpsStopNote).
export const LEFT_GPS_MILES = 5;
const freshPing = (info, now) => {
  const pingAt = Date.parse(info.lastLocationAt);
  return Number.isFinite(pingAt) && now - pingAt <= ARRIVED_GPS_PING_MINUTES * 60 * 1000;
};
export function isAtReceiverByGps(load, info = {}, now = Date.now()) {
  if (info.arrivedReceiverAt || info.deliveredAt || !freshPing(info, now)) return false;
  const miles = milesBetween(info.truckPoint, info.deliveryPoint);
  return miles !== null && miles <= ARRIVED_GPS_MILES;
}
export function hasLeftShipperByGps(load, info = {}, now = Date.now()) {
  if (info.leftShipperAt || info.arrivedReceiverAt || info.deliveredAt || !freshPing(info, now)) return false;
  if (!info.arrivedShipperAt && !load?.paramountTracking?.gpsArrivedAt) return false;
  const miles = milesBetween(info.truckPoint, info.pickupPoint);
  return miles !== null && miles > LEFT_GPS_MILES;
}
export function getGpsStopNote(kind, info = {}) {
  if (info.deliveredAt || (kind === 'departed' && info.arrivedReceiverAt)) return '';
  if (kind === 'departed' && !info.leftShipperAt) return `No check-out from the driver in Clarity; the truck's GPS has it ${milesBetween(info.truckPoint, info.pickupPoint)?.toFixed(0) ?? 'some'} mi from the shipper. Send if it is loaded.`;
  if (kind === 'arrivedDelivery' && !info.arrivedReceiverAt) return `No check-in from the driver at the receiver in Clarity; the truck's GPS is ${milesBetween(info.truckPoint, info.deliveryPoint)?.toFixed(1) ?? 'near'} mi from it. Send if the driver is there.`;
  return '';
}

// On the draft of an "arrived" email made from the GPS alone: why it waits.
export function getGpsArrivalNote(info = {}) {
  if (info.arrivedShipperAt) return '';
  const miles = milesBetween(info.truckPoint, info.pickupPoint);
  const asOf = info.lastLocationAt ? ` (as of ${formatParamountTime(info.lastLocationAt, info.pickupTimezone)})` : '';
  return `No check-in from the driver in Clarity. The truck's GPS is ${miles === null ? 'near' : `${miles.toFixed(1)} mi from`} the shipper${info.pickupCity ? ` in ${info.pickupCity}` : ''}${asOf}. Send if the driver is there.`;
}

// An email that waits for Send however many were approved before: "arrived at the shipper" without
// that GPS confirmation, and AMERICO's "is the load still available?".
export function mustAskBeforeSending(kind, info = {}) {
  return paramountAlwaysAskKinds.has(kind) && !(kind === 'arrived' && isArrivalConfirmedByGps(info));
}

// ---------- Delivered ----------
// Clarity marks the delivery stop complete when the driver checks in at the receiver
// (deliveredAt 'done', no time), the same way as at the shipper. Review 2026-12-08: 17 of 26
// "delivered" emails, and the driver's "thank you for delivering, send the POD", went out within
// 23 minutes of check-in with the truck still at the receiver; the two real delivery times on
// record came 2 and 4 hours after check-in. Clarity also stops reporting the truck's GPS there,
// so nothing shows it leaving. A load is delivered only once something confirms it:
//   - Clarity has a delivery time, or a delivered status and the receiver check-in
//   - the driver's paperwork came in after he reached the receiver (a file from before that, such
//     as the BOL at pickup, doesn't count)
//   - Landstar paid it, the stage was set to Delivered, the driver reported it, or Daniel sent
//     the delivered email
// Until then the load is At Delivery and the customer gets "arrived at the receiver". After
// DELIVERY_ASK_HOURS there with no confirmation the delivered email is drafted and waits for
// Daniel's Send; "Don't send" (not unloaded yet) asks again DELIVERY_ASK_AGAIN_HOURS later.
export const DELIVERY_ASK_HOURS = 3;

export const DELIVERY_ASK_AGAIN_HOURS = 2;

// At the receiver: Clarity has the check-in, or shows the delivery stop done. Not there yet: no
// check-in, the truck's GPS far from the receiver, and Clarity still estimating its arrival
// later than that ping (seen 2026-12-02: "delivered" 45 miles and 50 minutes out). Far away with
// no estimate left counts as Clarity says; the 10-mile rule then asks Daniel about it.
export function hasReachedReceiver(tracking = {}) {
  if (tracking?.arrivedReceiverAt) return true;
  if (!tracking?.deliveredAt) return false;
  const miles = milesBetween(tracking.truckPoint, tracking.deliveryPoint);
  if (miles === null || miles <= NEAR_STOP_HOLD_MILES) return true;
  const eta = Date.parse(tracking.deliveryEta);
  return !(Number.isFinite(eta) && eta > (Date.parse(tracking.lastLocationAt) || 0));
}

// Checked in at the receiver, the stop marked done, and the truck's GPS now well away from it: unloaded
// and gone. Daniel 2026-12-14 ("Tracking fixes"): three loads sat "At Delivery" for days because Clarity
// gave no delivery time and nobody pressed Send on "is it unloaded?". Needs a real check-in time, so a
// stop marked done while the truck is still on its way (12/02) never counts.
export const LEFT_RECEIVER_MIN_MINUTES = 30;
export function hasLeftReceiver(tracking = {}) {
  if (!tracking?.deliveredAt) return false;
  const arrived = Date.parse(tracking.arrivedReceiverAt);
  const ping = Date.parse(tracking.lastLocationAt);
  if (!Number.isFinite(arrived) || !Number.isFinite(ping) || ping - arrived < LEFT_RECEIVER_MIN_MINUTES * 60000) return false;
  const miles = milesBetween(tracking.truckPoint, tracking.deliveryPoint);
  return miles !== null && miles > NEAR_STOP_HOLD_MILES;
}

// When the truck got to the receiver: Clarity's check-in, else when the TMS first saw the stop done.
function atReceiverSince(load, tracking = {}) {
  return [tracking.arrivedReceiverAt, tracking.deliveryDoneSeenAt, load?.paramountTracking?.deliveryDoneSeenAt]
    .map(time => Date.parse(time)).find(Number.isFinite) ?? null;
}

export function isDeliveryConfirmed(load, tracking = load?.paramountTracking || {}) {
  const saved = load?.paramountTracking || {};
  if ((load?.trackingStage || '') === 'Delivered' || saved.deliveryConfirmedAt || tracking.deliveryConfirmedAt) return true;
  if (!tracking.deliveredAt) return false;
  if (isTime(tracking.deliveredAt) || load?.settlementPaid) return true;
  if (tracking.deliveredStatus && tracking.arrivedReceiverAt) return true;
  if (hasLeftReceiver(tracking)) return true;
  const since = atReceiverSince(load, tracking);
  return since !== null && Date.parse(load?.paperworkReceivedAt) >= since;
}

// The delivery appointment's start: Clarity's (in the receiver's own time zone) when it is the
// same appointment as the load's, else the load's (read in this computer's time zone).
function deliveryWindowStart(load, tracking = {}) {
  const typed = parseScheduleStart(load?.deliveryTime);
  const clarity = Date.parse(tracking.deliveryScheduled);
  if (Number.isFinite(clarity) && (!Number.isFinite(typed) || Math.abs(clarity - typed) <= 12 * 3600000)) return clarity;
  return typed;
}

// At the receiver long enough that the truck is very likely unloaded, with nothing confirming it.
export function isDeliveryConfirmationOverdue(load, tracking = {}, now = Date.now()) {
  if (!tracking?.deliveredAt || !hasReachedReceiver(tracking) || isDeliveryConfirmed(load, tracking)) return false;
  if (toTime(load?.paramountTracking?.deliveryAskAfter) > now) return false;
  const since = atReceiverSince(load, tracking);
  if (since === null) return false;
  const windowStart = deliveryWindowStart(load, tracking);
  return now - Math.max(since, Number.isFinite(windowStart) ? windowStart : since) >= DELIVERY_ASK_HOURS * 3600000;
}

export function getUnloadedWarning(info = {}, load = null) {
  if (!info.deliveredAt || isDeliveryConfirmed(load, info)) return '';
  const checkedIn = formatParamountTime(info.arrivedReceiverAt, info.deliveryTimezone);
  return `Clarity marked the delivery done at check-in${checkedIn ? ` (${checkedIn})` : ''} and has no delivery time. Is the truck unloaded?`;
}

// Marks the load delivered: the stage, and when it was confirmed.
export function confirmDelivered(load, at = new Date().toISOString()) {
  const tracking = load.paramountTracking || {};
  return { ...load, trackingStage: 'Delivered', paramountTracking: { ...tracking, deliveryConfirmedAt: tracking.deliveryConfirmedAt || at } };
}

// "Don't send" on the "is the truck unloaded?" draft: not yet, ask again later.
export function snoozeDeliveryQuestion(load, now = Date.now()) {
  const line = 'Delivered email not sent: not unloaded yet (asking again later)';
  return {
    ...load,
    paramountTracking: { ...(load.paramountTracking || {}), deliveryAskAfter: new Date(now + DELIVERY_ASK_AGAIN_HOURS * 3600000).toISOString() },
    notes: load.notes ? `${load.notes}\n${line}` : line
  };
}

// Every reason a check-in / check-out email must wait for Daniel's Send. load: the booked load,
// for the delivered email (its paperwork and stage can confirm a delivery Clarity has no time for).
export function getTrackingEmailWarning(kind, info = {}, load = null) {
  return [
    kind === 'departed' ? getLoadedTimeWarning(info) : '', kind === 'delivered' ? getUnloadedWarning(info, load) : '',
    kind === 'arrived' ? getGpsArrivalNote(info) : '',
    getGpsStopNote(kind, info),
    getNearStopWarning(kind, info)
  ].filter(Boolean).join(' ');
}

// The customer updates in the order they happen.
export const trackingEmailOrder = ['initial', 'pickupEta', 'arrived', 'departed', 'arrivedDelivery', 'delivered'];

// A drafted update is out of date once it is settled on the load (sent, skipped, or covered by a
// later one), or a later update is due or went out: it must not be sent any more. Review
// 2026-12-08: an "arrived at the shipper" draft was sent 22 minutes after "left the shipper".
// due / info: what getDueParamountEmails says now, and the Clarity result it was asked with. The
// "is the truck unloaded?" delivered draft is only a question: it replaces nothing.
export function isTrackingDraftStale(load, kind, due = [], info = load?.paramountTracking || {}) {
  const position = trackingEmailOrder.indexOf(kind);
  if (position < 0) return false;
  const sent = load?.paramountTracking?.emails || {};
  if (sent[kind]) return true;
  // The POD already went to the customer: no status email after it (12/15, COOLM 66053726).
  if (load?.paperworkSentAt) return true;
  const replacing = due.filter(later => later !== 'delivered' || isDeliveryConfirmed(load, info));
  return trackingEmailOrder.slice(position + 1).some(later => replacing.includes(later) || (sent[later] && !sent[later].skipped));
}

// Daily location update to the customer while the load is rolling (rule 2026-11-07).
export const LOCATION_EMAIL_HOUR = 9;

// Morning-of-pickup email confirming the driver's ETA to the shipper (rule 2026-11-13).
export const PICKUP_ETA_EMAIL_HOUR = 7;

export const paramountEmailKinds = ['initial', 'arrived', 'departed'];

export const paramountSignatureName = 'Daniel Gomez';

export function isParamountTrackingCustomer(name) {
  return paramountTrackingCustomers.has(accountKey(normalizeCustomerName(name)));
}

// A booked load is tracked in Clarity until it is delivered. Loads booked days ahead of pickup and
// loads still rolling days after booking stay on the list; only a load whose latest date (booked,
// pickup or delivery) is over TRACKING_WATCH_DAYS old drops off, so a load never marked delivered
// doesn't stay forever.
// A load Clarity never found (no freight bill) 3 days after its pickup is not looked for any more
// (Daniel 2026-12-10: SNB #24831417 was looked for every few minutes for 6 days); it shows on the
// Today panel's "Can't track" list instead (src/app/trackingGaps.js).
export const NEVER_FOUND_STOP_DAYS = 3;
// An approved carrier's load (not a Landstar BCO truck): its truck # can be anything ("520", "7"), so
// it is followed by its freight bill (Daniel 2026-12-12).
export const isCarrierCapacity = load => load?.capacityType === 'carrier' || Boolean(String(load?.carrierMc || '').replace(/\D/g, ''));
export function isTrackedBookedLoad(load, now = Date.now()) {
  const carrierBill = isCarrierCapacity(load) && /^\d{5,}$/.test(String(load.paramountTracking?.freightBill || ''));
  if (load.status !== 'BOOKED' || (!String(load.truck || '').trim() && !carrierBill) || load.trackingStage === 'Delivered') return false;
  const pickupStart = parseScheduleStart(load.pickupTime);
  if (!load.paramountTracking?.freightBill && Number.isFinite(pickupStart) && now - pickupStart > NEVER_FOUND_STOP_DAYS * 86400000) return false;
  const latest = Math.max(...[Date.parse(load.bookedAt), parseScheduleStart(load.pickupTime), parseScheduleStart(load.deliveryTime)]
    .filter(Number.isFinite));
  return !Number.isFinite(latest) || now - latest < TRACKING_WATCH_DAYS * 86400000;
}

// One Clarity watch entry; the freight bill already found lets the bot open it directly when the
// truck no longer shows in Clarity's freight list.
// pickupAt lets the bot skip another shipment of the same truck days away from this pickup, and a
// freight bill saved from such a shipment (before that check) isn't handed back.
// A saved freight bill picking up in another city than the load is another load's (12/16: Para 2298550 Colquitt took the
// Spartanburg load's 7742381, same truck): not handed back, and not used for MercuryGate.
export function trackedCityMismatch(load, tracking = load?.paramountTracking) {
  const saved = String(tracking?.pickupCity || '').split(',')[0].trim().toLowerCase();
  const ours = String(load?.origCity || '').trim().toLowerCase();
  return Boolean(saved && ours && saved !== ours);
}
export const trackingWatchEntry = (customer, load, billTo) => {
  const pickupAt = parseScheduleStart(load.pickupTime);
  const savedBill = load.paramountTracking?.freightBill && isTrackingForLoad(load, load.paramountTracking) && !trackedCityMismatch(load);
  return {
    key: `${customer}|${load.id}`, customer, loadId: String(load.id), truck: isCarrierCapacity(load) ? '' : String(load.truck || '').trim(),
    pickupCity: load.origCity || '', pickupState: load.origSt || '', billTo,
    ...(Number.isFinite(pickupAt) ? { pickupAt: new Date(pickupAt).toISOString() } : {}),
    ...(savedBill || (isCarrierCapacity(load) && load.paramountTracking?.freightBill) ? { freightBill: String(load.paramountTracking.freightBill) } : {})
  };
};

// Every booked approved-carrier load without a freight bill, matched to the bills: first by the Landstar
// load number in the PDF; then, for a bill whose PDF has none (a revised rate confirmation), by pickup
// city, state and day when exactly one such load is left (12/12). -> [{ customer, loadId, freightBill }]
const dayOfText = text => {
  const match = String(text || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/);
  return match ? `${match[1].padStart(2, '0')}/${match[2].padStart(2, '0')}/${match[3].length === 2 ? `20${match[3]}` : match[3]}` : '';
};
export function matchCarrierBills(entries = [], bills = []) {
  const open = entries.filter(({ load }) => load?.status === 'BOOKED' && isCarrierCapacity(load) && !load.paramountTracking?.freightBill);
  const out = [];
  const usedBills = new Set();
  const usedLoads = new Set();
  for (const { customer, load } of open) {
    const bill = carrierFreightBill(load, bills);
    if (!bill || usedBills.has(bill)) continue;
    out.push({ customer, loadId: String(load.id), freightBill: bill });
    usedBills.add(bill);
    usedLoads.add(`${customer}|${load.id}`);
  }
  const known = new Set((bills || []).filter(bill => bill.loadNumber).map(bill => String(bill.freightBill)));
  for (const bill of bills || []) {
    if (bill.loadNumber || known.has(String(bill.freightBill)) || usedBills.has(String(bill.freightBill)) || !bill.city || !bill.pickupDate) continue;
    const city = String(bill.city).toUpperCase().replace(/[^A-Z]/g, '');
    const fits = open.filter(({ customer, load }) => !usedLoads.has(`${customer}|${load.id}`)
      && String(load.origCity || '').toUpperCase().replace(/[^A-Z]/g, '') === city
      && String(load.origSt || '').toUpperCase() === String(bill.state || '').toUpperCase()
      && dayOfText(load.pickupTime) === bill.pickupDate);
    if (fits.length !== 1) continue;
    const [{ customer, load }] = fits;
    out.push({ customer, loadId: String(load.id), freightBill: String(bill.freightBill) });
    usedBills.add(String(bill.freightBill));
    usedLoads.add(`${customer}|${load.id}`);
  }
  return out;
}

// The freight bill of a booked approved-carrier load, from Landstar's Carrier Rate Confirmation emails
// (bills: [{ freightBill, loadNumber }] from the TMS server): matched by the Landstar load number.
export function carrierFreightBill(load, bills = []) {
  if (!isCarrierCapacity(load) || load?.paramountTracking?.freightBill) return '';
  const numbers = new Set([load.landstarLoadId, load.landstarAssignment?.landstarLoadId].map(value => String(value || '').replace(/\D/g, '')).filter(Boolean));
  const match = (bills || []).filter(bill => numbers.has(String(bill.loadNumber || '')));
  return match.length === 1 ? String(match[0].freightBill) : '';
}

// Booked Paramount loads with a truck, not delivered yet.
export function getParamountWatchList(customerOrdersMap, now = Date.now()) {
  return Object.entries(customerOrdersMap || {})
    .filter(([customer]) => isParamountTrackingCustomer(customer))
    .flatMap(([customer, loads]) => (loads || [])
      .filter(load => isTrackedBookedLoad(load, now))
      .map(load => trackingWatchEntry(customer, load, 'paramount')));
}

// "11/06 at 08:00 CST" in the stop's own time zone.
export function formatParamountTime(iso, timeZone) {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return '';
  const options = { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, timeZoneName: 'short' };
  let parts;
  try {
    parts = new Intl.DateTimeFormat('en-US', { ...options, timeZone: timeZone || undefined }).formatToParts(new Date(at));
  } catch {
    parts = new Intl.DateTimeFormat('en-US', options).formatToParts(new Date(at));
  }
  const get = type => parts.find(part => part.type === type)?.value || '';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return `${get('month')}/${get('day')} at ${hour}:${get('minute')} ${get('timeZoneName')}`.trim();
}

export const titleCase = text => String(text || '').toLowerCase().replace(/\b[a-z]/g, letter => letter.toUpperCase());

// How a customer email names the load: "order 2295507". A load without a real order number
// (Coolmore's "45", a DAT number) is named with its lane, which is how the customer knows it:
// "load 45 (Blytheville, AR to Grapeland, TX)" (Daniel 2026-12-10, COOLM tracking).
export function orderReference(load) {
  const id = String(load?.id ?? '').trim();
  if (!/^(?:\d{1,3}(?:-ALT[A-Z]+)?|DAT-[A-Z0-9]+)$/i.test(id)) return `order ${id}`;
  const place = (city, state) => [titleCase(city), String(state || '').toUpperCase()].filter(Boolean).join(', ');
  const lane = [place(load?.origCity, load?.origSt), place(load?.destCity, load?.destSt)].filter(Boolean).join(' to ');
  const number = /^DAT-/i.test(id) ? '' : id.replace(/-ALT[A-Z]+$/i, '');
  if (!lane) return number ? `load ${number}` : 'your load';
  return number ? `load ${number} (${lane})` : `the ${lane} load`;
}

export function paramountSignature(phone) {
  return ['Best regards,', paramountSignatureName, 'Landstar', formatPhone(phone) || '484-575-6486'].join('\n');
}

// An ETA goes to a customer only when the driver confirmed it (Daniel 2026-12-14: "we're sending an email to
// customers with drivers' ETAs to receivers or to pick up without confirming with the drivers. If we don't
// have an ETA confirmed by the driver we don't send an ETA email. We could still send a location email").
// The pickup ETA was already only the load's Pickup ETA box. The delivery ETA came from Clarity (its own
// estimate, or just the appointment time): now it is only the load's Delivery ETA, which is the driver's
// answer (email or text) or what Daniel types after talking to him, and only while it is fresh: a time
// given more than DELIVERY_ETA_GOOD_HOURS ago is no longer sent.
export const DELIVERY_ETA_GOOD_HOURS = 18;
export function confirmedDeliveryEta(load, now = Date.now()) {
  const eta = cleanPickupEta(load?.deliveryEta);
  const at = Date.parse(load?.deliveryEtaAt || '');
  if (!eta || !Number.isFinite(at) || now - at > DELIVERY_ETA_GOOD_HOURS * 60 * 60 * 1000 || at - now > 5 * 60 * 1000) return '';
  return eta;
}
// The pickup ETA the same way (Daniel 2026-12-17: "I'm getting complaints of emails being sent with ETAs that are
// not confirmed by the drivers ... they should be for all customers"): the load's Pickup ETA box only counts
// while it is fresh, from the driver's reply or typed by Daniel within PICKUP_ETA_GOOD_HOURS. Before, a pickup
// ETA had no time stamp and stayed on the load for good, so one the driver gave days before (or one left from
// an earlier pickup) went to the customer as if he had just confirmed it. A box typed before this change has no
// time stamp and is not sent: the driver is asked again on pickup morning.
export const PICKUP_ETA_GOOD_HOURS = 24;
export function confirmedPickupEta(load, now = Date.now()) {
  const eta = cleanPickupEta(load?.pickupEta);
  const at = Date.parse(load?.pickupEtaAt || '');
  if (!eta || !Number.isFinite(at) || now - at > PICKUP_ETA_GOOD_HOURS * 60 * 60 * 1000 || at - now > 5 * 60 * 1000) return '';
  return eta;
}
// The day goes with every ETA a customer reads (Daniel 2026-12-17: "1:30 PM" alone, which day?). An ETA with
// a date in it ("12/18 at 6:00 PM") is kept; otherwise the day it was given, or the next day when the time is
// already more than an hour past then (a 6 AM ETA given at 9 PM is for tomorrow).
export function etaWithDay(eta, givenAt) {
  const text = String(eta || '').trim();
  const given = typeof givenAt === 'number' ? givenAt : Date.parse(givenAt || '');
  if (!text || /\b\d{1,2}\/\d{1,2}\b/.test(text) || !Number.isFinite(given)) return text;
  const match = text.match(/\b(\d{1,2}):(\d{2})\b/);
  if (!match) return text;
  const meridiem = (text.match(/\b(AM|PM)\b/i) || [])[1];
  // With AM/PM a 12-hour time; without, the 24-hour time from the box ("13:30").
  const hour = meridiem ? (Number(match[1]) % 12) + (meridiem.toUpperCase() === 'PM' ? 12 : 0) : Number(match[1]);
  const day = new Date(given);
  const givenMinutes = day.getHours() * 60 + day.getMinutes();
  if (hour * 60 + Number(match[2]) < givenMinutes - 60) day.setDate(day.getDate() + 1);
  return `${text} on ${day.getMonth() + 1}/${day.getDate()}`;
}
// A driver's answer that says "tomorrow" keeps that day on the ETA ("12/18 at 6:00 PM").
function withTomorrow(time, text, now) {
  if (!/\btomorrow\b/i.test(String(text || '').split(QUOTE_HEADER)[0]) || /\b\d{1,2}\/\d{1,2}\b/.test(time)) return time;
  const day = new Date(now);
  day.setDate(day.getDate() + 1);
  return `${day.getMonth() + 1}/${day.getDate()} at ${time}`;
}
// What a driver's ETA answer changes on the load: the Delivery ETA once loaded, else the Pickup ETA.
// text: the driver's own words, for "tomorrow".
export function driverEtaPatch(load, tracking = {}, eta, now = Date.now(), text = '') {
  const time = withTomorrow(cleanPickupEta(eta), text, now);
  if (!time) return {};
  const loaded = hasLeftShipper(tracking) || ['Loaded', 'In Transit', 'At Delivery'].includes(load?.trackingStage);
  return loaded ? { deliveryEta: time, deliveryEtaAt: new Date(now).toISOString() } : { pickupEta: time, pickupEtaAt: new Date(now).toISOString() };
}

// The email text for one update. info = the bot's Clarity result; greetingName from the thread.
export function buildParamountEmail(kind, load, info = {}, { greetingName = '', phone = '', now = Date.now() } = {}) {
  const order = orderReference(load);
  const hello = greetingName ? `Hi ${greetingName} and team,` : 'Hello team,';
  const driver = titleCase(info.driver || load.driver || '') || 'our driver';
  const pickupPlace = info.pickupCity || [titleCase(load.origCity), load.origSt].filter(Boolean).join(', ');
  const deliveryPlace = info.deliveryCity || [titleCase(load.destCity), load.destSt].filter(Boolean).join(', ');
  // Pickup ETA: only the load's Pickup ETA box (the driver's reply or what Daniel typed), never Clarity's
  // (often wrong), only the time in it, and only while fresh (confirmedPickupEta).
  const pickupEta = etaWithDay(confirmedPickupEta(load, now), load.pickupEtaAt);
  // Delivery ETA: only the driver's own (confirmedDeliveryEta), never Clarity's estimate or the appointment.
  const deliveryEta = etaWithDay(confirmedDeliveryEta(load, now), load.deliveryEtaAt);
  const link = info.trackingLink ? `\n\nHere is the live tracking link for this load, so you can follow the truck at any time:\n${info.trackingLink}` : '';
  const sign = `\n\n${paramountSignature(phone)}`;
  if (kind === 'initial') {
    const pickupTimes = isTime(info.leftShipperAt)
      ? ` (${info.arrivedShipperAt ? `checked in ${formatParamountTime(info.arrivedShipperAt, info.pickupTimezone)}, ` : ''}loaded and left ${formatParamountTime(info.leftShipperAt, info.pickupTimezone)})`
      : '';
    const status = hasLeftShipper(info)
      ? `Our driver, ${driver}, has already picked up in ${pickupPlace}${pickupTimes} and is on the way to ${deliveryPlace}${deliveryEta ? `. The driver told us they expect to arrive at delivery around ${deliveryEta}` : ''}.`
      : `Our driver, ${driver}, is scheduled to pick up in ${pickupPlace}${pickupEta ? `. The driver told us they expect to arrive at the shipper around ${pickupEta}` : ''}.`;
    return `${hello}\n\nThank you so much for trusting us with ${order}! We truly appreciate the business.${link}\n\n${status}\n\n`
      + 'We will keep you updated right here on this thread when the driver arrives at the shipper and once the truck is loaded and rolling. '
      + 'If you need anything at all, please don\'t hesitate to reach out. We\'re always happy to help.\n\nThank you again, and have a wonderful day!'
      + sign;
  }
  if (kind === 'pickupEta') {
    return `${hello}\n\nGood morning! Quick update on ${order}: ${driver} is picking up in ${pickupPlace} today`
      + `${pickupEta ? `, and the driver told us they expect to arrive at the shipper around ${pickupEta}` : ''}. `
      + 'We\'ll confirm as soon as the driver checks in at the shipper.'
      + `${info.trackingLink ? `\n\nLive tracking: ${info.trackingLink}` : ''}\n\nThank you!${sign}`;
  }
  if (kind === 'arrived') {
    return `${hello}\n\nQuick update on ${order}: ${driver} has arrived at the shipper in ${pickupPlace}`
      + `${info.arrivedShipperAt || load?.paramountTracking?.gpsArrivedAt ? ` (${formatParamountTime(info.arrivedShipperAt || load.paramountTracking.gpsArrivedAt, info.pickupTimezone)})` : ''}. `
      + 'We\'ll let you know as soon as the truck is loaded and on the way.'
      + `${info.trackingLink ? `\n\nLive tracking: ${info.trackingLink}` : ''}\n\nThank you!${sign}`;
  }
  if (kind === 'arrivedDelivery') {
    return `${hello}\n\nQuick update on ${order}: ${driver} has arrived at the receiver in ${deliveryPlace}`
      + `${info.arrivedReceiverAt ? ` (${formatParamountTime(info.arrivedReceiverAt, info.deliveryTimezone)})` : ''}. `
      + 'We\'ll let you know as soon as the truck is unloaded.'
      + `${info.trackingLink ? `\n\nLive tracking: ${info.trackingLink}` : ''}\n\nThank you!${sign}`;
  }
  if (kind === 'delivered') {
    const deliveredAt = formatParamountTime(info.deliveredAt, info.deliveryTimezone);
    return `${hello}\n\nGreat news on ${order}: the load has been delivered in ${deliveryPlace}`
      + `${deliveredAt ? ` (${deliveredAt})` : ''}. We'll send the signed POD as soon as we have it.`
      + `\n\nThank you so much for working with us, and please reach out if you need anything!${sign}`;
  }
  if (kind === 'location') {
    const where = String(info.lastLocation || '').trim();
    const when = info.lastLocationAt ? ` (as of ${formatParamountTime(info.lastLocationAt, info.deliveryTimezone || info.pickupTimezone)})` : '';
    return `${hello}\n\nDaily update on ${order}: the truck is in ${where}${when}, on the way to ${deliveryPlace}.`
      + `${deliveryEta ? ` The driver told us they expect to arrive at delivery around ${deliveryEta}.` : ''}`
      + `${info.trackingLink ? `\n\nLive tracking: ${info.trackingLink}` : ''}\n\nThank you!${sign}`;
  }
  return `${hello}\n\nGreat news on ${order}: the truck is loaded and has left the shipper in ${pickupPlace}`
    + `${isTime(info.leftShipperAt) ? ` (${formatParamountTime(info.leftShipperAt, info.pickupTimezone)})` : ''}, heading to ${deliveryPlace}.`
    + `${deliveryEta ? ` The driver told us they expect to arrive at delivery around ${deliveryEta}.` : ' We will send the delivery ETA as soon as the driver confirms it.'}`
    + `${info.trackingLink ? `\n\nLive tracking: ${info.trackingLink}` : ''}\n\nThank you for working with us, and please reach out if you need anything!${sign}`;
}

// "✉ Customer update" on a booked load (Daniel's request, 2026-11-24): an update Daniel sends
// himself, with the time he types, when Clarity is wrong (e.g. "loaded" but the driver isn't).
export const manualUpdateKinds = [
  ['departed', 'Loaded, left shipper'],
  ['arrived', 'Arrived at shipper'],
  ['arrivedDelivery', 'Arrived at receiver'],
  ['delivered', 'Delivered'],
  ['correction', 'Correction: not loaded yet'],
  ['custom', 'My own message']
];

export function buildManualUpdateEmail(kind, load, { time = '', phone = '' } = {}) {
  const order = orderReference(load);
  const driver = titleCase(load?.driver || '') || 'our driver';
  const pickupPlace = [titleCase(load?.origCity), load?.origSt].filter(Boolean).join(', ') || 'the shipper';
  const deliveryPlace = [titleCase(load?.destCity), load?.destSt].filter(Boolean).join(', ') || 'the receiver';
  const at = String(time || '').trim();
  const when = at ? ` (${at})` : '';
  const sign = `\n\n${paramountSignature(phone)}`;
  const body = {
    arrived: `Quick update on ${order}: ${driver} has arrived at the shipper in ${pickupPlace}${when}. We'll let you know as soon as the truck is loaded and on the way.`,
    departed: `Great news on ${order}: the truck is loaded and has left the shipper in ${pickupPlace}${when}, heading to ${deliveryPlace}.`,
    arrivedDelivery: `Quick update on ${order}: ${driver} has arrived at the receiver in ${deliveryPlace}${when}. We'll let you know as soon as the truck is unloaded.`,
    delivered: `Great news on ${order}: the load has been delivered in ${deliveryPlace}${when}. We'll send the signed POD as soon as we have it.`,
    correction: `Correction on ${order}: please disregard our earlier update. ${driver} has not loaded yet at the shipper in ${pickupPlace}`
      + `${at ? ` and is expected to be loaded by ${at}` : ''}. We'll confirm as soon as the truck is loaded and on the way.`,
    custom: `Quick update on ${order}: `
  }[kind] ?? `Quick update on ${order}: `;
  return `Hello team,\n\n${body}\n\nThank you!${sign}`;
}

// Which tracking emails are due for a load, given the bot's latest Clarity result.
// The first email needs the tracking link; once the truck has left the shipper, a
// not-yet-sent "arrived" email is skipped (the "left" one covers it).
export function getDueParamountEmails(load, rawInfo, now = Date.now()) {
  if (!rawInfo?.ok || !isTrackingForLoad(load, rawInfo)) return [];
  // Once the signed POD went to the customer, the load is done for them: no "delivered, we'll send the POD"
  // after it (Daniel 2026-12-15, COOLM 66053726: POD at 11:56 AM, then that email at 11:58 AM because the
  // driver's POD arrived before Clarity confirmed the delivery).
  if (load?.paperworkSentAt) return [];
  const info = cleanTrackingInfo(rawInfo);
  const sent = load.paramountTracking?.emails || {};
  const due = [];
  if (!sent.initial) {
    if (info.trackingLink) due.push('initial');
    return due;
  }
  if (!hasPickupDayStarted(load, now)) return [];
  // Delivered covers any update not sent yet, so it is the last email. It needs a confirmation
  // (isDeliveryConfirmed): Clarity marks the stop done when the driver only checks in.
  if (info.deliveredAt && isDeliveryConfirmed(load, info)) return sent.delivered ? [] : ['delivered'];
  // At the receiver: the check-in email (it settles the pickup ones). With nothing confirming
  // the delivery after DELIVERY_ASK_HOURS, the delivered email is drafted for Daniel's Send.
  if (hasReachedReceiver(info)) {
    const atReceiver = sent.arrivedDelivery ? [] : ['arrivedDelivery'];
    return !sent.delivered && isDeliveryConfirmationOverdue(load, info, now) ? [...atReceiver, 'delivered'] : atReceiver;
  }
  if (isAtReceiverByGps(load, info, now)) return sent.arrivedDelivery ? [] : ['arrivedDelivery'];
  if ((hasLeftShipper(info) || hasLeftShipperByGps(load, info, now)) && !sent.departed) return ['departed'];
  if (isDailyCustomerUpdateDue(load, info, now)) return ['location'];
  // Morning of pickup: confirm the driver's ETA to the shipper before the truck is there, only once
  // the driver confirmed (his ETA is in the load's Pickup ETA box, from his reply or typed by Daniel).
  // Daniel 2026-11-29: it asked to send while the driver never confirmed he was on his way.
  // At the shipper by GPS with no check-in (gpsArrivalTime): the same "arrived" email, waiting for Send.
  const gpsArrivedAt = gpsArrivalTime(load, info, now);
  if (!sent.pickupEta && !info.arrivedShipperAt && !info.leftShipperAt && !gpsArrivedAt && confirmedPickupEta(load, now)) {
    const pickupAt = parseScheduleStart(load.pickupTime);
    if (Number.isFinite(pickupAt) && sameLocalDay(pickupAt, now) && now >= atHourOf(now, PICKUP_ETA_EMAIL_HOUR)) due.push('pickupEta');
  }
  if ((info.arrivedShipperAt || gpsArrivedAt) && !sent.arrived && !hasLeftShipper(info)) due.push('arrived');
  return due;
}

export function isDailyCustomerUpdateDue(load, tracking, now = Date.now()) {
  if (!hasPickupDayStarted(load, now)) return false;
  // Rolling: picked up, and not at the receiver or delivered.
  if (load.status !== 'BOOKED' || isDeliveryConfirmed(load, tracking) || hasReachedReceiver(tracking)) return false;
  if (!hasLeftShipper(tracking) && !['Loaded', 'In Transit', 'At Delivery'].includes(load.trackingStage)) return false;
  if (!String(tracking.lastLocation || '').replace(/[\s,]/g, '')) return false;
  // The bot saves the check time as a number (toTime).
  const checkedAt = toTime(tracking.checkedAt);
  if (!Number.isFinite(checkedAt) || now < checkedAt || now - checkedAt > 30 * 60 * 1000) return false;
  const sent = load.paramountTracking?.emails || {};
  // A "left the shipper" email counts as today's update only when the truck actually left
  // today; a late one (bots were off that day) doesn't block today's location email.
  const departedAt = Date.parse(sent.departed?.at);
  const departedCoversToday = Number.isFinite(departedAt) && sameLocalDay(departedAt, now)
    && (!tracking.leftShipperAt || sameLocalDay(Date.parse(tracking.leftShipperAt), departedAt));
  return now >= atHourOf(now, LOCATION_EMAIL_HOUR)
    && !(sent.location?.at && sameLocalDay(Date.parse(sent.location.at), now))
    && !departedCoversToday;
}

// Records a sent (or skipped) email on the load, with a line in its notes.
export function markParamountEmail(load, kind, { at = new Date().toISOString(), skipped = false, customerName = 'Paramount' } = {}) {
  const tracking = load.paramountTracking || {};
  const emails = { ...(tracking.emails || {}), [kind]: { at, ...(skipped ? { skipped: true } : {}) } };
  // Sending "left the shipper" also settles the "arrived" email.
  if (kind === 'departed' && !emails.arrived) emails.arrived = { at, skipped: true };
  // Arrived at the receiver settles the pickup updates (a late "left the shipper" is out of date).
  if (kind === 'arrivedDelivery') {
    for (const earlier of ['arrived', 'departed']) emails[earlier] = emails[earlier] || { at, skipped: true };
  }
  // Delivered settles every earlier pickup / delivery update.
  if (kind === 'delivered') {
    for (const earlier of ['arrived', 'departed', 'arrivedDelivery']) emails[earlier] = emails[earlier] || { at, skipped: true };
  }
  if (kind === 'initial' && !skipped && hasLeftShipper(tracking)) {
    emails.arrived = emails.arrived || { at, skipped: true };
    emails.departed = emails.departed || { at, skipped: true };
  }
  const label = { initial: 'tracking link + pickup ETA', pickupEta: 'morning pickup ETA', arrived: 'arrived at shipper', departed: 'left shipper + delivery ETA', arrivedDelivery: 'arrived at receiver', delivered: 'delivered', location: 'daily location update' }[kind];
  const line = `${customerName} email ${skipped ? 'skipped' : 'sent'}: ${label}`;
  const marked = { ...load, paramountTracking: { ...tracking, emails }, notes: load.notes ? `${load.notes}\n${line}` : line };
  // The delivered email went out (Clarity confirmed it, or Daniel answered "is it unloaded?" with
  // Send, or wrote it himself): the load is delivered.
  return kind === 'delivered' && !skipped ? confirmDelivered(marked, at) : marked;
}

// Saves the bot's Clarity result on the load and moves its tracking stage forward.
export function applyParamountTrackingInfo(load, rawInfo) {
  // Another shipment of the same truck (pickup days away from this load's): not saved.
  if (!rawInfo?.ok || !isTrackingForLoad(load, rawInfo)) return load;
  const info = cleanTrackingInfo(rawInfo);
  const { key, customer, loadId, ok, at, ...rest } = info;
  const saved = load.paramountTracking || {};
  const next = { ...load, paramountTracking: { ...saved, ...rest, checkedAt: at || Date.now() } };
  const delivered = Boolean(info.deliveredAt) && isDeliveryConfirmed(next, info);
  // When the TMS first saw the delivery stop done with nothing confirming it (for "is it unloaded?").
  if (info.deliveredAt && !delivered && hasReachedReceiver(info) && !saved.deliveryDoneSeenAt) {
    next.paramountTracking.deliveryDoneSeenAt = new Date(toTime(at) || Date.now()).toISOString();
  }
  // First seen at the shipper by GPS with no check-in: remembered, for the "arrived" email and its time.
  if (!saved.gpsArrivedAt && isAtShipperByGps(next, info, toTime(at) || Date.now())) next.paramountTracking.gpsArrivedAt = info.lastLocationAt;
  const order = trackingStages.indexOf(load.trackingStage || 'Booked');
  const target = delivered ? 'Delivered' : hasReachedReceiver(info) ? 'At Delivery' : hasLeftShipper(info) ? 'Loaded'
    : info.arrivedShipperAt || info.leftShipperAt ? 'At Pickup' : null;
  if (target && trackingStages.indexOf(target) > order) next.trackingStage = target;
  return next;
}

export const DRIVER_EMAIL_HOUR = 7;

export const TRACKING_WATCH_DAYS = 10;

export const driverEmailLabels = {
  dispatch: 'Driver follow-up: tracking + confirmation + ETA',
  pickupMorning: 'Pickup day: good to go + ETA',
  pickedUp: 'Picked up: delivery ETA',
  deliveryMorning: 'Delivery day: good to go + ETA',
  pod: 'Delivered: send the POD',
  podReminder: 'Paperwork reminder (due within 48 hours)',
  trackingReminder: 'Reminder: start Trucker Tools tracking'
};

export const PAPERWORK_DUE_HOURS = 48;

export const PAPERWORK_REMINDER_DAYS = 7;
// When the load delivered: Clarity's delivery time, else when the stage was set to Delivered.
export function getDeliveredAt(load, tracking = load?.paramountTracking || {}) {
  const fromClarity = Date.parse(tracking.deliveredAt);
  if (Number.isFinite(fromClarity)) return fromClarity;
  // Clarity sometimes reports a finished delivery with no time (deliveredAt: 'done').
  if (!tracking.deliveredAt && (load?.trackingStage || '') !== 'Delivered') return null;
  const call = [...(Array.isArray(load?.checkCalls) ? load.checkCalls : [])].reverse().find(item => item.stage === 'Delivered');
  const at = Date.parse(call?.at);
  if (Number.isFinite(at)) return at;
  // Confirmed without a delivery time (Daniel's Send, the driver's report).
  const confirmedAt = Date.parse(tracking.deliveryConfirmedAt);
  if (Number.isFinite(confirmedAt)) return confirmedAt;
  // Delivered without any recorded time: when the TMS asked for the POD, else the
  // scheduled delivery - so the paperwork check still picks the load up.
  const podAt = Date.parse(load?.driverEmails?.pod?.at);
  if (Number.isFinite(podAt)) return podAt;
  const scheduled = parseScheduleStart(load?.deliveryTime);
  return Number.isFinite(scheduled) ? scheduled : null;
}

// The customer email thread a driver's POD is forwarded to (Paramount or RXO), or ''.
export function getPaperworkTarget(customer) {
  if (isParamountTrackingCustomer(customer)) return 'paramount';
  if (isRxoOwnSection(customer)) return 'rxo';
  if (isNtgAccount(customer)) return 'ntg';
  return isCoolmAccount(customer) ? 'coolm' : '';
}

export function getPaperworkSince(load, tracking = load.paramountTracking || {}) {
  const times = [getDeliveredAt(load, tracking), parseScheduleStart(load.deliveryTime), Date.parse(load.bookedAt)]
    .filter(time => Number.isFinite(time) && time > 0);
  return load.paperworkSince || new Date((times.length ? Math.min(...times) : Date.now()) - 86400000).toISOString();
}

// Every booked load with a truck for the bot to find in Clarity (Paramount, RXO, all others).
export function getTrackingWatchList(customerOrdersMap, now = Date.now()) {
  const entries = Object.entries(customerOrdersMap || {})
    .filter(([customer]) => !isParamountTrackingCustomer(customer) && !isRxoTrackingCustomer(customer))
    .flatMap(([customer, loads]) => (loads || [])
      .filter(load => isTrackedBookedLoad(load, now))
      .map(load => trackingWatchEntry(customer, load, 'any')));
  return [...getParamountWatchList(customerOrdersMap, now), ...getRxoWatchList(customerOrdersMap, now), ...entries].slice(0, 50);
}

export const atHourOf = (time, hour) => {
  const date = new Date(time);
  date.setHours(hour, 0, 0, 0);
  return date.getTime();
};

export const sameLocalDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

// Which driver email is due now (at most one), given the load and the bot's Clarity data.
export function getDueDriverEmails(load, tracking = {}, now = Date.now()) {
  if (load.status !== 'BOOKED' || !tracking.freightBill) return [];
  // An approved carrier is emailed on Landstar's Carrier Rate Confirmation thread by the TMS server
  // (POD follow-up), not on a BCO driver thread it does not have (12/12).
  if (isCarrierCapacity(load)) return [];
  const sent = load.driverEmails || {};
  const stage = load.trackingStage || 'Booked';
  // Delivered needs a confirmation (isDeliveryConfirmed): at check-in the truck is not unloaded,
  // and "thank you for delivering, send the POD" went out hours early (review 2026-12-08).
  const delivered = isDeliveryConfirmed(load, tracking);
  const atReceiver = !delivered && (stage === 'At Delivery' || hasReachedReceiver(tracking));
  const pickedUp = atReceiver || hasLeftShipper(tracking) || ['Loaded', 'In Transit'].includes(stage);
  if (!delivered && !pickedUp && !sent.dispatch && !sent.pickupMorning) return ['dispatch'];
  if (!hasPickupDayStarted(load, now)) return [];
  // Waiting to be unloaded: nothing to ask the driver by email.
  if (atReceiver) return [];
  if (delivered) {
    // Paperwork is in (Daniel 2026-12-07: drivers were asked again after sending it): received
    // by email, sent on to the customer, marked done, the driver wrote that it is sent (e.g. to
    // Landstar's app), or Landstar already paid the load (a paid load has its paperwork).
    if (load.paperworkReceivedAt || load.paperworkDone || load.paperworkSentAt || load.paperworkSaidSentAt || load.settlementPaid) return [];
    if (!sent.pod) return ['pod'];
    // No paperwork yet: one reminder each morning (not on the day the POD email went out),
    // for up to a week after delivery.
    const deliveredAt = getDeliveredAt(load, tracking) || Date.parse(sent.pod.at);
    if (now - deliveredAt > PAPERWORK_REMINDER_DAYS * 86400000) return [];
    const remindedToday = [sent.pod.at, sent.podReminder?.at].some(at => at && sameLocalDay(Date.parse(at), now));
    return now >= atHourOf(now, DRIVER_EMAIL_HOUR) && !remindedToday ? ['podReminder'] : [];
  }
  const morning = atHourOf(now, DRIVER_EMAIL_HOUR);
  if (pickedUp) {
    if (!sent.pickedUp) return ['pickedUp'];
    const deliveryAt = parseScheduleStart(load.deliveryTime);
    const askedToday = Date.parse(sent.pickedUp.at) >= morning;
    if (deliveryAt && sameLocalDay(deliveryAt, now) && now >= morning && !sent.deliveryMorning && !askedToday) return ['deliveryMorning'];
    return [];
  }
  const pickupAt = parseScheduleStart(load.pickupTime);
  // Booked after 7 AM on pickup day, or the dispatch email went out this morning: no morning check.
  const bookedBefore = !Date.parse(load.bookedAt) || Date.parse(load.bookedAt) < morning;
  const dispatchedToday = sent.dispatch && Date.parse(sent.dispatch.at) >= morning;
  if (pickupAt && sameLocalDay(pickupAt, now) && now >= morning && !sent.pickupMorning && bookedBefore && !dispatchedToday) return ['pickupMorning'];
  return [];
}

// The tracking app each customer uses: RXO = MacroPoint, Paramount = Trucker Tools.
export function getTrackingAppName(customer) {
  if (isRxoOwnSection(customer)) return 'MacroPoint';
  if (isParamountTrackingCustomer(customer)) return 'Trucker Tools';
  return '';
}

// Very visible at the top of every driver email until delivery.
export function trackingAppNotice(customer) {
  const app = getTrackingAppName(customer);
  const name = app ? `the ${app.toUpperCase()} tracking app` : 'your tracking app';
  return `*** IMPORTANT: PLEASE TURN ON ${name.toUpperCase()} ON THE DAY OF PICKUP ***\n`
    + `Keep ${app || 'it'} on and tracking for the ENTIRE trip, from pickup to delivery. The customer charges back if tracking is not used.\n\n`;
}

export function buildDriverEmail(kind, load, tracking = {}, { phone = '', customer = '', uploadLink = '' } = {}) {
  const first = titleCase(String(load.driver || '').trim().split(/\s+/)[0] || '');
  const notice = kind === 'pod' || kind === 'podReminder' ? '' : trackingAppNotice(customer);
  const hello = `${first ? `Hi ${first},` : 'Hi,'}\n\n${notice}`.trimEnd();
  const bill = tracking.freightBill ? `load ${tracking.freightBill}` : `load #${load.id}`;
  const pickupPlace = tracking.pickupCity || [titleCase(load.origCity), load.origSt].filter(Boolean).join(', ');
  const deliveryPlace = tracking.deliveryCity || [titleCase(load.destCity), load.destSt].filter(Boolean).join(', ');
  const appt = value => (String(value || '').trim() ? ` (appointment ${String(value).trim()})` : '');
  const sign = `\n\nThank you!\n\n${paramountSignature(phone)}`;
  if (kind === 'dispatch') {
    return `${hello}\n\nThank you for taking ${bill}! Pickup is in ${pickupPlace}${appt(load.pickupTime)} and delivery is in ${deliveryPlace}${appt(load.deliveryTime)}.\n\n`
      + `Please reply to confirm you received the load details and attached documents, and that you will use ${getTrackingAppName(customer) || 'your tracking app'} from pickup day through delivery. Let me know your ETA to the shipper.` + sign;
  }
  if (kind === 'pickupMorning') {
    return `Good morning ${first || ''}`.trim() + `!\n\n${notice}Just checking in on ${bill}, picking up today in ${pickupPlace}${appt(load.pickupTime)}. `
      + 'Are you good to go for pickup? What is your ETA to the shipper?' + sign;
  }
  if (kind === 'trackingReminder') {
    return `${hello}\n\nReminder: Trucker Tools has not confirmed tracking for ${bill} yet (customer load #${load.id}). `
      + 'Please open the Trucker Tools app and start tracking for this load on the day of pickup. '
      + 'If you did not get the Trucker Tools link, or the app is giving you trouble, please reply and let me know right away.' + sign;
  }
  if (kind === 'pickedUp') {
    return `${hello}\n\nThank you for picking up ${bill} in ${pickupPlace}! What is your ETA for delivery in ${deliveryPlace}${appt(load.deliveryTime)}?` + sign;
  }
  if (kind === 'deliveryMorning') {
    return `Good morning ${first || ''}`.trim() + `!\n\n${notice}${bill.charAt(0).toUpperCase()}${bill.slice(1)} delivers today in ${deliveryPlace}${appt(load.deliveryTime)}. `
      + 'Are you good for delivery? What is your ETA?' + sign;
  }
  const chargeBack = `The paperwork must be sent within ${PAPERWORK_DUE_HOURS} hours of delivery, or the customer can charge back.`;
  // 📎 The load's own upload page (12/14): pictures straight from the phone, no email needed.
  const byLink = uploadLink ? `\n\nThe fastest way: open this link on your phone, take a picture of each page and tap Send:\n${uploadLink}\n\nOr reply` : '';
  if (kind === 'podReminder') {
    return `${hello}\n\nReminder: I still need the signed POD / paperwork for ${bill} delivered in ${deliveryPlace}. ${chargeBack}`
      + (byLink ? `${byLink} to this email today with a clear photo or scan of it.` : ' Please reply to this email today with a clear photo or scan of it.') + sign;
  }
  if (!byLink) {
    return `${hello}\n\nThank you for delivering ${bill} in ${deliveryPlace}! Please send the signed POD as soon as you can. `
      + `Just reply to this email with a clear photo or scan of it. ${chargeBack}` + sign;
  }
  return `${hello}\n\nThank you for delivering ${bill} in ${deliveryPlace}! Please send the signed POD as soon as you can. ${chargeBack}`
    + `${byLink} to this email with a clear photo or scan of it.` + sign;
}

// The customer email that goes with the driver's POD files (reply-all on their tracking thread).
export function buildPaperworkEmail(load, tracking = {}, { greetingName = '', phone = '' } = {}) {
  const hello = greetingName ? `Hi ${greetingName},` : 'Hi,';
  const place = tracking.deliveryCity || [titleCase(load.destCity), load.destSt].filter(Boolean).join(', ');
  const order = orderReference(load).replace(/^order /, 'order #');
  return `${hello}\n\nAttached is the signed POD / paperwork for ${order}${place ? `, delivered in ${place}` : ''}. `
    + `Please let me know if you need anything else.\n\nThank you!\n\n${paramountSignature(phone)}`;
}

// Records a sent (or skipped) driver email on the load, with a line in its notes.
export function markDriverEmail(load, kind, { at = new Date().toISOString(), skipped = false } = {}) {
  const line = `Driver email ${skipped ? 'skipped' : 'sent'}: ${driverEmailLabels[kind] || kind}`;
  return {
    ...load,
    driverEmails: {
      ...(load.driverEmails || {}),
      [kind]: {
        at, ...(skipped ? { skipped: true } : {}),
        // Tracking reminders repeat: count every one (sent or skipped) so they stay spaced out.
        ...(kind === 'trackingReminder' ? { count: (load.driverEmails?.trackingReminder?.count || 0) + 1 } : {})
      }
    },
    notes: load.notes ? `${load.notes}\n${line}` : line
  };
}

// ---------- Trucker Tools tracking confirmation (Paramount) ----------
// noreply@truckertools.com emails "Load Track has been started - Load Number: <order #>" once
// the driver starts tracking. Until it comes, the driver gets a reminder in the BCO thread:
// the first one 45 minutes after the first driver email, then every 90 minutes, only between
// 7 AM and 9 PM, only from 24 hours before pickup until delivery, at most 6 reminders.
export const TRACKING_REMINDER_FIRST_MINUTES = 45;

export const TRACKING_REMINDER_EVERY_MINUTES = 90;

export const TRACKING_REMINDER_START_HOUR = 7;

export const TRACKING_REMINDER_END_HOUR = 21;

export const TRACKING_REMINDER_MAX = 6;

// The time of the Trucker Tools "tracking started" email for this load (same load number), or ''.
export function findTruckerToolsStart(load, starts) {
  const id = String(load?.id || '').trim();
  if (!id) return '';
  return (starts || []).filter(item => String(item.loadNumber) === id).map(item => item.at).sort()[0] || '';
}

export function markTrackingStarted(load, at, { byHand = false } = {}) {
  const line = byHand ? 'Trucker Tools tracking marked started by hand' : `Trucker Tools tracking started ${formatCheckTime(at)} (email from Trucker Tools)`;
  return { ...load, trackingStartedAt: at, ...(byHand ? { trackingStartedByHand: true } : {}), notes: load.notes ? `${load.notes}\n${line}` : line };
}

// True when a "please start Trucker Tools" reminder should go to the driver now.
export function isTrackingReminderDue(load, customer, tracking = {}, now = Date.now()) {
  if (!hasPickupDayStarted(load, now)) return false;
  if (!isParamountTrackingCustomer(customer) || load.status !== 'BOOKED' || !tracking.freightBill || load.trackingStartedAt) return false;
  if (tracking.deliveredAt || load.trackingStage === 'Delivered') return false;
  const sent = load.driverEmails || {};
  // Waits for the first driver email (the one that asks to turn the app on).
  const first = Object.entries(sent)
    .filter(([kind, item]) => kind !== 'trackingReminder' && !item?.skipped && Date.parse(item?.at))
    .map(([, item]) => Date.parse(item.at)).sort((a, b) => a - b)[0];
  if (!first) return false;
  const hour = new Date(now).getHours();
  if (hour < TRACKING_REMINDER_START_HOUR || hour >= TRACKING_REMINDER_END_HOUR) return false;
  const pickupAt = parseScheduleStart(load.pickupTime);
  if (pickupAt && now < atHourOf(pickupAt, 0)) return false;
  const reminder = sent.trackingReminder;
  if ((reminder?.count || 0) >= TRACKING_REMINDER_MAX) return false;
  const last = Math.max(first, Date.parse(reminder?.at) || 0);
  const wait = reminder ? TRACKING_REMINDER_EVERY_MINUTES : TRACKING_REMINDER_FIRST_MINUTES;
  return now - last >= wait * 60000;
}

// The tracking line on a Paramount load's card, or null for other customers.
export function getTruckerToolsStatus(load, customer, now = Date.now()) {
  if (!isParamountTrackingCustomer(customer)) return null;
  if (!hasPickupDayStarted(load, now)) return null;
  if (load.trackingStartedAt) {
    return { level: 'ok', text: `Tracking started ${formatCheckTime(load.trackingStartedAt)}${load.trackingStartedByHand ? ' (marked by hand)' : ''}` };
  }
  if (load.trackingStage === 'Delivered') return null;
  const count = load.driverEmails?.trackingReminder?.count || 0;
  if (count >= TRACKING_REMINDER_MAX) return { level: 'late', text: `No Trucker Tools tracking yet · ${count} reminders sent · call the driver` };
  return { level: 'waiting', text: `Waiting for Trucker Tools tracking${count ? ` · reminder ${count} sent ${formatCheckTime(load.driverEmails.trackingReminder.at)}` : ''}` };
}

// ---------- Driver ETA -> Paramount ----------
export function getPendingDriverStatusReply(load, replies, now = Date.now()) {
  if (!hasPickupDayStarted(load, now)) return null;
  const latest = (replies || []).filter(reply => ['arrived', 'loaded', 'departed', 'delivered'].includes(reply.status)
    && Date.parse(reply.at) <= now && now - Date.parse(reply.at) <= 24 * 3600000)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
  if (!latest || (load.customerStatusReplyIds || []).includes(latest.id)) return null;
  if (Date.parse(latest.at) <= Date.parse(load.customerStatusReportedAt)) return null;
  return latest;
}

// A driver's reply like "ETA 11 to 11:30 AM" or "I'll be there at 1130": the ETA, or ''.
// Only the driver's own words count (the quoted email below "On ... wrote:" is cut off), and a
// time needs AM/PM or the word ETA next to it, so dates and appointment windows aren't taken.
// Daniel 2026-12-17 ("complaints of emails being sent with ETAs that are not confirmed by the drivers"):
//  - the TMS reads Gmail's snippet, where the quote header is cut before "wrote:" ("Loaded on my way On Thu,
//    Dec 17, 2026, 9:48 AM <sender> <..."), so the time of Daniel's own quoted email went to a customer as
//    "our driver confirmed an ETA of 9:48 AM". The header is now cut at "On <date>" too.
//  - "Departure time 7:23am" / "Arrived at shipper 8:54am" are times something already happened, not ETAs,
//    but one went to a customer as a confirmed ETA. A time right after such words is skipped, and
//    a longer reply needs ETA words (ETA, arrive, be there, should be, around, by ...) for any time to count.
const QUOTE_HEADER = /\bOn\b[^\n]{0,160}?\bwrote:|\bOn\s+(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4}|\bOn\s+(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+)?\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+\d{4}|\bOn\s+\d{1,2}\/\d{1,2}\/\d{2,4}|-{2,}\s*Original Message|\bFrom:\s|Sent from my|Get Outlook for/i;
const ETA_WORDS = /\b(?:eta|e\.t\.a|arriv(?:e|ing|al)|be there|get there|be at|should be|will be|i'?ll be|i will|by|around|about|approx(?:imately)?|expect(?:ed|ing)?)\b/i;
const DONE_WORDS = /\b(?:arrived|departed|departure|left|leaving|loaded|unloaded|delivered|empty|picked up|check(?:ed)?[\s-]*(?:in|out)|in at|out at|out time|in time)\b[^.!?\n]{0,25}$/i;
export function findDriverEta(text) {
  const own = String(text || '').split(QUOTE_HEADER)[0];
  // ETA words, or a short answer that is just the time ("11:00 to 11:30 am" to "What is your ETA?").
  if (!ETA_WORDS.test(own) && own.trim().length > 40) return '';
  const ampm = value => String(value || '').toUpperCase().replace(/\./g, '');
  const time = (hour, minute) => `${Number(hour)}:${minute || '00'}`;
  // The first time that is not a time something already happened ("Arrived 8:54am, ETA to the receiver 2 PM").
  const firstUndone = (pattern, ok) => {
    for (const match of own.matchAll(new RegExp(pattern.source, 'gi'))) {
      if (ok(match) && !DONE_WORDS.test(own.slice(Math.max(0, match.index - 40), match.index))) return match;
    }
    return null;
  };
  const range = firstUndone(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\s*(?:-|–|to|and)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/, m => Number(m[1]) <= 12 && Number(m[4]) <= 12);
  if (range) {
    const first = `${time(range[1], range[2])}${range[3] && ampm(range[3]) !== ampm(range[6]) ? ` ${ampm(range[3])}` : ''}`;
    return `${first} to ${time(range[4], range[5])} ${ampm(range[6])}`;
  }
  const single = firstUndone(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/, m => Number(m[1]) <= 12);
  if (single) return `${time(single[1], single[2])} ${ampm(single[3])}`;
  const military = firstUndone(/\beta\b[^\d\n]{0,15}(\d{1,2}):?(\d{2})\b/, m => Number(m[1]) <= 23 && Number(m[2]) <= 59);
  if (military) return `${String(military[1]).padStart(2, '0')}:${military[2]}`;
  return '';
}

// The Pickup ETA box holds whatever was typed or dictated ("ETA is 11:00 AM", "ETA to pick US
// 10:00 AM", "ETA for pickup is"), and it went into customer emails word for word (review
// 2026-12-08). A plain date / time ("11/06/2026 09:00", "1:30 PM") is kept as typed; from anything
// with words in it emails get only the time ("11:00 AM", "12/1 at 1:00 PM"), or nothing when it
// has no time.
export function cleanPickupEta(value) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const plain = text.replace(/(?<![a-z])(?:a\.?m\.?|p\.?m\.?|to|at)(?![a-z])/gi, '');
  if (/\d/.test(plain) && /^[\d/:.,\s-]+$/.test(plain)) return text;
  const date = text.match(/\b(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?(?=[\s,]|$)/);
  const rest = date ? text.replace(date[0], ' ') : text;
  const time = findDriverEta(/\beta\b/i.test(rest) ? rest : `ETA ${rest}`)
    || (/\bnoon\b/i.test(rest) ? '12:00 PM' : /\bmidnight\b/i.test(rest) ? '12:00 AM' : '');
  if (!time) return '';
  return date ? `${Number(date[1])}/${Number(date[2])} at ${time}` : time;
}

// The email to Paramount's thread with the ETA the driver gave (pickup, or delivery once loaded).
export function buildParamountEtaEmail(load, tracking = {}, eta, { greetingName = '', phone = '', now = Date.now() } = {}) {
  const hello = greetingName ? `Hi ${greetingName} and team,` : 'Hello team,';
  const loaded = hasLeftShipper(tracking) || ['Loaded', 'In Transit', 'At Delivery'].includes(load.trackingStage);
  const place = loaded
    ? tracking.deliveryCity || [titleCase(load.destCity), load.destSt].filter(Boolean).join(', ')
    : tracking.pickupCity || [titleCase(load.origCity), load.origSt].filter(Boolean).join(', ');
  const link = tracking.trackingLink ? `\n\nLive tracking: ${tracking.trackingLink}` : '';
  return `${hello}\n\nQuick update on ${orderReference(load)}: our driver told us they expect to arrive at the ${loaded ? 'receiver' : 'shipper'} in ${place} around ${etaWithDay(eta, now)}.`
    + `${link}\n\nWe'll keep you posted. Thank you!\n\n${paramountSignature(phone)}`;
}

// 🧾 RXO (Daniel 2026-12-14, "Yes, RXO first"): once the truck is on the load, its freight bill gets the
// Customer Reference Number = the RXO load number. Loads booked from RXO_REFERENCE_FROM on (older ones were
// done by hand), his own RXO sections, once per mode ('practice' first: the bot fills the form, takes a
// picture and cancels). -> { mode, key } or null. The switch: bot/automation-policy.json "rxoReference".
export const RXO_REFERENCE_FROM = Date.parse('2026-12-15T00:00:00Z');
// Para too (Daniel 2026-12-16: "you can now turn on the reference number and delivery address ... for PARA as well"): the same two
// steps and switches, for Para loads booked from 12/17 on (earlier ones were done by hand). The delivery comes from Para's rate
// confirmation (bot/ratecon.js), not RXO's.
// 7 PM Eastern 12/16 (was midnight 12/17: Daniel's Colquitt -> Spartanburg load 2298550, booked 8:45 PM, was skipped).
export const PARA_MERCURYGATE_FROM = Date.parse('2026-12-17T00:00:00Z');
// Every other customer of Daniel's own gets the Customer Reference Number too (Daniel 12/17 11:05 AM: "make every customer able
// to add reference number"; delivery and shipper stay Para + RXO until he sees them working). Loads booked from then on only.
export const ALL_MERCURYGATE_REFERENCE_FROM = Date.parse('2026-12-17T16:10:00Z');
// mode: bot/automation-policy.json rxoReference ("save" since 12/15 5 PM: loads that only had a practice run are saved too).
export function getDueRxoReference(load, tracking = {}, { isRxo = false, mode = 'off', from = RXO_REFERENCE_FROM } = {}) {
  if (!['practice', 'save'].includes(mode) || !isRxo) return null;
  if (load?.status !== 'BOOKED' || !/^\d{5,}$/.test(String(load.id)) || !/^\d{5,}$/.test(String(tracking.freightBill || (load.landstarAssignment?.ok ? load.landstarAssignment.landstarLoadId : '') || ''))) return null;
  if (!(Date.parse(load.bookedAt) >= from)) return null;
  const key = mode === 'save' ? 'reference' : 'referencePractice';
  return (load.mercurygate || {})[key] ? null : { mode, key };
}

// 🧾 RXO (Daniel 2026-12-15, his recording): the delivery stop in MercuryGate says "TBD" until the receiver's
// name, street address and appointment are typed in. The bot takes them from RXO's full rate confirmation,
// which RXO only sends once tracking is accepted: until then its answer is "waiting" and the load is asked
// about again RXO_DELIVERY_RETRY_MS later (mercurygate.deliveryWaitUntil). Same loads as the reference
// above, its own switch (bot/automation-policy.json "rxoDelivery"). -> { mode, key } or null.
export const RXO_DELIVERY_RETRY_MS = 60 * 60 * 1000;
export function getDueRxoDelivery(load, tracking = {}, { isRxo = false, mode = 'off', from = RXO_REFERENCE_FROM, now = Date.now() } = {}) {
  if (!getDueRxoReference({ ...load, mercurygate: {} }, tracking, { isRxo, mode, from })) return null;
  const done = load.mercurygate || {};
  if (Number(done.deliveryWaitUntil) > now) return null;
  const key = mode === 'save' ? 'delivery' : 'deliveryPractice';
  return done[key] ? null : { mode, key };
}

// The load after the bot answered "RXO's full rate confirmation is not out yet": asked again later.
export function rxoDeliveryWaiting(load, mode, now = Date.now()) {
  const { [mode === 'save' ? 'delivery' : 'deliveryPractice']: asked, ...rest } = load.mercurygate || {};
  return { ...load, mercurygate: { ...rest, deliveryWaitUntil: now + RXO_DELIVERY_RETRY_MS } };
}

// ---------- RXO update requests ----------
// RXO tracking emails "Update Request - Order # <order#>" or "Order # <order#>" asking where
// the truck is. For booked loads of R X O 2429200 - ATZ, - ATZ P and - ATZ V, the TMS drafts a
// reply-all with the status and location from Clarity, the pickup ETA Daniel typed (never
// Clarity's), the delivery ETA once loaded, and the tracking link. The first few wait for
// a Send click; after that a reply goes out on its own only when nothing is missing.
export const rxoTrackingCustomers = new Set(['RXO2429200ATZ', 'RXO2429200ATZP', 'RXO2429200ATZV']);

export const RXO_ETA_BLANK = '____';

export function isRxoTrackingCustomer(name) {
  return rxoTrackingCustomers.has(accountKey(normalizeCustomerName(name)));
}

// Every RXO account (R X O 2429200 - ATZ, ATZ H, ATZ P, ATZ V, ATZ F, ATZ R...): their booked loads
// get the same tracking emails as Paramount, on RXO's "RXO - Rate Confirmation - Load <#>" email
// (Daniel's rule, 2026-11-20).
export function isRxoAccount(name) {
  return normalizeCustomerName(name).toUpperCase().replace(/[^A-Z0-9]/g, '').startsWith('RXO2429200');
}

// Daniel's own RXO sections: every R X O 2429200 section except Ivan's SNB list. The driver's POD goes
// to RXO, RXO's "Update Request" emails are answered and driver emails name MacroPoint for all of them
// (Daniel 2026-12-10: only ATZ, Panels and VAN did; Flat, REEFER and Haz loads got none of it, and a
// Flat POD came in with "no customer tracking email to send it to").
export function isRxoOwnSection(name) {
  return isRxoAccount(name) && accountKey(normalizeCustomerName(name)) !== 'RXO2429200SNB';
}

// Coolmore (COOLM 2698845 - FLAT / - VAN / - REEFER / - HAZ): tracked like Paramount and RXO
// (Daniel 2026-12-10). Coolmore sends no rate confirmation with a load number, so its emails go
// on the email conversation with Coolmore about that load, found by its lane
// (api/_lib/gmailThread.js findLaneThread).
export function isCoolmAccount(name) {
  return normalizeCustomerName(name).toUpperCase().replace(/[^A-Z0-9]/g, '').startsWith('COOLM2698845');
}
// Nolan (Daniel 2026-12-11: "NOLAN customer should be tracked just like PARA and RXO"): its emails go on
// NTG's own rate confirmation ("NTG Rate confirmation: Load # 9901774 Rancho Dominguez, CA to Dallas, TX").
export function isNtgAccount(name) {
  return String(name || '').toUpperCase().replace(/[^A-Z0-9]/g, '').startsWith('NOLAN965974');
}
// Customers whose tracking emails go on a conversation found by load # or lane (Coolmore, Nolan).
export const isLaneTrackingAccount = name => isCoolmAccount(name) || isNtgAccount(name);
export const laneTrackingName = name => (isNtgAccount(name) ? 'Nolan' : 'Coolmore');

// Which customer tracking-email thread a booked load uses: Paramount's or RXO's rate confirmation,
// or Coolmore's email conversation about the load.
export function getTrackingEmailBroker(customer) {
  if (isParamountTrackingCustomer(customer)) return 'paramount';
  if (isRxoAccount(customer)) return 'rxo';
  if (isNtgAccount(customer)) return 'ntg';
  return isCoolmAccount(customer) ? 'coolm' : '';
}

// AMERI is the one customer that gets no tracking emails at all (Daniel 2026-12-11); its drivers do.
const isAmeriAccount = customer => /^AMERI\b/i.test(String(customer || '').trim());
// false for an email to the customer of an AMERI load; emails to the driver always go.
// Emails that are not tracking emails to the customer: to the driver, to a carrier asking about an AMERI
// load (the 78% offer), and AMERI's own "is it still available?" to Teresa or Tego. Daniel 2026-12-14: "Why
// are my carriers not getting emails back" - from 12/11 4:15 PM every carrier reply was dropped here,
// because the offer belongs to an AMERI load.
export const NOT_CUSTOMER_TRACKING_KINDS = ['driver', 'carrierOffer', 'ameriAvailability'];
export function sendsCustomerEmail(draft) {
  return NOT_CUSTOMER_TRACKING_KINDS.includes(draft?.kind) || !isAmeriAccount(draft?.customer);
}
// A booked load of a customer that gets no "delivered" email (no tracking emails for that customer):
// at the receiver long enough, with nobody to ask whether it is unloaded -> it counts as delivered.
export function countsAsDeliveredWithoutCustomerEmail(customer, load, tracking = {}, now = Date.now()) {
  return !getTrackingEmailBroker(customer) && load?.trackingStage !== 'Delivered' && isDeliveryConfirmationOverdue(load, tracking, now);
}

// A driver's ETA (his reply by email or by text) goes to the customer's tracking email for every customer
// that gets tracking emails: Paramount, RXO, Coolmore, Nolan (Daniel 2026-12-13: "also include RXO ...
// that account should be tracked just like any other account except AMERI"). AMERI and customers with no
// tracking emails get none.
export const getsDriverEtaEmail = customer => Boolean(getTrackingEmailBroker(customer));

// The customer's name in notes and on the email cards.
export function getTrackingCustomerName(customer) {
  return { paramount: 'Paramount', rxo: 'RXO', coolm: 'Coolmore', ntg: 'Nolan' }[getTrackingEmailBroker(customer)] || '';
}

// What names a load in a lane conversation: its cities and pickup day ('MM/DD/YYYY').
export function trackingLane(load) {
  const pickupAt = parseScheduleStart(load?.pickupTime);
  const day = Number.isFinite(pickupAt) ? new Date(pickupAt) : null;
  return {
    origCity: String(load?.origCity || '').trim(), origSt: String(load?.origSt || '').trim(),
    destCity: String(load?.destCity || '').trim(), destSt: String(load?.destSt || '').trim(),
    pickupDay: day ? `${String(day.getMonth() + 1).padStart(2, '0')}/${String(day.getDate()).padStart(2, '0')}/${day.getFullYear()}` : ''
  };
}

// What the email server needs, on top of the order number, to find the load's customer thread:
// RXO's rate confirmation, Coolmore's conversation (by lane); nothing more for Paramount.
export function trackingThreadParams(customer, load) {
  const broker = getTrackingEmailBroker(customer);
  if (broker === 'rxo') return { broker };
  if (broker === 'coolm') return { broker, lane: trackingLane(load) };
  // Nolan: NTG's rate confirmation names the load # (the DAT reference) and the lane.
  if (broker === 'ntg') return { broker, lane: { ...trackingLane(load), ...(load?.datReference ? { reference: String(load.datReference) } : {}) } };
  return {};
}

// Booked RXO loads with a truck, for the bot to find in Clarity.
export function getRxoWatchList(customerOrdersMap, now = Date.now()) {
  return Object.entries(customerOrdersMap || {})
    .filter(([customer]) => isRxoTrackingCustomer(customer))
    .flatMap(([customer, loads]) => (loads || [])
      .filter(load => isTrackedBookedLoad(load, now))
      .map(load => trackingWatchEntry(customer, load, 'rxo')));
}

// The booked RXO load an update request is about (same order number), or null.
export function getEmailPostingCode(load, profilePostingCode = '') {
  return String(load?.postingCode || profilePostingCode || '').trim().toUpperCase();
}

export function getRxoEmailPostingCodes(map, profilePostingCode = '') {
  const codes = {};
  for (const [customer, loads] of Object.entries(map || {})) {
    if (!isRxoOwnSection(customer)) continue;
    for (const load of loads || []) {
      const order = String(load.id).trim();
      const code = getEmailPostingCode(load, profilePostingCode);
      codes[order] = Object.prototype.hasOwnProperty.call(codes, order) && codes[order] !== code ? '' : code;
    }
  }
  return codes;
}

export function findRxoLoadForRequest(customerOrdersMap, orderNumber) {
  const order = String(orderNumber || '').trim();
  for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
    if (!isRxoOwnSection(customer)) continue;
    const load = (loads || []).find(item => String(item.id).trim() === order && item.status === 'BOOKED');
    if (load) return { customer, load };
  }
  return null;
}

// The reply to an RXO update request. complete = nothing left to fill in (may send on its own).
export function buildRxoUpdateEmail(load, tracking = {}, { phone = '', availableOnly = false, now = Date.now() } = {}) {
  if (availableOnly) {
    const lines = [];
    const delivered = Boolean(load.deliveredAt) || load.trackingStage === 'Delivered';
    const departed = hasLeftShipper(tracking) || ['In Transit', 'At Delivery'].includes(load.trackingStage);
    if (delivered) lines.push('The load is marked delivered.');
    else if (load.trackingStage === 'At Delivery') lines.push('The driver is at the receiver.');
    else if (departed) lines.push('The driver has left the shipper and is in transit.');
    else if (load.trackingStage === 'Loaded') lines.push('The truck is loaded. Departure has not been confirmed.');
    else if (tracking.arrivedShipperAt || load.trackingStage === 'At Pickup') lines.push('The driver is at the shipper.');
    else lines.push('Current shipment status has not yet been confirmed.');
    if (tracking.lastLocation) {
      const asOf = formatParamountTime(tracking.lastLocationAt || tracking.checkedAt, tracking.pickupTimezone);
      lines.push(`Last reported location: ${tracking.lastLocation}${asOf ? ` (as of ${asOf})` : ''}.`);
    }
    if (!delivered) {
      if (departed || load.trackingStage === 'Loaded') {
        const eta = etaWithDay(confirmedDeliveryEta(load, now), load.deliveryEtaAt);
        lines.push(eta ? `Delivery ETA confirmed by the driver: ${eta}.` : 'Delivery ETA has not yet been confirmed by the driver.');
      } else {
        const pickupEta = etaWithDay(confirmedPickupEta(load, now), load.pickupEtaAt);
        lines.push(pickupEta ? `Pickup ETA confirmed by the driver: ${pickupEta}.` : 'Pickup ETA has not yet been confirmed by the driver.');
      }
    }
    if (tracking.trackingLink) lines.push(`Live tracking: ${tracking.trackingLink}`);
    return {
      text: `Hello team,\n\nLatest available update for order ${load.id}:\n\n${lines.join('\n')}\n\n${paramountSignature(phone)}`,
      complete: true
    };
  }
  const order = String(load.id);
  const known = Boolean(tracking.freightBill);
  const pickupPlace = tracking.pickupCity || [titleCase(load.origCity), load.origSt].filter(Boolean).join(', ');
  const deliveryPlace = tracking.deliveryCity || [titleCase(load.destCity), load.destSt].filter(Boolean).join(', ');
  const loaded = hasLeftShipper(tracking) || ['Loaded', 'In Transit', 'At Delivery'].includes(load.trackingStage);
  const atShipper = !loaded && (Boolean(tracking.arrivedShipperAt) || load.trackingStage === 'At Pickup');
  const typedEta = etaWithDay(confirmedPickupEta(load, now), load.pickupEtaAt);
  const lines = [];
  if (loaded) lines.push(`The truck is loaded and on the way to ${deliveryPlace}.`);
  else if (atShipper) lines.push(`The driver is at the shipper in ${pickupPlace}.`);
  else lines.push(`The driver is empty and heading to the shipper in ${pickupPlace}.`);
  if (tracking.lastLocation) {
    const asOf = formatParamountTime(tracking.lastLocationAt, tracking.pickupTimezone);
    lines.push(`Current location: ${tracking.lastLocation}${asOf ? ` (as of ${asOf})` : ''}`);
  }
  if (!loaded && !atShipper) lines.push(`Pickup ETA: ${typedEta || RXO_ETA_BLANK}`);
  if (loaded) {
    const deliveryEta = etaWithDay(confirmedDeliveryEta(load, now), load.deliveryEtaAt);
    lines.push(deliveryEta ? `Delivery ETA (confirmed by the driver): ${deliveryEta}` : 'Delivery ETA: we are confirming it with the driver and will send it shortly.');
  }
  if (tracking.trackingLink) lines.push(`Live tracking: ${tracking.trackingLink}`);
  const text = `Hello team,\n\nThank you for checking in on order ${order}.\n\n${lines.join('\n')}\n\n`
    + `Please let us know if you need anything else.\n\n${paramountSignature(phone)}`;
  const complete = known && Boolean(tracking.trackingLink) && Boolean(tracking.lastLocation)
    && (loaded || atShipper || Boolean(typedEta));
  return { text, complete };
}

// Booked, not yet delivered loads a customer may ask about: { [load number]: posting code }.
export function getCustomerRequestOrders(customerOrdersMap, profilePostingCode = '') {
  return Object.fromEntries(getBookedLoads(customerOrdersMap)
    .filter(({ load }) => load.trackingStage !== 'Delivered' && /^\d{4,}$/.test(String(load.id)))
    .map(({ load }) => [String(load.id), getEmailPostingCode(load, profilePostingCode)]));
}

// "Heather Locke <heather.locke@rlglobal.com>" -> "Heather"
export function greetingNameFrom(address) {
  const name = String(address || '').replace(/<[^>]*>/, '').replace(/"/g, '').trim();
  const first = name.includes(',') ? name.split(',')[1]?.trim().split(/\s+/)[0] : name.split(/\s+/)[0];
  return /^[A-Za-z][A-Za-z'-]+$/.test(first || '') && !/@/.test(name) ? titleCase(first) : '';
}

// ---------- Email ids (the email record key) ----------
// One id per real email, built the same way by the TMS and the email bot, so the email record
// (bot/email-record.js) recognizes an email whoever sends it. An email that repeats carries what
// makes each one different: the day (daily location, daily customer update, POD reminder) or
// the reminder number (Trucker Tools reminders).
const localDay = now => {
  const date = new Date(now);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

export function trackingEmailId(customer, loadId, kind, now = Date.now()) {
  return `${customer}|${loadId}|${kind}${kind === 'location' ? `|${new Date(now).toDateString()}` : ''}`;
}

export function driverEmailId(customer, load, driverKind, now = Date.now()) {
  const repeat = driverKind === 'trackingReminder' ? `|${(load.driverEmails?.trackingReminder?.count || 0) + 1}`
    : driverKind === 'podReminder' ? `|${localDay(now)}` : '';
  return `driver|${customer}|${load.id}|${driverKind}${repeat}`;
}

export function dailyCustomerEmailId(customer, loadId, now = Date.now()) {
  return `dailyCustomer|${customer}|${loadId}|${localDay(now)}`;
}
