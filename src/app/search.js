// Moved out of App.jsx (Daniel 2026-11-27: splitting the TMS's main file). App.jsx imports
// everything here, so it is used exactly as before.
import { editDistance } from './screenshotParsers.js';
import { cityKey, soundsLikeCity, STATES } from '../lib/assistantActions.js';

// Search box match: load #, freight bill, cities, states, ZIPs, driver, truck, notes.
// City names forgive small misspellings ("Shepardsville" finds SHEPHERDSVILLE).
function loadMatchesSearch(order, searchQuery) {
  const query = String(searchQuery || '').trim().toLowerCase();
  if (!query) return true;
  // A bare 2-letter query is a state search: match the state code exactly, not the
  // substring "ca" inside "CAnton". Check this before the loose field substring match.
  if (/^[a-z]{2}$/.test(query)) {
    const states = [order.origSt, order.destSt].map(value => String(value || '').toLowerCase());
    return states.includes(query);
  }

  const fields = [
    order.id, order.route, order.origCity, order.origSt, order.origZip,
    order.destCity, order.destSt, order.destZip, order.planningComment,
    order.driver, order.truck, order.trailer,
    order.paramountTracking?.freightBill, order.landstarAssignment?.landstarLoadId, order.landstarLoadId
  ].map(value => String(value || '').toLowerCase());
  if (fields.some(value => value.includes(query))) return true;

  // "City ST" / "City, ST" typed together: match the city and state as a pair, since no
  // single field holds the whole string.
  const stateMatch = query.match(/^(.*?)[\s,]+([a-z]{2})$/);
  if (stateMatch) {
    const cityPart = stateMatch[1].trim();
    const statePart = stateMatch[2];
    const pairs = [
      [order.origCity, order.origSt],
      [order.destCity, order.destSt]
    ].map(([city, st]) => [String(city || '').toLowerCase(), String(st || '').toLowerCase()]);
    if (pairs.some(([city, st]) => st === statePart && (!cityPart || city.includes(cityPart)))) return true;
  }

  const letters = query.replace(/[^a-z]/g, '');
  if (letters.length < 6 || letters.length !== query.replace(/\s/g, '').length) return false;
  const allowed = letters.length >= 9 ? 2 : 1;
  return [order.origCity, order.destCity]
    .map(value => String(value || '').toLowerCase().replace(/[^a-z]/g, ''))
    .some(city => city.length >= 5 && Math.abs(city.length - letters.length) <= allowed && editDistance(letters, city) <= allowed);
}

// What a driver says on a call, for when the search above finds nothing (Daniel 2026-12-10: "I'm also
// taking long looking for loads ... when a driver calls me"; none of these found anything that day):
//   a lane               "mansfield ocala", "mansfield to ocala", "tx fl", "texas to florida",
//                        "blytheville ar grapeland tx"
//   a number in groups   "193 877 777"
//   a driver's phone     "305-432-1143"
//   a city heard wrong   "blightville", "okala"
// -> what to look for, or null when the words are none of these.
const STATE_CODES = new Set(Object.values(STATES));
const digitsOf = value => String(value || '').replace(/\D/g, '');
function placeOf(tokens) {
  const text = tokens.join(' ');
  if (!text) return null;
  if (STATES[text]) return { state: STATES[text] };
  const last = tokens[tokens.length - 1];
  const lastIsState = /^[a-z]{2}$/.test(last) && STATE_CODES.has(last.toUpperCase());
  if (tokens.length === 1 && lastIsState) return { state: last.toUpperCase() };
  if (tokens.length > 1 && lastIsState) return { city: tokens.slice(0, -1).join(' '), state: last.toUpperCase() };
  return text.replace(/[^a-z]/g, '').length >= 3 ? { city: text } : null;
}

