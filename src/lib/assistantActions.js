import { scheduledDelivery, DEFAULT_HOURS } from '../app/datSchedule.js';
// 🎤 Talk to the TMS (Daniel 2026-11-28): the loads the assistant may see, and what it may do. The
// assistant (api/assistant.js) only answers and suggests one action; the TMS does it, and anything
// that changes a load waits for Daniel's tap (needsConfirm). Texts only open the phone's Messages
// app with the words filled in, so Daniel still presses Send. Tested in assistantActions.test.js.

// Daniel 2026-11-30: "I want the assistant to be able to do everything I tell her to do: unpost,
// post, book load, remove loads; this is my main search". show_loads = search results (buttons);
// post_load = export to Landstar; unpost_load = take off Landstar, keep in the TMS; delete_load =
// cancel: off Landstar and out of the TMS; mark_booked = the real Book Load (assigns the truck on
// Landstar). The TMS runs post/unpost/delete/book itself (APP_ACTIONS), after Daniel's tap.
// copy_load (Daniel 2026-12-09: "Blytheville AR to Prince George VA, can you post one for every day next
// week"): copies of a load for other pickup days, posted on Landstar when he asks; after his tap.
// change_loads (Daniel 2026-12-09: "set every Blytheville to Dallas load to 2300", "take yesterday's
// COOLM loads off Landstar"): the same change on every load of a search, after his tap. Booked loads
// are never changed this way.
export const ACTION_TYPES = ['none', 'open_load', 'show_loads', 'set_rate', 'mark_booked', 'set_driver', 'add_note', 'text_driver', 'post_load', 'unpost_load', 'delete_load', 'copy_load', 'change_loads'];
export const BULK_OPS = ['set_rate', 'post', 'unpost', 'delete'];
const CHANGES = new Set(['set_rate', 'set_driver', 'add_note']);
export const APP_ACTIONS = new Set(['mark_booked', 'post_load', 'unpost_load', 'delete_load', 'copy_load', 'change_loads']);
export const needsConfirm = type => CHANGES.has(type) || APP_ACTIONS.has(type) || type === 'text_driver';

const lastDate = text => {
  const dates = [...String(text || '').matchAll(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/g)];
  if (!dates.length) return null;
  const [, month, day, year] = dates[dates.length - 1];
  return new Date(year.length === 2 ? 2000 + Number(year) : Number(year), Number(month) - 1, Number(day));
};

const postedState = load => {
  if (load.landstarRemoval) return `removal ${load.landstarRemoval.state || 'queued'}`;
  if (load.landstarOffBoardAt) return 'off the board';
  if (load.landstarLoadId) return 'on Landstar';
  if (load.landstarExportedAt) return 'exported';
  return 'not posted';
};

function loadLine(customer, load) {
  const status = String(load.status || '').toUpperCase();
  return [
    `customer=${customer}`, `id=${load.id}`, load.landstarLoadId && !load.landstarOffBoardAt ? `landstar=${load.landstarLoadId}` : '',
    `status=${status || 'OPEN'}`, `posting=${postedState(load)}`, `lane=${load.origCity || ''}, ${load.origSt || ''} -> ${load.destCity || ''}, ${load.destSt || ''}`,
    `pickup=${load.pickupTime || ''}`, `delivery=${load.deliveryTime || ''}`, `equipment=${load.eCode || ''}`,
    load.rateInput ? `rate=${load.rateInput}` : '', load.driver ? `driver=${load.driver}` : '', load.truck ? `truck=${load.truck}` : '',
    load.trackingStage ? `tracking=${load.trackingStage}` : ''
  ].filter(Boolean).join(' | ');
}

// Current loads: open loads with pickup from 3 days ago on, and booked loads delivering from 14
// days ago on.
function currentLoads(customerOrdersMap, now) {
  const out = [];
  for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
    for (const load of loads || []) {
      if (!load?.id) continue;
      const status = String(load.status || '').toUpperCase();
      const last = lastDate(status === 'BOOKED' ? load.deliveryTime || load.pickupTime : load.pickupTime);
      const ageDays = last ? (now - last) / 86400000 : 0;
      if (ageDays > (status === 'BOOKED' ? 14 : 3)) continue;
      out.push({ customer, load });
    }
  }
  return out;
}

