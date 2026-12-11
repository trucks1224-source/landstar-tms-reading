// 🚚 One truck, one freight bill (Daniel 2026-12-11: "It is creating two freight bills for one driver").
// Truck 581311 (Ashley) was booked on RXO REEFER #32317719 at 9:32 while also on RXO Flat #24972030;
// the bot assigned it on Landstar (#194069338), then Remove capacity cleared it in the TMS only, so
// Landstar kept a second freight bill. Tested in truckGuard.test.js.

const truckKey = value => String(value || '').replace(/\D/g, '').replace(/^0+/, '');
const DAY_MS = 86400000;
const firstDay = text => {
  const match = String(text || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return match ? new Date(Number(match[3]), Number(match[1]) - 1, Number(match[2])).getTime() : NaN;
};

// The other loads this truck is already on (booked, or assigned on Landstar) picking up within
// `days` days of this load: [{ customer, load }].
export function otherLoadsForTruck(customerOrdersMap, customer, load, days = 3) {
  const truck = truckKey(load?.truck);
  if (!truck) return [];
  const pickup = firstDay(load?.pickupTime);
  const out = [];
  for (const [account, loads] of Object.entries(customerOrdersMap || {})) {
    for (const other of loads || []) {
      if (!other || (account === customer && String(other.id) === String(load.id))) continue;
      const busy = String(other.status || '').toUpperCase() === 'BOOKED' || other.landstarAssignment?.ok;
      if (!busy || truckKey(other.truck || other.landstarAssignment?.truck) !== truck) continue;
      const otherPickup = firstDay(other.pickupTime);
      if (Number.isFinite(pickup) && Number.isFinite(otherPickup) && Math.abs(otherPickup - pickup) > days * DAY_MS) continue;
      out.push({ customer: account, load: other });
    }
  }
  return out;
}

// What Remove capacity must say when the truck is already on the load in Landstar.
export function landstarAssignmentWarning(load) {
  const assignment = load?.landstarAssignment;
  if (!assignment?.ok || !assignment.landstarLoadId) return '';
  return `\n\n⚠ Truck ${assignment.truck || load.truck || ''} is ASSIGNED ON LANDSTAR (load #${assignment.landstarLoadId}). Removing it here does not take it off Landstar: remove the capacity on Landstar too, or that freight bill stays and the driver ends up with two.`;
}
