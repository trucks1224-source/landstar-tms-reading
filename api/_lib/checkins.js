// Morning check-in texts (Daniel 2026-11-28): every morning each driver on a booked load that has
// picked up but not delivered gets one text asking for their location and ETA; their reply comes
// back to api/voice.js (?mode=sms) and goes on the load as a note. Tested in checkins.test.js.

const dayOf = text => {
  const dates = [...String(text || '').matchAll(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/g)];
  if (!dates.length) return null;
  const pick = dates[0];
  return new Date(pick[3].length === 2 ? 2000 + Number(pick[3]) : Number(pick[3]), Number(pick[1]) - 1, Number(pick[2]));
};
const lastDayOf = text => {
  const dates = [...String(text || '').matchAll(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/g)];
  if (!dates.length) return null;
  const pick = dates[dates.length - 1];
  return new Date(pick[3].length === 2 ? 2000 + Number(pick[3]) : Number(pick[3]), Number(pick[1]) - 1, Number(pick[2]));
};
const phoneOf = load => {
  const digits = String(load?.driverPhone || '').replace(/\D/g, '');
  return digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
};
const title = text => String(text || '').toLowerCase().replace(/\b\w/g, char => char.toUpperCase());
export const loadKey = (customer, load) => `${customer}|${load.id}`;

// Booked loads on the road today: picked up (pickup day today or earlier), delivery day today or
// later, not marked delivered, with a driver phone, not texted yet today. sent: { loadKey: 'YYYY-MM-DD' }.
export function dueCheckins(customerOrdersMap, sent = {}, now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayText = today.toISOString().slice(0, 10);
  const due = [];
  for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
    for (const load of loads || []) {
      if (load?.status !== 'BOOKED' || phoneOf(load).length !== 10) continue;
      if (/deliver/i.test(String(load.trackingStage || '')) || load.deliveredAt) continue;
      const pickup = dayOf(load.pickupTime);
      const delivery = lastDayOf(load.deliveryTime);
      if (!pickup || pickup > today) continue;
      if (delivery && delivery < today) continue;
      if (sent[loadKey(customer, load)] === todayText) continue;
      due.push({ customer, load, to: `+1${phoneOf(load)}` });
    }
  }
  return due;
}

// Pickup day, truck not loaded yet (Daniel 2026-12-12: "send drivers a text message in the morning asking
// if they're good to go for the load and the ETA"): the morning text asks that instead of location.
const isPickupMorning = (load, now) => {
  const pickup = dayOf(load?.pickupTime);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Boolean(pickup) && pickup.getTime() === today.getTime() && !/loaded|transit|delivery|deliver/i.test(String(load?.trackingStage || ''));
};
export function checkinText(load, now = new Date()) {
  if (isPickupMorning(load, now)) {
    const number = load?.landstarLoadId ? `Landstar #${load.landstarLoadId}` : `load ${load?.id}`;
    const where = load?.origCity ? ` in ${title(load.origCity)}${load.origSt ? `, ${load.origSt}` : ''}` : '';
    return `Good morning${load?.driver ? ` ${String(load.driver).trim()}` : ''}, Daniel with Landstar here. Are you good to go for today's pickup${where} (${number})? Please reply with your ETA to the shipper. Thank you! Reply STOP to stop texts.`;
  }
  const lane = load?.origCity && load?.destCity ? ` (${title(load.origCity)} -> ${title(load.destCity)})` : '';
  const number = load?.landstarLoadId ? `Landstar #${load.landstarLoadId}` : `load ${load?.id}`;
  return `Good morning${load?.driver ? ` ${String(load.driver).trim()}` : ''}, Daniel with Landstar here. Please reply with your location and ETA for ${number}${lane}. Thank you! Reply STOP to stop texts.`;
}

// A driver's text that needs Daniel right away.
export function isUrgentText(body) {
  return /break ?down|broke down|accident|crash|wreck|blew|blown|flat tire|tow|hurt|injur|can.?t deliver|cannot deliver|refused|rejected|won.?t (load|unload)|police/i.test(String(body || ''));
}