// One line per load the assistant may talk about. No phone numbers or emails.
export function compactLoads(customerOrdersMap, now = new Date(), limit = 400) {
  return currentLoads(customerOrdersMap, now).slice(0, limit).map(({ customer, load }) => loadLine(customer, load));
}

const STATES = { alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', connecticut: 'CT', delaware: 'DE', florida: 'FL', georgia: 'GA',
  idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA', kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD', massachusetts: 'MA', michigan: 'MI',
  minnesota: 'MN', mississippi: 'MS', missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM',
  'new york': 'NY', 'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA', 'rhode island': 'RI',
  'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT', vermont: 'VT', virginia: 'VA', washington: 'WA', 'west virginia': 'WV',
  wisconsin: 'WI', wyoming: 'WY' };
const STOP_WORDS = new Set(['the', 'and', 'for', 'from', 'with', 'load', 'loads', 'what', 'whats', 'show', 'find', 'any', 'all', 'going', 'open', 'booked', 'mark', 'put',
  'that', 'this', 'are', 'was', 'have', 'has', 'can', 'you', 'please', 'off', 'landstar', 'post', 'unpost', 'remove', 'delete', 'cancel', 'book', 'driver', 'truck',
  'rate', 'today', 'tomorrow', 'my', 'me', 'out', 'into', 'there', 'where', 'who', 'how', 'many', 'much', 'some', 'it', 'its', 'covered', 'note', 'add']);

// Daniel 2026-11-30 ("this is my main search"): the assistant can only read a few hundred lines,
// and the TMS has thousands of loads. The loads matching what was said (load / Landstar #,
// cities, states, driver, truck, customer) go first; then other current loads up to the limit.
// totals: open / booked / offer counts per customer, so "how many" questions are right.
export function relevantLoads(customerOrdersMap, text, now = new Date(), limit = 400) {
  const current = currentLoads(customerOrdersMap, now);
  const words = String(text || '').toLowerCase();
  const numbers = [...words.matchAll(/\d{4,}/g)].map(match => match[0]);
  const stateCodes = new Set([
    ...Object.entries(STATES).filter(([name]) => new RegExp(`\\b${name}\\b`).test(words)).map(([, code]) => code),
    ...[...String(text || '').matchAll(/\b([A-Z]{2})\b/g)].map(match => match[1]).filter(code => Object.values(STATES).includes(code))
  ]);
  const terms = [...new Set(words.replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(word => word.length >= 3 && !STOP_WORDS.has(word)))];
  const scored = current.map(item => {
    const { customer, load } = item;
    let score = 0;
    const ids = [String(load.id || ''), String(load.landstarLoadId || ''), String(load.landstarFreightBill || '')].map(id => id.replace(/\D/g, ''));
    if (numbers.some(number => ids.some(id => id && (id === number || id.includes(number))))) score += 100;
    if (numbers.some(number => String(load.truck || '').replace(/\D/g, '') === number)) score += 40;
    const orig = String(load.origCity || '').toLowerCase();
    const dest = String(load.destCity || '').toLowerCase();
    const driver = String(load.driver || '').toLowerCase();
    const account = customer.toLowerCase();
    for (const term of terms) {
      if (orig && (orig === term || orig.split(/\s+/).includes(term))) score += 10;
      if (dest && (dest === term || dest.split(/\s+/).includes(term))) score += 10;
      if (driver && driver.split(/\s+/).includes(term)) score += 20;
      if (account.split(/[^a-z]+/).includes(term)) score += 4;
    }
    if (stateCodes.has(String(load.origSt || '').toUpperCase())) score += 3;
    if (stateCodes.has(String(load.destSt || '').toUpperCase())) score += 3;
    return { ...item, score };
  });
  const matched = scored.filter(item => item.score > 0).sort((a, b) => b.score - a.score);
  const rest = scored.filter(item => item.score === 0);
  const picked = [...matched, ...rest].slice(0, limit);
  const totals = {};
  for (const { customer, load } of current) {
    const status = String(load.status || 'OPEN').toUpperCase();
    totals[customer] = totals[customer] || {};
    totals[customer][status] = (totals[customer][status] || 0) + 1;
  }
  return {
    lines: picked.map(({ customer, load }) => loadLine(customer, load)),
    matched: matched.length,
    total: current.length,
    totals: Object.entries(totals).map(([customer, counts]) => `${customer}: ${Object.entries(counts).map(([status, count]) => `${count} ${status}`).join(', ')}`)
  };
}

