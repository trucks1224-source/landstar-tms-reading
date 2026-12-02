// UPS power-only loads (R X O 2429200 - UPS), Daniel 2026-12-02: "They weigh 42,000 pounds. Pick up
// is anywhere midnight till 11:00 PM. Deliveries are 1:00 AM [to] midnight." The list's own weights
// (2 lbs...) and single times are not used for Landstar.
import { accountKey } from '../lib/accountAliases.js';

const UPS_ACCOUNT_KEY = 'RXO2429200ATZU';
const UPS_WEIGHT = 42000;

function isUpsAccount(customer) {
  return accountKey(customer) === UPS_ACCOUNT_KEY;
}

// Excel serials (days; the fraction is the time). Pickup 00:00-23:00 on the pickup day; delivery
// 01:00-23:59 on the delivery day (never before the pickup day). A pickup start moved to "now"
// (already-started window) keeps the delivery starting at least an hour after it.
function upsSchedule(pickupStart, deliveryStart) {
  if (pickupStart === null || pickupStart === undefined || !Number.isFinite(pickupStart)) return null;
  const pickupDay = Math.floor(pickupStart + 1e-9);
  const deliveryDay = Number.isFinite(deliveryStart) ? Math.max(pickupDay, Math.floor(deliveryStart + 1e-9)) : pickupDay;
  return {
    pickupFrom: pickupDay,
    pickupThru: pickupDay + 23 / 24,
    deliveryFrom: deliveryDay + 1 / 24,
    deliveryThru: deliveryDay + 1439 / 1440
  };
}

function upsDeliveryAfterPickup(times, pickupFrom) {
  if (!times || pickupFrom === null || times.deliveryFrom > pickupFrom) return times;
  return { ...times, deliveryFrom: Math.min(pickupFrom + 1 / 24, times.deliveryThru - 1 / 1440) };
}

export { UPS_WEIGHT, isUpsAccount, upsSchedule, upsDeliveryAfterPickup };