function parseSmartQuery(searchQuery) {
  const raw = String(searchQuery || '').trim().toLowerCase();
  if (!raw) return null;
  const digits = digitsOf(raw);
  if (/^[\d\s,.()#+-]+$/.test(raw)) {
    if (digits.length < 6) return null;
    return { number: digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits };
  }
  const words = raw.replace(/→|->|>/g, ' to ').replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(word => word && word !== 'from');
  if (!words.length) return null;
  const whole = words.filter(word => word !== 'to').join(' ');
  const lanes = [];
  const toAt = words.indexOf('to');
  const pair = (left, right, directional) => {
    const from = placeOf(left);
    const to = placeOf(right);
    if (from && to) lanes.push({ from, to, directional: directional || Boolean(!from.city || !to.city) });
  };
  if (toAt > 0 && toAt < words.length - 1) pair(words.slice(0, toAt), words.slice(toAt + 1).filter(word => word !== 'to'), true);
  else {
    const plain = words.filter(word => word !== 'to');
    for (let split = 1; split < plain.length; split += 1) pair(plain.slice(0, split), plain.slice(split), false);
  }
  return { lanes, city: whole.replace(/[^a-z]/g, '').length >= 5 ? whole : '' };
}

const cityKeys = new Map();
const keyOfCity = city => {
  const text = String(city || '');
  if (!cityKeys.has(text)) {
    if (cityKeys.size > 20000) cityKeys.clear();
    cityKeys.set(text, cityKey(text));
  }
  return cityKeys.get(text);
};
function placeFits(place, city, state) {
  if (place.state && String(state || '').trim().toUpperCase() !== place.state) return false;
  if (!place.city) return true;
  const have = keyOfCity(city);
  return Boolean(have) && (have.includes(keyOfCity(place.city)) || soundsLikeCity(place.city, city));
}

function loadMatchesSmartSearch(order, parsed) {
  if (!parsed) return false;
  if (parsed.number) {
    const numbers = [order.id, order.landstarLoadId, order.landstarAssignment?.landstarLoadId, order.paramountTracking?.freightBill, order.truck, order.trailer]
      .map(digitsOf).filter(Boolean);
    if (numbers.some(number => number.includes(parsed.number))) return true;
    // A phone number (7 or more digits): the driver on the load.
    const phone = digitsOf(order.driverPhone);
    return parsed.number.length >= 7 && phone.length >= 7 && phone.includes(parsed.number);
  }
  for (const lane of parsed.lanes) {
    if (placeFits(lane.from, order.origCity, order.origSt) && placeFits(lane.to, order.destCity, order.destSt)) return true;
    // Two cities said without "to": either one may be the pickup.
    if (!lane.directional && placeFits(lane.to, order.origCity, order.origSt) && placeFits(lane.from, order.destCity, order.destSt)) return true;
  }
  return Boolean(parsed.city) && (soundsLikeCity(parsed.city, order.origCity) || soundsLikeCity(parsed.city, order.destCity));
}

function getLoadSearchEntries(customerOrdersMap, selectedBroker, searchQuery, allCustomers = false) {
  const query = searchQuery.trim().toLowerCase();
  const customers = query || allCustomers ? Object.entries(customerOrdersMap) : [[selectedBroker, customerOrdersMap[selectedBroker] || []]];
  const found = customers.flatMap(([customer, loads]) => loads
    .filter(order => loadMatchesSearch(order, query))
    .map(order => ({ customer, order })));
  if (found.length || !query) return found;
  // Nothing found the usual way: a lane, a number said in groups, a phone number or a city heard wrong.
  const parsed = parseSmartQuery(query);
  if (!parsed) return found;
  return customers.flatMap(([customer, loads]) => loads
    .filter(order => loadMatchesSmartSearch(order, parsed))
    .map(order => ({ customer, order })));
}

// A number typed in full that is this load's truck, trailer, load # or freight bill (Daniel
// 2026-11-28: "let me search truck numbers"): such a match always shows, whatever filters are on.
function isExactNumberMatch(order, searchQuery) {
  const query = String(searchQuery || '').trim().toLowerCase().replace(/^#/, '');
  if (!/^[a-z0-9-]{3,}$/.test(query) || !/\d/.test(query)) return false;
  const base = value => String(value || '').trim().toLowerCase().replace(/-alt[a-z]+$/, '');
  return [order.truck, order.trailer, order.id, order.paramountTracking?.freightBill, order.landstarAssignment?.landstarLoadId, order.landstarLoadId]
    .some(value => value && base(value) === query);
}

export {
  isExactNumberMatch,
  loadMatchesSearch,
  loadMatchesSmartSearch,
  parseSmartQuery,
  getLoadSearchEntries
};
