// Loads whose pickup day has passed are deleted from the TMS (Daniel 2026-11-27: "You can delete
// the loads that the pickup has passed"). Only loads nobody is moving: OPEN, ENT and ON HOLD with
// no truck or carrier on them. Booked loads stay (billing, tracking). A pickup window over
// several days counts by its last day. Tested in pastPickupCleanup.test.js.

const REMOVABLE = new Set(['OPEN', 'ENT', 'ON HOLD']);
// An offer that was never booked (Daniel 2026-12-14: 330 loads sat under OFFER, 149 of them with a pickup
// day long gone, back to 11/24, still tagged export error): it goes OFFER_GRACE_DAYS full days after its
// pickup day, with or without a driver's name on it. A booked load is never an offer.
export const OFFER_GRACE_DAYS = 2;

export function isPastPickupLoad(load, now = Date.now()) {
  const status = String(load?.status || '').trim().toUpperCase();
  const offer = status === 'OFFER';
  if (!load || !(REMOVABLE.has(status) || offer)) return false;
  if (!offer && (String(load.truck || '').trim() || String(load.carrier || '').trim())) return false;
  // Read off a customer's list today (Daniel 2026-12-04: AMERI lists show the EARLY pickup day, so a
  // load still on today's list can have an early pickup that passed): it stays until tomorrow.
  const listed = Date.parse(load.listedAt || '');
  if (Number.isFinite(listed) && new Date(listed).toDateString() === new Date(now).toDateString()) return false;
  const text = String(load.pickupTime || load.puDate || '');
  const match = [...text.matchAll(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/g)].pop();
  if (!match) return false;
  const year = match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]);
  const lastDay = new Date(year, Number(match[1]) - 1, Number(match[2]));
  if (Number.isNaN(lastDay.getTime())) return false;
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  if (offer) today.setDate(today.getDate() - OFFER_GRACE_DAYS);
  return lastDay.getTime() < today.getTime();
}

// { orders, removed: { customer: count } }; orders is the same object when nothing was removed.
export function removePastPickupLoads(customerOrdersMap, now = Date.now()) {
  const removed = {};
  let changed = false;
  const orders = {};
  for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
    const kept = (loads || []).filter(load => !isPastPickupLoad(load, now) && !isOldLoad(load, now));
    if (kept.length !== (loads || []).length) {
      removed[customer] = (loads || []).length - kept.length;
      changed = true;
      orders[customer] = kept;
    } else {
      orders[customer] = loads;
    }
  }
  return { orders: changed ? orders : customerOrdersMap, removed };
}

// Old loads leave the TMS too (Daniel 2026-12-16: "keep it on the TMS for 48 hours"; "keep the booked loads that are completed
// with paperwork already turned in for 30 days, then you can delete"):
//   - a list load (listedAt) its customer's lists have not shown for 48 hours;
//   - a covered (ENT) load 48 hours after it was covered;
//   - a booked load whose paperwork is in, 30 days after the paperwork came.
// Never: a load marked ⭐ Needs capacity, a load typed by hand, a load with a truck or carrier (unless booked and done),
// or a DAT load DAT still shows (those go when DAT drops them, src/app/datSync.js).
export const OLD_LOAD_HOURS = 48;
export const DONE_BOOKED_DAYS = 30;
const ageMs = (value, now) => { const at = Date.parse(value || ''); return Number.isFinite(at) ? now - at : -1; };
export function isOldLoad(load, now = Date.now()) {
  if (!load) return false;
  const status = String(load.status || '').trim().toUpperCase();
  if (status === 'BOOKED') return Boolean(load.paperworkDone) && ageMs(load.paperworkReceivedAt, now) > DONE_BOOKED_DAYS * 24 * 3600 * 1000;
  if (!REMOVABLE.has(status) || String(load.needsCapacity || '').trim() || load.manualEntry) return false;
  if (String(load.truck || '').trim() || String(load.carrier || '').trim()) return false;
  const limit = OLD_LOAD_HOURS * 3600 * 1000;
  if (status === 'ENT' && ageMs(load.coveredAt, now) > limit) return true;
  return !load.fromDat && ageMs(load.listedAt, now) > limit;
}
export const shouldDeleteLoad = (load, now = Date.now()) => isPastPickupLoad(load, now) || isOldLoad(load, now);