// Exact search (audit 2026-11-30: reading a few hundred load lines, the AI miscounted: "38" open
// loads to Texas tomorrow when there were 72, and called non-hazmat loads hazmat). The AI now only
// turns the question into these filters; the TMS applies them to every current load, so the count
// and the list are always right. Empty filter = no limit.
export const SEARCH_STATUSES = ['OPEN', 'BOOKED', 'OFFER', 'ENT', 'ON HOLD'];
export const SEARCH_EQUIPMENT = ['', 'van', 'reefer', 'flatbed', 'hazmat', 'power only'];
const equipmentTokens = load => String(load?.eCode || '').toUpperCase().split(/[,:\s]+/).filter(Boolean);
export function isHazmatLoadForSearch(load) {
  return ['VZ', 'RZ', 'FV'].some(code => equipmentTokens(load).includes(code)) || String(load?.hazmat ?? '').toLowerCase() === 'true';
}
function hasEquipment(load, kind) {
  const tokens = equipmentTokens(load);
  const text = tokens.join(' ');
  if (kind === 'hazmat') return isHazmatLoadForSearch(load);
  if (kind === 'reefer') return tokens.some(code => ['R', 'RZ', 'RE', 'VR'].includes(code));
  if (kind === 'flatbed') return tokens.some(code => ['F', 'SD', 'FLCS', 'FV', 'FH'].includes(code));
  if (kind === 'van') return tokens.some(code => ['V', 'VZ', 'VE', 'VR', 'VAN', 'VT'].includes(code));
  if (kind === 'power only') return /POWER/.test(text);
  return true;
}
const dayNumber = (month, day, year) => Date.UTC(year.length === 2 ? 2000 + Number(year) : Number(year), Number(month) - 1, Number(day)) / 86400000;
// The pickup window as day numbers [first, last].
function pickupDays(load) {
  const dates = [...String(load?.pickupTime || '').matchAll(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/g)];
  if (!dates.length) return null;
  const first = dayNumber(dates[0][1], dates[0][2], dates[0][3]);
  const last = dayNumber(dates[dates.length - 1][1], dates[dates.length - 1][2], dates[dates.length - 1][3]);
  return [Math.min(first, last), Math.max(first, last)];
}
const rateOf = load => Number(String(load?.rateInput || '').replace(/[$,]/g, '').match(/^\s*(\d+(?:\.\d+)?)/)?.[1]) || 0;
const cityMatch = (city, wanted) => !wanted.length || wanted.some(name => String(city || '').toLowerCase().includes(String(name).toLowerCase().trim()));
const stateMatch = (state, wanted) => !wanted.length || wanted.map(code => String(code).toUpperCase().trim()).includes(String(state || '').toUpperCase().trim());

