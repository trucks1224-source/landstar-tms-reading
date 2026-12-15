// After the AI phone helper takes a driver's call (api/voice.js), the driver gets a text with up to
// three open loads that fit the lane they asked for (Daniel 2026-11-28). Load number, lane and
// pickup day only, never a rate (the AI never quotes rates). Sent from the Twilio number they
// called; needs TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN in Vercel.
import { matchLaneToLoads, isOnBoard, STATE_NAMES } from '../../src/lib/callLeads.js';
import { getRxoAtzDatVanDiscount } from '../../src/app/loadCards.js';
import { isAmeriCustomer } from '../../src/app/laneRates.js';
import { TMS_OWNER_ID } from '../../src/lib/teamAdmin.js';

const MAX_LOADS = 3;
const title = text => String(text || '').toLowerCase().replace(/\b\w/g, char => char.toUpperCase());
const pickupDay = load => String(load?.pickupTime || '').match(/^(\d{1,2}\/\d{1,2})/)?.[1] || '';

// Daniel's loads (his TMS saves them in app_data).
// Kept for a minute, so a call does not reload every load on each thing the driver says.
const ORDERS_CACHE_MS = 60 * 1000;
let ordersCache = { at: 0, value: null };
export async function loadOwnerOrders(db, now = Date.now()) {
  if (!db) return {};
  if (ordersCache.value && now - ordersCache.at < ORDERS_CACHE_MS) return ordersCache.value;
  const { data } = await db.from('app_data').select('value').eq('key', 'landstar_customerOrdersMap').eq('user_id', TMS_OWNER_ID).maybeSingle();
  let value = {};
  try { value = JSON.parse(data?.value || '{}') || {}; } catch { value = {}; }
  ordersCache = { at: now, value };
  return value;
}

// Open loads live on Landstar that fit the lanes a caller asked for, for the AI to mention on the
// call (Daniel 2026-11-28): Landstar #, lane, pickup day, equipment; never a rate. At most `limit`.
export function laneMatchesForCall(lanes, customerOrdersMap, limit = 3) {
  const seen = new Set();
  const out = [];
  for (const lane of lanes || []) {
    for (const { customer, load } of matchLaneToLoads(lane, customerOrdersMap, 6, isOnBoard)) {
      if (!load.landstarLoadId || load.landstarOffBoardAt || seen.has(load.landstarLoadId) || out.length >= limit) continue;
      seen.add(load.landstarLoadId);
      out.push({
        landstarLoadId: String(load.landstarLoadId),
        lane: `${title(load.origCity)}, ${load.origSt} to ${title(load.destCity)}, ${load.destSt}`,
        pickupDay: pickupDay(load),
        equipment: String(load.eCode || '').trim(),
        postedRate: postedRate(customer, load)
      });
    }
  }
  return out;
}

// lanes -> the text, or '' when no open load fits.
export function buildDriverText(lanes, customerOrdersMap) {
  const seen = new Set();
  const picks = [];
  for (const lane of lanes || []) {
    for (const { customer, load } of matchLaneToLoads(lane, customerOrdersMap, MAX_LOADS)) {
      const key = `${customer}|${load.id}`;
      if (seen.has(key) || picks.length >= MAX_LOADS) continue;
      seen.add(key);
      picks.push(load);
    }
  }
  if (!picks.length) return '';
  const lines = picks.map(load => {
    const day = pickupDay(load);
    // Drivers know Landstar's load number from the board, not the customer's order #.
    const number = load.landstarLoadId && !load.landstarOffBoardAt ? `Landstar #${load.landstarLoadId} ` : '';
    return `${number}${title(load.origCity)}, ${load.origSt} -> ${title(load.destCity)}, ${load.destSt}${day ? ` (picks up ${day})` : ''}`;
  });
  return `Daniel with Landstar: thanks for calling. Loads that fit your lane:\n${lines.join('\n')}\nCall or text this number to book. Reply STOP to stop texts.`;
}

// The booked load a caller is hauling, found by their phone number on Daniel's booked loads
// (driverPhone; the newest booking wins). null when the number is not on any booked load.
export function findDriverLoad(customerOrdersMap, phone) {
  const digits = value => String(value || '').replace(/\D/g, '').slice(-10);
  const caller = digits(phone);
  if (caller.length !== 10) return null;
  let best = null;
  for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
    for (const load of loads || []) {
      if (load?.status !== 'BOOKED' || digits(load.driverPhone) !== caller) continue;
      const bookedAt = Date.parse(load.bookedAt || '') || 0;
      if (!best || bookedAt > best.bookedAt) best = { customer, load, bookedAt };
    }
  }
  if (!best) return null;
  const { load, customer } = best;
  return {
    customer, loadId: String(load.id), landstarLoadId: String(load.landstarLoadId || load.landstarAssignment?.landstarLoadId || ''),
    driver: String(load.driver || '').trim(), truck: String(load.truck || ''),
    origCity: title(load.origCity), origSt: String(load.origSt || ''), destCity: title(load.destCity), destSt: String(load.destSt || ''),
    pickupTime: String(load.pickupTime || '')
  };
}

// Load numbers a caller said ("191 000 777" -> "191000777"): runs of 6+ digits, spaces/dashes allowed.
export function loadNumbersIn(text) {
  const joined = String(text || '').replace(/(\d)[\s.-]+(?=\d)/g, '$1');
  return [...new Set(joined.match(/\d{6,}/g) || [])];
}

