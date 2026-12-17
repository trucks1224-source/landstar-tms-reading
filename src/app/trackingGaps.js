// "Can't track" (Daniel 2026-12-10: "make the tracking more efficient"). Booked loads Clarity has no
// freight bill for, with the reason, for the Today panel. That day 6 of the 17 loads being tracked
// could not be found: a truck number "520", loads not assigned on Landstar, and SNB #24831417 looked for
// every few minutes since 12/02. Tested in trackingGaps.test.js.
import { parseScheduleStart, NEVER_FOUND_STOP_DAYS, isCarrierCapacity } from '../lib/trackingEmails.js';

const DAY = 86400000;
// A load picking up within this time (or already past its pickup) without a freight bill is listed.
const SOON_MS = DAY;

const short = (text, max = 90) => {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
};

// The reason Clarity cannot track this booked load, or '' when it can (or it is too early to say).
export function trackingGapReason(load, now = Date.now()) {
  if (!load || load.status !== 'BOOKED' || load.trackingStage === 'Delivered') return '';
  if (load.paramountTracking?.freightBill) return '';
  const truck = String(load.truck || '').trim();
  const carrierMc = String(load.carrierMc || '').replace(/\D/g, '');
  const pickup = parseScheduleStart(load.pickupTime);
  const days = Number.isFinite(pickup) ? Math.floor((now - pickup) / DAY) : null;
  const assignment = load.landstarAssignment;
  // Approved carrier: followed by its freight bill, whatever its truck # (12/12), and before the
  // assignment check: a carrier assigned by hand still gets Landstar's rate confirmation email.
  if (isCarrierCapacity(load)) {
    if (Number.isFinite(pickup) && pickup - now > SOON_MS) return '';
    const unassigned = assignment && assignment.ok === false ? ` (the bot could not assign it: ${short(assignment.message, 70)}; assign it by hand if you have not)` : '';
    return `Approved carrier: waiting for Landstar's Carrier Rate Confirmation email (its freight bill)${unassigned}`;
  }
  if (assignment && assignment.ok === false) return `Not assigned on Landstar: ${short(assignment.message)}`;
  if (!truck && !carrierMc) return 'No truck number on the load';
  if (truck && !/^\d{5,7}$/.test(truck)) return `Truck number "${short(truck, 20)}" looks incomplete (Landstar tractor numbers have 5 to 7 digits)`;
  if (days !== null && now - pickup > NEVER_FOUND_STOP_DAYS * DAY) return `Never found in Clarity; pickup was ${days} days ago, so it is not looked for any more`;
  if (Number.isFinite(pickup) && pickup - now > SOON_MS) return '';
  return `Clarity has no freight bill with ${carrierMc ? `carrier MC ${carrierMc}` : `truck ${truck}`} yet`;
}

// ordersMap: { customer: [loads] } -> [{ customer, id, reason, pickupTime, truck }], pickup first.
export function trackingGaps(ordersMap, now = Date.now()) {
  const list = [];
  for (const [customer, loads] of Object.entries(ordersMap || {})) {
    for (const load of Array.isArray(loads) ? loads : []) {
      const reason = trackingGapReason(load, now);
      if (reason) list.push({ customer, id: String(load.id), reason, pickupTime: String(load.pickupTime || ''), truck: String(load.truck || ''), pickupAt: parseScheduleStart(load.pickupTime) ?? Infinity });
    }
  }
  return list.sort((a, b) => a.pickupAt - b.pickupAt).map(({ pickupAt, ...item }) => item);
}
