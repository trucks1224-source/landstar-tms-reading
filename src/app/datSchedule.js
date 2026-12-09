// Times a DAT screenshot leaves out (Daniel 2026-12-09): pickup with no hours is 0800 - 1600;
// a missing delivery date comes from the miles - under 700 miles the next day, 700 to 1200 two
// days, 1200 and over three days - counting business days only (weekends are closed), 0800 - 1600.
// Tested in datSchedule.test.js.

export const DEFAULT_HOURS = '0800 - 1600';

export function datTransitDays(miles) {
  const value = Number(String(miles ?? '').replace(/,/g, '').match(/\d+(?:\.\d+)?/)?.[0]) || 0;
  if (!(value > 0)) return 0;
  if (value < 700) return 1;
  if (value < 1200) return 2;
  return 3;
}

const DATE = /(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/;
const pad = value => String(value).padStart(2, '0');
const dayText = date => `${pad(date.getMonth() + 1)}/${pad(date.getDate())}/${date.getFullYear()}`;

export function addBusinessDays(date, days) {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  let left = days;
  while (left > 0) {
    next.setDate(next.getDate() + 1);
    if (next.getDay() !== 0 && next.getDay() !== 6) left -= 1;
  }
  return next;
}

const parseDay = text => {
  const match = String(text || '').match(DATE);
  if (!match) return null;
  const year = match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]);
  return new Date(year, Number(match[1]) - 1, Number(match[2]));
};

// The load with the default pickup hours and delivery date filled in where they are missing.
export function applyDatScheduleDefaults(load) {
  if (!load) return load;
  const next = { ...load };
  const pickupText = String(next.pickupTime || '').trim();
  const pickupDay = parseDay(pickupText);
  // "12/10/2026" alone (no hours): the default window.
  if (pickupDay && !/\b\d{4}\b(?!\/)/.test(pickupText.replace(DATE, ''))) next.pickupTime = `${dayText(pickupDay)} ${DEFAULT_HOURS}`;
  const deliveryText = String(next.deliveryTime || '').trim();
  const days = datTransitDays(next.miles);
  if (pickupDay && days && !parseDay(deliveryText)) {
    // The last pickup day counts (a two-day pickup window delivers after its second day).
    const allPickupDays = [...String(next.pickupTime).matchAll(new RegExp(DATE.source, 'g'))].map(match => parseDay(match[0]));
    const lastPickup = allPickupDays[allPickupDays.length - 1] || pickupDay;
    const deliveryDay = addBusinessDays(lastPickup, days);
    const hours = deliveryText.match(/^\d{4}\s*-\s*\d{4}$/) ? deliveryText.replace(/\s*-\s*/, ' - ') : DEFAULT_HOURS;
    next.deliveryTime = `${dayText(deliveryDay)} ${hours}`;
    next.delDate = `DFL: ${dayText(deliveryDay)}`;
  }
  return next;
}