// search: { statuses, originStates, destStates, originCities, destCities, pickupDates ("12/01/2026"),
// equipment, customer (part of the account name), posted ("posted" / "not posted"), minRate,
// maxRate, driver, sort ("rate_high" / "rate_low" / "pickup_soon") } -> { results: [{customer, load}], count }
export function searchLoads(customerOrdersMap, search = {}, now = new Date()) {
  const list = value => (Array.isArray(value) ? value.filter(item => String(item ?? '').trim()) : []);
  const statuses = list(search.statuses).map(status => String(status).toUpperCase());
  const days = list(search.pickupDates).map(text => String(text).match(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/)).filter(Boolean)
    .map(match => dayNumber(match[1], match[2], match[3]));
  const customer = String(search.customer || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const minRate = Number(String(search.minRate || '').replace(/[^\d.]/g, '')) || 0;
  const maxRate = Number(String(search.maxRate || '').replace(/[^\d.]/g, '')) || 0;
  const driver = String(search.driver || '').toLowerCase().trim();
  const results = currentLoads(customerOrdersMap, now).filter(({ customer: account, load }) => {
    const status = String(load.status || 'OPEN').toUpperCase();
    if (statuses.length && !statuses.includes(status)) return false;
    if (!stateMatch(load.origSt, list(search.originStates)) || !stateMatch(load.destSt, list(search.destStates))) return false;
    if (!cityMatch(load.origCity, list(search.originCities)) || !cityMatch(load.destCity, list(search.destCities))) return false;
    if (days.length) {
      const window = pickupDays(load);
      if (!window || !days.some(day => day >= window[0] && day <= window[1])) return false;
    }
    if (search.equipment && !hasEquipment(load, search.equipment)) return false;
    if (customer && !` ${account.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `.includes(` ${customer} `)) return false;
    if (search.posted === 'posted' && !(load.landstarLoadId && !load.landstarOffBoardAt && !load.landstarRemoval)) return false;
    if (search.posted === 'not posted' && load.landstarLoadId && !load.landstarOffBoardAt && !load.landstarRemoval) return false;
    const rate = rateOf(load);
    if (minRate && rate < minRate) return false;
    if (maxRate && (!rate || rate > maxRate)) return false;
    if (driver && !String(load.driver || '').toLowerCase().includes(driver) && String(load.truck || '') !== driver) return false;
    return true;
  });
  if (search.sort === 'rate_high') results.sort((a, b) => rateOf(b.load) - rateOf(a.load));
  else if (search.sort === 'rate_low') results.sort((a, b) => rateOf(a.load) - rateOf(b.load));
  else if (search.sort === 'pickup_soon') results.sort((a, b) => (pickupDays(a.load)?.[0] ?? Infinity) - (pickupDays(b.load)?.[0] ?? Infinity));
  return { results, count: results.length };
}

// The load an action points at: customer + id, or a Landstar # / order # anywhere.
// Review 2026-11-30: the exact id wins ("12345-ALTA" is another pickup day of 12345, a different
// load); digits-only matching is used only when it finds exactly one load; a named customer is
// searched alone (another account can have the same RXO order number).
export function findActionLoad(customerOrdersMap, action) {
  const raw = String(action?.loadId || '').trim();
  const id = raw.replace(/\D/g, '');
  if (!id) return null;
  const named = action?.customer && customerOrdersMap?.[action.customer];
  const accounts = named ? [[action.customer, customerOrdersMap[action.customer]]] : Object.entries(customerOrdersMap || {});
  const all = accounts.flatMap(([customer, loads]) => (loads || []).filter(Boolean).map(load => ({ customer, load })));
  const exact = all.find(({ load }) => String(load.id) === raw) || all.find(({ load }) => String(load.landstarLoadId || '') === id);
  if (exact) return exact;
  const loose = all.filter(({ load }) => String(load.id || '').replace(/\D/g, '') === id);
  // Several copies (other pickup days): the plain load number itself.
  return loose.length === 1 ? loose[0] : loose.find(({ load }) => String(load.id) === id) || null;
}

const money = value => String(value ?? '').replace(/[^\d.]/g, '');

// What Daniel sees on the confirm card.
export function describeAction(action, found) {
  const which = found ? `load ${found.load.id} (${found.load.origCity || ''} → ${found.load.destCity || ''})` : `load ${action?.loadId}`;
  switch (action?.type) {
    case 'open_load': return `Open ${which}`;
    case 'set_rate': return `Set the rate on ${which} to $${money(action.rate)}`;
    case 'mark_booked': return `Book ${which}${action.driver ? ` with ${action.driver}` : ''}${action.truck ? `, truck ${action.truck}` : ''}${money(action.rate) ? ` at $${money(action.rate)}` : ''}`;
    case 'set_driver': return `Put ${action.driver || 'the driver'}${action.truck ? ` (truck ${action.truck})` : ''} on ${which}`;
    case 'add_note': return `Add a note to ${which}: "${action.note}"`;
    case 'post_load': return `Post ${which} on Landstar`;
    case 'unpost_load': return `Take ${which} off Landstar (it stays in the TMS)`;
    case 'delete_load': return `Cancel ${which}: take it off Landstar and delete it from the TMS`;
    case 'text_driver': return `Open a text to ${found?.load?.driver || 'the driver'} on ${which}: "${action.note}"`;
    case 'copy_load': {
      const dates = (action.dates || []).filter(Boolean);
      return `Copy ${which} to ${dates.length} pickup day${dates.length === 1 ? '' : 's'} (${dates.map(shortDay).join(', ')})${action.post ? ' and post them on Landstar' : ''}`;
    }
    default: return '';
  }
}

const shortDay = text => String(text || '').replace(/^(\d{1,2})\/(\d{1,2})\/\d{2,4}$/, '$1/$2');

// ---------- copy_load: the same load on other pickup days ----------
// Fields a copy keeps (like the order editor's Copy Load): lane, schedule, weight, miles, equipment,
// rate and comments. Never the driver, truck, tracking or Landstar posting.
export const COPY_FIELDS = [
  'eCode', 'route', 'puDate', 'delDate', 'pickupTime', 'origCity', 'origSt', 'origZip',
  'weight', 'deliveryTime', 'destCity', 'destSt', 'destZip', 'miles', 'rateInput',
  'rateSource', 'brokerable', 'postingCode', 'landstarComment', 'datComment', 'planningComment',
  'notes', 'team', 'hazmat', 'tanker', 'commodity', 'equipment2', 'equipment3'
];
const DAY_MS = 86400000;
const pad2 = value => String(value).padStart(2, '0');
const parseDay = text => {
  const match = String(text || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/);
  if (!match) return null;
  const year = match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]);
  const date = new Date(year, Number(match[1]) - 1, Number(match[2]));
  return Number.isNaN(date.getTime()) ? null : date;
};
const dayKey = date => `${pad2(date.getMonth() + 1)}/${pad2(date.getDate())}/${date.getFullYear()}`;
// Every date in the text moved by the same number of days, so the transit time stays the same.
export function shiftDates(text, days) {
  return String(text ?? '').replace(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/g, (all, month, day, year) => {
    const fullYear = year.length === 2 ? 2000 + Number(year) : Number(year);
    const moved = new Date(fullYear, Number(month) - 1, Number(day) + days);
    return dayKey(moved);
  });
}
const laneOf = load => `${String(load?.origCity || '').toUpperCase()}|${String(load?.origSt || '').toUpperCase()}|${String(load?.destCity || '').toUpperCase()}|${String(load?.destSt || '').toUpperCase()}`;

