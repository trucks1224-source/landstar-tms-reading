// 📧 Traffic Tech loads by themselves (Daniel 2026-12-17: "this is a new customer of mine ... he puts the rate on the subject line;
// pick up and delivery times are flexible from 8 to 3"). Justin Mesch emails each load as two pasted pictures (the stops, the
// commodity line) with the rate as the whole subject ("$4200"). Every few minutes the TMS on the bot computer takes a new one
// (api/_lib/gmailThread.js listTrafficTechLoads), the AI reader reads the pictures (api/_lib/readScreenshot.js), and the load goes
// into "Traffic 1831661" at the subject rate + $200 and is exported to Landstar by itself (the bots' board check keeps it in line
// with the board). Tested in trafficTech.test.js.
import { aiRowToLoad } from '../lib/aiScreenshot.js';
import { rateConEquipment } from './rateConImport.js';

export const TRAFFIC_ACCOUNT = 'Traffic 1831661';
export const TRAFFIC_MARKUP = 200;
export const TRAFFIC_MAX_AGE_MS = 48 * 60 * 60 * 1000;
// Emails from when this started (12/17 1 PM Central): the $4200 load Justin sent at 1:08 PM was already handled by hand.
export const TRAFFIC_FROM = Date.parse('2026-12-17T19:15:00Z');
export const TRAFFIC_HANDLED_KEY = 'landstar_trafficTechHandled';
const HANDLED_KEEP_MS = 14 * 24 * 60 * 60 * 1000;
// Daniel: "pick up and delivery times are also flexible from 8 to 3".
export const TRAFFIC_WINDOW = ['0800', '1500'];

export const TRAFFIC_INSTRUCTIONS = [
  "These pictures are ONE load from Traffic Tech, pasted into an email: return exactly one load.",
  'The stops picture lists the stops top to bottom; each box shows a date and time, the company, the street, "City, ST" and the ZIP.',
  'The first stop (up arrow) is the pickup: origin. The last stop (down arrow) is the delivery: destination.',
  'Copy city, two-letter state and ZIP exactly as shown.',
  'pickupFrom and pickupTo: the pickup stop\'s date with 0800 and 1500 (MM/DD/YYYY 0800 and MM/DD/YYYY 1500).',
  'deliveryFrom and deliveryTo: the delivery stop\'s date with 0800 and 1500.',
  'The commodity picture is a table (QTY, Units, Description, Commodity Type, Weight): weight in pounds, digits only.',
  'hazmat: true when the description or anything else says HAZ MAT, HAZMAT, hazardous or shows a UN number.',
  'equipment: only when a trailer type (van, reefer, flatbed) is written; otherwise empty.',
  'loadId: a Traffic Tech load or order number only if one is written; otherwise empty. rate: empty (it is in the subject).',
  'notes: the pickup company and street, the delivery company and street, and the commodity (quantity, units, description), short.'
].join(' ');

const isTraffic = name => String(name || '').trim().toUpperCase() === TRAFFIC_ACCOUNT.toUpperCase();

// The handled list (email id -> when), without entries older than two weeks.
export function readTrafficHandled(text, now = Date.now()) {
  let value = {};
  try { value = JSON.parse(text || '{}') || {}; } catch { value = {}; }
  return Object.fromEntries(Object.entries(value).filter(([, at]) => now - Number(at) < HANDLED_KEEP_MS));
}

// Already in the TMS: a Traffic load made from this email.
export function trafficHasEmail(ordersMap, messageId) {
  return Object.entries(ordersMap || {}).some(([customer, loads]) => isTraffic(customer)
    && (loads || []).some(load => load && String(load.sourceEmailId || '') === String(messageId)));
}

// The emails to read now: from the last 48 hours, not handled before, not already a load.
export function planTrafficLoads(items, ordersMap, { handled = {}, now = Date.now() } = {}) {
  return (Array.isArray(items) ? items : [])
    .filter(item => item?.messageId && Number(item.rate) > 0)
    .filter(item => now - Number(item.at || 0) <= TRAFFIC_MAX_AGE_MS && Number(item.at || 0) >= TRAFFIC_FROM)
    .filter(item => !handled[item.messageId])
    .filter(item => !trafficHasEmail(ordersMap, item.messageId));
}

const dateOf = text => String(text || '').match(/\d{1,2}\/\d{1,2}\/\d{4}/)?.[0] || '';

// AI reader answer + the email -> { load } or { error }.
export function trafficToLoad(result, item, { now = Date.now() } = {}) {
  const rows = Array.isArray(result?.loads) ? result.loads : [];
  if (!rows.length) return { error: 'The AI found no load in the pictures.' };
  const row = rows[0];
  const base = aiRowToLoad(row, { now, holdsOnHold: false });
  const pickupDay = dateOf(row.pickupFrom || row.pickupTo);
  const deliveryDay = dateOf(row.deliveryFrom || row.deliveryTo);
  const missing = [
    !(base.origCity && base.origSt) && 'pickup city/state',
    !/^\d{5}$/.test(String(base.origZip || '')) && 'pickup ZIP',
    !(base.destCity && base.destSt) && 'delivery city/state',
    !/^\d{5}$/.test(String(base.destZip || '')) && 'delivery ZIP',
    !pickupDay && 'pickup date',
    !deliveryDay && 'delivery date'
  ].filter(Boolean);
  if (missing.length) return { error: `The pictures did not show the ${missing.join(', ')}.` };
  const rate = Math.round(Number(item.rate) + TRAFFIC_MARKUP);
  const day = pickupDay.split('/');
  // No load number on Traffic Tech's pictures: TT + the pickup day + part of the email id, so each email is one load.
  const id = String(row.loadId || '').trim() || `TT${day[0].padStart(2, '0')}${day[1].padStart(2, '0')}-${String(item.messageId).slice(-5).toUpperCase()}`;
  const [from, to] = TRAFFIC_WINDOW;
  return {
    load: {
      ...base,
      id,
      eCode: row.equipment ? rateConEquipment(row.equipment) : 'V',
      pickupTime: `${pickupDay} ${from} - ${to}`,
      deliveryTime: `${deliveryDay} ${from} - ${to}`,
      puDate: `PU: ${pickupDay}`,
      delDate: `DFL: ${deliveryDay}`,
      rateInput: String(rate),
      rateSource: 'user-entered',
      status: 'OPEN',
      tag: 'OPEN',
      // Like a load typed by hand: a list import for this account never takes it off.
      manualEntry: true,
      sourceEmailId: String(item.messageId),
      planningComment: `From Traffic Tech email "${item.subject}" ($${item.rate} + $${TRAFFIC_MARKUP})${base.planningComment ? `; ${base.planningComment}` : ''}`,
      notes: ''
    }
  };
}