// "Ohio to Salem, Virginia" / "the one from Laredo to Edison" -> [{ origin, destination }], read
// straight from what the caller just said so the loads are found before the AI answers (Twilio
// hangs up on a webhook slower than 15 seconds, so there is no time for a second AI call).
// The phone often mishears "to" ("As the Bulow Ohio, the Salem Virginia" was "Ashtabula, Ohio to
// Salem, Virginia"), so two state names in a row are a lane too: pickup state first, then delivery.
const FILLER = /^(the|one|a|an|load|it'?s|that'?s|and|in|out|of|from|to|picking|up|i'?m|looking|for|going|headed|heading|as|is|at|delivering|delivery|pickup|pick)$/;
const STATE_PATTERN = new RegExp(`\\b(${Object.keys(STATE_NAMES).sort((a, b) => b.length - a.length).join('|')})\\b`, 'g');
function lanesFromStates(text) {
  const spoken = String(text || '').toLowerCase().replace(/'/g, '').replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
  const states = [...spoken.matchAll(STATE_PATTERN)];
  if (states.length < 2) return [];
  const placeBefore = (state, from) => {
    const words = spoken.slice(from, state.index).trim().split(' ').filter(word => word && !FILLER.test(word)).slice(-2);
    return [...words, state[1]].join(' ');
  };
  const [first, second] = states;
  return [{ origin: placeBefore(first, 0), destination: placeBefore(second, first.index + first[1].length) }];
}

export function lanesFromSpeech(text) {
  const byStates = lanesFromStates(text);
  if (byStates.length) return byStates;
  const lanes = [];
  for (const sentence of String(text || '').toLowerCase().split(/[.!?]+/)) {
    const found = sentence.match(/^(.*?)\s+(?:to|going to|into|headed to|heading to)\s+(.+)$/);
    if (!found) continue;
    const before = found[1].includes(' from ') ? found[1].slice(found[1].lastIndexOf(' from ') + 6) : found[1].replace(/^from\s+/, '');
    const origin = before.split(/\s+/).filter(word => !/^(the|one|a|load|it'?s|that'?s|and|in|out|of|picking|up|i'?m|looking|for)$/.test(word)).slice(-3).join(' ').replace(/[,\s]+$/, '').trim();
    const destination = found[2].split(/\s+/).slice(0, 3).join(' ').replace(/[,\s]+$/, '').trim();
    if (origin && destination) lanes.push({ origin, destination });
  }
  return lanes;
}

// A load number (Landstar # or customer order #) -> the load and whether it is still open.
// Covered = booked in the TMS or off the Landstar board (Daniel 2026-11-29: "if that load is covered,
// ask if there's any other loads I can offer").
export function findLoadByNumber(customerOrdersMap, number) {
  const wanted = String(number || '').replace(/\D/g, '');
  if (!wanted) return null;
  for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
    for (const load of loads || []) {
      const landstarLoadId = String(load?.landstarLoadId || load?.landstarAssignment?.landstarLoadId || '');
      if (landstarLoadId !== wanted && String(load?.id || '') !== wanted) continue;
      return {
        customer, number: wanted, loadId: String(load.id), landstarLoadId,
        lane: `${title(load.origCity)}, ${load.origSt} to ${title(load.destCity)}, ${load.destSt}`,
        origCity: title(load.origCity), origSt: String(load.origSt || ''),
        pickupDay: pickupDay(load), equipment: String(load.eCode || '').trim(),
        covered: load.status === 'BOOKED' || Boolean(load.landstarOffBoardAt),
        postedRate: postedRate(customer, load)
      };
    }
  }
  return { number: wanted, notFound: true };
}

export async function sendSms({ to, from, body, fetchImpl = fetch }) {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  if (!sid || !token || !to || !from || !body) return { sent: false, reason: 'not set up' };
  const response = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ To: to, From: from, Body: body }).toString(),
    signal: AbortSignal.timeout(8000)
  });
  // Refused: Twilio says why in its answer ({ code, message }; 21610 = the driver replied STOP, 21614 = not
  // a mobile number). Kept so the TMS can say it (Daniel 2026-12-15: a refused morning text left no trace).
  if (!response.ok) {
    let code = 0;
    let message = '';
    try {
      const answer = await response.json();
      code = Number(answer?.code) || 0;
      message = String(answer?.message || '').slice(0, 200);
    } catch { /* no details in the answer */ }
    return { sent: false, reason: `Twilio ${response.status}`, code, message };
  }
  // sent = Twilio took it. Whether it reached the phone comes later (api/voice.js ?mode=textstatus).
  let messageSid = '';
  try { messageSid = String((await response.json())?.sid || ''); } catch { /* sent all the same */ }
  return { sent: true, sid: messageSid };
}

// The carrier rate posted on Landstar for a load, the same as the export (App.jsx): the load's rate,
// less the RXO ATZ DAT van discount; AMERI posts no carrier amount (0 = no posted rate).
// Daniel 2026-11-29: drivers call about that rate, so the phone helper offers it first.
export function postedRate(customer, load) {
  if (isAmeriCustomer(customer)) return 0;
  const quoted = Number(String(load?.rateInput || '').replace(/[$,]/g, ''));
  if (!(quoted > 0)) return 0;
  return Math.round(quoted - getRxoAtzDatVanDiscount(customer, load, quoted));
}