// -> { copies: [{ date, fields }], skipped: [{ date, reason }] }. Days already past, the load's own day
// and days that already have a load on this lane are skipped.
export function planLoadCopies(customerOrdersMap, found, dates, now = Date.now()) {
  const load = found?.load;
  const base = parseDay(load?.pickupTime) || parseDay(load?.puDate);
  if (!load || !base) return { copies: [], skipped: [{ date: '', reason: 'the load has no pickup date' }] };
  const today = new Date(new Date(now).getFullYear(), new Date(now).getMonth(), new Date(now).getDate());
  const sameLane = (customerOrdersMap?.[found.customer] || []).filter(item => item && laneOf(item) === laneOf(load));
  const takenDays = new Set(sameLane.map(item => parseDay(item.pickupTime) || parseDay(item.puDate)).filter(Boolean).map(dayKey));
  const copies = [];
  const skipped = [];
  const seen = new Set();
  for (const raw of dates || []) {
    const date = parseDay(raw);
    if (!date) { skipped.push({ date: String(raw), reason: 'not a date' }); continue; }
    const key = dayKey(date);
    if (seen.has(key)) continue;
    seen.add(key);
    if (date < today) { skipped.push({ date: key, reason: 'already past' }); continue; }
    if (takenDays.has(key)) { skipped.push({ date: key, reason: 'a load on this lane already picks up that day' }); continue; }
    const days = Math.round((date - base) / DAY_MS);
    const fields = {};
    COPY_FIELDS.forEach(field => {
      if (load[field] !== undefined && load[field] !== '') fields[field] = load[field];
    });
    ['pickupTime', 'deliveryTime', 'puDate', 'delDate'].forEach(field => {
      if (fields[field]) fields[field] = shiftDates(fields[field], days);
    });
    // "PU: Today" has no date to move (12/09 Memphis copies): write the copy's own day.
    if (!parseDay(fields.puDate)) fields.puDate = `PU: ${key}`;
    // Delivery by the miles (Daniel 2026-12-09): under 700 next day, 700-1200 two days, 1200+ three;
    // the weekend counts as transit, but a Saturday or Sunday delivery moves to Monday. The
    // original delivery hours stay. Without miles the delivery moves with the pickup, as before.
    const pickupDays = [...String(fields.pickupTime || '').matchAll(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/g)].map(match => parseDay(match[0]));
    const hoursText = String(load.deliveryTime || '').replace(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/g, '').replace(/\s+/g, ' ').trim();
    const hours = /^\d{4}( - \d{4})?$/.test(hoursText) ? hoursText : DEFAULT_HOURS;
    const delivery = scheduledDelivery(pickupDays[pickupDays.length - 1] || date, load.miles, hours);
    if (delivery) {
      fields.deliveryTime = delivery.text;
      fields.delDate = `DFL: ${delivery.day}`;
    }
    copies.push({ date: key, fields });
  }
  return { copies, skipped };
}

