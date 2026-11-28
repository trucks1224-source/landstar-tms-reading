// Texts to regular drivers about new loads on their lanes (Daniel 2026-11-28). A driver's lanes come
// from the loads they hauled for Daniel (BOOKED, with their phone). Only drivers Daniel approved
// (profile.laneTextDrivers, by phone) get texts, only for loads live on Landstar (a Landstar # and
// still on the board), pickup today or later, never a rate, each load once per driver, at most 3
// loads per text. The website sends them (api/voice.js ?mode=notify). Tested in laneTexts.test.js.

export const MAX_LOADS_PER_TEXT = 3;
const MAX_TEXTS_PER_RUN = 20;

export const phoneDigits = phone => {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
};
const up = value => String(value || '').trim().toUpperCase();
const title = text => String(text || '').toLowerCase().replace(/\b\w/g, char => char.toUpperCase());
const laneOf = load => `${up(load.origSt)}>${up(load.destSt)}`;

const pickupDate = load => {
  const match = String(load?.pickupTime || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/);
  if (!match) return null;
  return new Date(match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]), Number(match[1]) - 1, Number(match[2]));
};

// phone -> { name, lanes: { 'TX>NJ': count } } from the booked loads.
export function driverLanes(customerOrdersMap) {
  const out = {};
  for (const loads of Object.values(customerOrdersMap || {})) {
    for (const load of loads || []) {
      const phone = phoneDigits(load?.driverPhone);
      if (load?.status !== 'BOOKED' || phone.length !== 10 || !load.origSt || !load.destSt) continue;
      const driver = out[phone] || (out[phone] = { name: String(load.driver || '').trim(), lanes: {} });
      if (!driver.name && load.driver) driver.name = String(load.driver).trim();
      driver.lanes[laneOf(load)] = (driver.lanes[laneOf(load)] || 0) + 1;
    }
  }
  return out;
}

// Drivers who hauled this load's lane (state to state), for the approve buttons on a load.
export function laneDrivers(customerOrdersMap, load) {
  if (!load?.origSt || !load?.destSt) return [];
  return Object.entries(driverLanes(customerOrdersMap))
    .filter(([, driver]) => driver.lanes[laneOf(load)])
    .map(([phone, driver]) => ({ phone, name: driver.name, count: driver.lanes[laneOf(load)] }))
    .sort((a, b) => b.count - a.count);
}

export const sentKey = (phone, load) => `${phone}|${load.landstarLoadId}`;

// [{ to: '+1…', phone, name, loads: [load] }] still to send. approved: { phone: name }; sent: { key: day }.
export function laneTextsDue(customerOrdersMap, approved = {}, sent = {}, now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const drivers = driverLanes(customerOrdersMap);
  const live = [];
  for (const loads of Object.values(customerOrdersMap || {})) {
    for (const load of loads || []) {
      if (up(load?.status) !== 'OPEN' || !load.landstarLoadId || load.landstarOffBoardAt) continue;
      const pickup = pickupDate(load);
      if (!pickup || pickup < today) continue;
      live.push(load);
    }
  }
  const due = [];
  for (const phone of Object.keys(approved || {}).map(phoneDigits)) {
    const driver = drivers[phone];
    if (phone.length !== 10 || !driver) continue;
    const loads = live.filter(load => driver.lanes[laneOf(load)] && !sent[sentKey(phone, load)]).slice(0, MAX_LOADS_PER_TEXT);
    if (loads.length) due.push({ to: `+1${phone}`, phone, name: approved[phone] || driver.name, loads });
    if (due.length >= MAX_TEXTS_PER_RUN) break;
  }
  return due;
}

export function laneText(name, loads) {
  const lines = loads.map(load => {
    const day = String(load.pickupTime || '').match(/^(\d{1,2}\/\d{1,2})/)?.[1] || '';
    return `Landstar #${load.landstarLoadId} ${title(load.origCity)}, ${up(load.origSt)} -> ${title(load.destCity)}, ${up(load.destSt)}${day ? ` (picks up ${day})` : ''}`;
  });
  const first = String(name || '').trim().split(/\s+/)[0];
  return `Hi${first ? ` ${first}` : ''}, Broski Transportation here. New loads on your lanes:\n${lines.join('\n')}\nCall or text to book. Reply STOP to stop these texts.`;
}