// A free order # for a copy: AMERI's day+letters numbers get the new day ("1209BLY1" -> "1215BLY1"),
// others the usual "-ALTA", "-ALTB" ... of another pickup day. taken: ids already used (normalized).
export function nextCopyId(load, date, taken, normalize = id => String(id).toUpperCase()) {
  const id = String(load?.id || '');
  const day = parseDay(date);
  const ameri = id.match(/^\d{4}([A-Z]{3})\d+$/i);
  if (ameri && day) {
    for (let n = 1; n < 1000; n += 1) {
      const candidate = `${pad2(day.getMonth() + 1)}${pad2(day.getDate())}${ameri[1].toUpperCase()}${n}`;
      if (!taken.has(normalize(candidate))) return candidate;
    }
  }
  const base = id.replace(/-ALT[A-Z]+$/i, '');
  for (let n = 0; n < 702; n += 1) {
    const letters = n < 26 ? String.fromCharCode(65 + n) : String.fromCharCode(64 + Math.floor(n / 26)) + String.fromCharCode(65 + (n % 26));
    const candidate = `${base}-ALT${letters}`;
    if (!taken.has(normalize(candidate))) return candidate;
  }
  for (let n = 1; ; n += 1) {
    const candidate = `${base}-COPY${n}`;
    if (!taken.has(normalize(candidate))) return candidate;
  }
}

// The confirm card for change_loads: what happens, to how many loads, and the first few lanes.
export function describeBulkAction(action, found = []) {
  const count = found.length;
  const booked = found.filter(({ load }) => String(load?.status || '').toUpperCase() === 'BOOKED').length;
  const loads = `${count - booked} load${count - booked === 1 ? '' : 's'}`;
  const what = {
    set_rate: `Set the rate to $${money(action?.rate)} on ${loads}`,
    post: `Post ${loads} on Landstar`,
    unpost: `Take ${loads} off Landstar (they stay in the TMS)`,
    delete: `Delete ${loads}: off Landstar and out of the TMS`
  }[action?.bulk] || `Change ${loads}`;
  const lanes = found.filter(({ load }) => String(load?.status || '').toUpperCase() !== 'BOOKED').slice(0, 5)
    .map(({ load }) => `${load.origCity || '?'} → ${load.destCity || '?'}${load.pickupTime ? ` ${String(load.pickupTime).slice(0, 5)}` : ''}`);
  const more = count - booked > 5 ? `, and ${count - booked - 5} more` : '';
  return `${what}: ${lanes.join('; ')}${more}${booked ? `. ${booked} booked load${booked === 1 ? '' : 's'} left as is` : ''}`;
}

// Daniel tapped Do it: the orders after a change action, or { error }.
export function applyAssistantAction(customerOrdersMap, action, now = Date.now()) {
  if (!CHANGES.has(action?.type)) return { error: 'Nothing to change.' };
  const found = findActionLoad(customerOrdersMap, action);
  if (!found) return { error: `Load ${action?.loadId || ''} was not found.` };
  const stamp = new Date(now).toISOString();
  const patch = {};
  if (action.type === 'set_rate' || (action.type === 'mark_booked' && money(action.rate))) {
    if (!(Number(money(action.rate)) > 0)) return { error: 'No rate was given.' };
    Object.assign(patch, { rateInput: money(action.rate), rateSource: 'user-entered' });
  }
  if (action.type === 'mark_booked') Object.assign(patch, { status: 'BOOKED', tag: 'BOOKED', bookedAt: found.load.bookedAt || stamp });
  if (action.type === 'mark_booked' || action.type === 'set_driver') {
    if (action.driver) patch.driver = String(action.driver).trim();
    if (action.truck) patch.truck = String(action.truck).trim();
    if (action.type === 'set_driver' && !patch.driver && !patch.truck) return { error: 'No driver or truck was given.' };
  }
  if (action.type === 'add_note') {
    if (!String(action.note || '').trim()) return { error: 'The note is empty.' };
    patch.notes = [found.load.notes, `🎤 ${String(action.note).trim()}`].filter(Boolean).join('\n');
  }
  const orders = {
    ...customerOrdersMap,
    [found.customer]: customerOrdersMap[found.customer].map(load => (load === found.load ? { ...load, ...patch } : load))
  };
  return { orders, customer: found.customer, id: String(found.load.id) };
}
