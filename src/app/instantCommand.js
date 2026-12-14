// ⚡ Instant commands (Daniel 2026-12-11, "how can I make my assistant faster" -> "Yes, build them"):
// an answer from the AI takes about 6 seconds. A sentence that says exactly one clear thing is
// understood right here instead, with no wait:
//   "post 24972030" · "take 24972030 off Landstar" · "set 24972030 to 2500" · "cancel 24972030"
//   "add a note to 24972030: driver called" · "what's open going to Texas tomorrow"
// Only when the whole sentence fits one of these shapes AND the load number is a load in the TMS;
// anything else (a lane, "it", a misheard word, a question) goes to the AI as before. Changes still
// show the Do it card first, so a wrong reading is seen before anything happens.
// Tested in instantCommand.test.js.
import { findActionLoad, STATES } from '../lib/assistantActions.js';
import { getLoadSearchEntries } from './search.js';

const NUM = '(?:the\\s+)?(?:load|order|landstar)?\\s*(?:number|no\\.?|#)?\\s*([a-z0-9][a-z0-9 #-]{1,26}?)';
const END = '\\s*[.!]?$';
const PLEASE = '^(?:please\\s+|can you\\s+|could you\\s+)?';
const COMMANDS = [
  // An offer first: "put an offer on ... at 2500" is not a rate change (12/11).
  { type: 'send_offer', shape: new RegExp(`${PLEASE}(?:put\\s+(?:in\\s+)?(?:an?\\s+)?offer\\s+(?:on|for)|send\\s+(?:an?\\s+)?offer\\s+(?:on|for)|offer(?:\\s+on)?)\\s+${NUM}(?:\\s+(?:at|for)\\s+\\$?\\s*(\\d{1,2},?\\d{3}|\\d{3})(?:\\s*dollars)?)?${END}`, 'i') },
  { type: 'post_load', shape: new RegExp(`${PLEASE}(?:post|repost|export)\\s+${NUM}(?:\\s+(?:on|to|onto)\\s+landstar)?${END}`, 'i') },
  { type: 'post_load', shape: new RegExp(`${PLEASE}put\\s+${NUM}\\s+(?:back\\s+)?(?:on|up on|onto)\\s+landstar${END}`, 'i') },
  { type: 'unpost_load', shape: new RegExp(`${PLEASE}(?:unpost|un-post)\\s+${NUM}${END}`, 'i') },
  { type: 'unpost_load', shape: new RegExp(`${PLEASE}(?:take|pull|remove)\\s+${NUM}\\s+(?:off|off of|down from|from)\\s+landstar${END}`, 'i') },
  { type: 'set_rate', shape: new RegExp(`${PLEASE}(?:set|change|make|put|raise|lower)\\s+(?:the\\s+rate\\s+(?:on|of|for)\\s+)?${NUM}\\s+(?:to|at)\\s+\\$?\\s*(\\d{1,2},?\\d{3}|\\d{3})(?:\\s*dollars)?${END}`, 'i') },
  { type: 'delete_load', shape: new RegExp(`${PLEASE}(?:delete|cancel)\\s+${NUM}${END}`, 'i') },
  { type: 'add_note', shape: new RegExp(`${PLEASE}add\\s+(?:a\\s+)?note\\s+(?:to|on)\\s+${NUM}\\s*(?::|,|-|that says|saying)\\s*(.{2,300})$`, 'i') }
];

// The load number as said ("24 972 030", "load # 2274611", "1214 her 1") -> the id to look for, or ''.
function saidLoadId(raw) {
  const text = String(raw || '').trim();
  if (!/\d/.test(text) || !/^[a-z0-9 #-]+$/i.test(text)) return '';
  if (/^[\d\s#-]+$/.test(text)) return text.replace(/\D/g, '');
  return text.replace(/[\s#]/g, '');
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const asDate = date => `${String(date.getMonth() + 1).padStart(2, '0')}/${String(date.getDate()).padStart(2, '0')}/${date.getFullYear()}`;

const ACTION_BLANK = { customer: '', loadId: '', rate: '', driver: '', truck: '', note: '', dates: [], post: false, deliveryDays: '', bulk: '' };

// -> { action, found } for one clear change on one load, or null.
export function instantAction(customerOrdersMap, text) {
  const words = String(text || '').trim().replace(/\s+/g, ' ');
  if (!words || words.includes('?')) return null;
  for (const { type, shape } of COMMANDS) {
    const match = words.match(shape);
    if (!match) continue;
    const loadId = saidLoadId(match[1]);
    if (loadId.length < 2) return null;
    const found = findActionLoad(customerOrdersMap, { loadId });
    if (!found) return null;
    const action = { ...ACTION_BLANK, type, customer: found.customer, loadId: String(found.load.id) };
    if (type === 'set_rate') {
      const rate = Number(String(match[2]).replace(/\D/g, ''));
      if (!(rate >= 100 && rate <= 99999)) return null;
      action.rate = String(rate);
    }
    if (type === 'add_note') action.note = String(match[2]).trim();
    if (type === 'send_offer' && match[2]) {
      const rate = Number(String(match[2]).replace(/\D/g, ''));
      if (!(rate >= 100 && rate <= 99999)) return null;
      action.rate = String(rate);
    }
    return { action, found };
  }
  return null;
}

// 📅 The same load on several days (Daniel 2026-12-14: "Blytheville AR to Vonore TN Post one Tuesday
// Wednesday Thursday" waited 5 seconds for the AI and its card was dropped): a load number or a lane, then
// post / copy and the days. The days are worked out here (the next such day, today counts) and the card
// names them ("Tue 12/15, Wed 12/16, Thu 12/17") before anything is made. "post one" also posts them.
const DAY_WORD = '(?:today|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday)';
const COPY_SHAPE = new RegExp(`^(.{3,80}?)[\\s,.:;-]+(post|copy|make|put)\\s+(?:me\\s+)?(?:one|it|a copy|another|another one|that|them)?\\s*(?:up\\s+)?(?:for|on|to)?\\s*((?:${DAY_WORD}(?:\\s*,?\\s*(?:and\\s+)?)?)+)\\s*[.!]?$`, 'i');
const COPY_NUMBER_FIRST = new RegExp(`^(?:please\\s+)?(post|copy)\\s+(.{3,60}?)\\s+(?:for|on|to)\\s+((?:${DAY_WORD}(?:\\s*,?\\s*(?:and\\s+)?)?)+)\\s*[.!]?$`, 'i');
const pickupDay = load => {
  const match = String(load?.pickupTime || load?.puDate || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  return match ? new Date(match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]), Number(match[1]) - 1, Number(match[2])).getTime() : 0;
};
const laneKey = load => `${String(load.origCity || '').toUpperCase()}|${String(load.origSt || '').toUpperCase()}|${String(load.destCity || '').toUpperCase()}|${String(load.destSt || '').toUpperCase()}`;
// The load meant: a load number, or a lane that is one lane of one customer (its newest pickup day).
function copySource(customerOrdersMap, said) {
  const words = String(said || '').trim().replace(/^(?:the\s+|my\s+)/i, '');
  if (/\d/.test(words)) {
    const loadId = saidLoadId(words.replace(/^(?:load|order)\s*(?:number|#)?\s*/i, ''));
    return loadId.length >= 2 ? findActionLoad(customerOrdersMap, { loadId }) : null;
  }
  const lane = instantLane(words);
  let entries;
  if (lane && lane.search.originStates.length) {
    const same = (a, b) => !b || String(a || '').toUpperCase() === String(b).toUpperCase();
    const { originCities: [origCity], originStates: [origSt], destCities: [destCity], destStates: [destSt] } = lane.search;
    entries = Object.entries(customerOrdersMap || {}).flatMap(([customer, loads]) => (loads || [])
      .filter(load => load && same(load.origCity, origCity) && same(load.origSt, origSt) && same(load.destCity, destCity) && same(load.destSt, destSt))
      .map(load => ({ customer, load })));
  } else {
    if (!/\bto\b/i.test(words)) return null;
    entries = getLoadSearchEntries(customerOrdersMap || {}, '', words, true).map(({ customer, order }) => ({ customer, load: order }));
  }
  entries = entries.filter(({ load }) => String(load.status || '').toUpperCase() !== 'ENT');
  if (!entries.length) return null;
  // More than one customer or lane: not clear which load, the AI asks.
  if (new Set(entries.map(({ customer, load }) => `${customer}|${laneKey(load)}`)).size !== 1) return null;
  return entries.sort((a, b) => pickupDay(b.load) - pickupDay(a.load))[0];
}
export function instantCopy(customerOrdersMap, text, now = new Date()) {
  const words = String(text || '').trim().replace(/\s+/g, ' ');
  if (!words || words.includes('?') || /\bnext\b|\bevery\b|\bweek\b/i.test(words)) return null;
  let said; let verb; let days;
  const numberFirst = words.match(COPY_NUMBER_FIRST);
  const laneFirst = words.match(COPY_SHAPE);
  if (numberFirst && /\d/.test(numberFirst[2])) [, verb, said, days] = numberFirst;
  else if (laneFirst) [, said, verb, days] = laneFirst;
  else return null;
  const dates = [];
  for (const word of days.toLowerCase().match(new RegExp(DAY_WORD, 'g')) || []) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (word === 'tomorrow') day.setDate(day.getDate() + 1);
    else if (word !== 'today') day.setDate(day.getDate() + (WEEKDAYS.indexOf(word) - day.getDay() + 7) % 7);
    const date = asDate(day);
    if (!dates.includes(date)) dates.push(date);
  }
  if (!dates.length) return null;
  const found = copySource(customerOrdersMap, said);
  if (!found) return null;
  return { action: { ...ACTION_BLANK, type: 'copy_load', customer: found.customer, loadId: String(found.load.id), dates, post: /^post$/i.test(verb) }, found };
}

// 🔎 A plain search by status, equipment, states and day ("what's open going to Texas tomorrow",
// "any open reefer loads from Georgia to Florida", "booked loads tomorrow"). Cities and everything
// else go to the AI.
const LEAD = /^(?:please\s+)?(?:what(?:'s| is|s)?|what do (?:i|we) have|show(?: me)?|list|find(?: me)?|give me|get me|any(?:thing)?|do (?:i|we) have(?: any(?:thing)?)?|are there any|is there anything)\s+/i;
const STATE_CODES = new Set(Object.values(STATES));
const EQUIPMENT = { van: 'van', vans: 'van', reefer: 'reefer', reefers: 'reefer', flatbed: 'flatbed', flatbeds: 'flatbed', flat: 'flatbed', flats: 'flatbed', hazmat: 'hazmat', haz: 'hazmat' };

const BLANK_SEARCH = { statuses: [], originStates: [], destStates: [], originCities: [], destCities: [], pickupDates: [], equipment: '', customer: '', posted: '', minRate: '', maxRate: '', driver: '', radiusMiles: '', sort: '' };

// -> { search, words } (words: the search said back, for the reply) or null.
export function instantSearch(text, now = new Date()) {
  const clean = String(text || '').toLowerCase().replace(/[?.!,]/g, ' ').replace(/\s+/g, ' ').trim().replace(LEAD, '');
  const tokens = clean.split(' ').filter(Boolean);
  if (!tokens.length || tokens.length > 16) return null;
  let at = 0;
  const next = (count = 1) => tokens.slice(at, at + count).join(' ');
  const search = { ...BLANK_SEARCH, statuses: [], originStates: [], destStates: [], pickupDates: [] };
  const said = [];
  const state = () => {
    for (const size of [2, 1]) {
      const words = next(size);
      if (size > tokens.length - at) continue;
      const code = STATES[words] || (size === 1 && STATE_CODES.has(words.toUpperCase()) ? words.toUpperCase() : '');
      if (code) { at += size; return code; }
    }
    return '';
  };
  const states = () => {
    const list = [];
    for (;;) {
      const code = state();
      if (!code) break;
      list.push(code);
      if (['or', 'and'].includes(tokens[at]) && at + 1 < tokens.length) at += 1; else break;
    }
    return list;
  };
  while (['the', 'my', 'all', 'our'].includes(tokens[at])) at += 1;
  if (['open', 'available'].includes(tokens[at])) { search.statuses = ['OPEN']; said.push('open'); at += 1; }
  else if (tokens[at] === 'booked') { search.statuses = ['BOOKED']; said.push('booked'); at += 1; }
  else return null;
  if (next(2) === 'power only') { search.equipment = 'power only'; said.push('power only'); at += 2; }
  else if (EQUIPMENT[tokens[at]]) { search.equipment = EQUIPMENT[tokens[at]]; said.push(search.equipment); at += 1; }
  if (['loads', 'load', 'ones', 'freight'].includes(tokens[at])) at += 1;
  said.push('loads');
  while (at < tokens.length) {
    const before = at;
    if (['going', 'that', 'are', 'is', 'headed', 'heading', 'picking', 'pickup', 'up', 'pick', 'on', 'for', 'delivering', 'which'].includes(tokens[at])) { at += 1; continue; }
    if (tokens[at] === 'from' || tokens[at] === 'leaving' || next(2) === 'out of') {
      at += next(2) === 'out of' ? 2 : 1;
      const list = states();
      if (!list.length) return null;
      search.originStates.push(...list);
      said.push(`from ${list.join(' or ')}`);
      continue;
    }
    if (tokens[at] === 'to' || tokens[at] === 'into') {
      at += 1;
      const list = states();
      if (!list.length) return null;
      search.destStates.push(...list);
      said.push(`to ${list.join(' or ')}`);
      continue;
    }
    if (tokens[at] === 'today' || tokens[at] === 'tomorrow' || WEEKDAYS.includes(tokens[at])) {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      if (tokens[at] === 'tomorrow') day.setDate(day.getDate() + 1);
      else if (tokens[at] !== 'today') day.setDate(day.getDate() + (WEEKDAYS.indexOf(tokens[at]) - day.getDay() + 7) % 7);
      search.pickupDates.push(asDate(day));
      said.push(`picking up ${tokens[at] === 'today' || tokens[at] === 'tomorrow' ? tokens[at] : `${tokens[at][0].toUpperCase()}${tokens[at].slice(1)}`}`);
      at += 1;
      continue;
    }
    if (at === before) return null;
  }
  if (!search.originStates.length && !search.destStates.length && !search.pickupDates.length && !search.equipment) return null;
  return { search, words: said.join(' ') };
}

// 🛣 A lane said with its states (Daniel 2026-12-14; his most asked question, and each one waited 2 to 5
// seconds for the AI): "Laredo Texas going to Jacksonville Florida", "Florence KY to Miami FL tomorrow",
// "going to Maryland", "Martinsburg WV going to Maryland". Open loads on that lane, found on the page.
// Each place needs its state (a city alone is left to the load finder and the AI); numbers, questions
// and requests to do something are not lanes.
const NOT_A_LANE = /\d|\b(post|repost|unpost|book|create|make|add|copy|set|change|raise|lower|delete|cancel|remove|text|call|send|email|mark|put|move|offer|note|rate|how|who|when|where|why|does|did|can|could|should|tell)\b/i;
// Two letters that are also everyday words: only a state when a city comes before them.
const WORD_CODES = new Set(['in', 'or', 'me', 'hi', 'ok', 'oh', 'la', 'pa', 'ma', 'id', 'de', 'co', 'al', 'mo', 'ms', 'md']);
const NOT_CITY_WORDS = new Set(['i', 'you', 'we', 'he', 'she', 'they', 'it', 'a', 'an', 'the', 'though', 'thought', 'think', 'do', 'have', 'has', 'need', 'want', 'got',
  'is', 'are', 'was', 'any', 'anything', 'something', 'one', 'that', 'this', 'there', 'here', 'what', 'which', 'and', 'or', 'but', 'just', 'like', 'driver', 'truck', 'load', 'loads']);
const titleCase = words => words.map(word => word[0].toUpperCase() + word.slice(1)).join(' ');
function lanePlace(tokens) {
  if (!tokens.length || tokens.length > 5) return null;
  for (const size of [2, 1]) {
    if (tokens.length < size) continue;
    const tail = tokens.slice(-size).join(' ');
    const city = tokens.slice(0, -size);
    const code = STATES[tail] || (size === 1 && STATE_CODES.has(tail.toUpperCase()) && (city.length || !WORD_CODES.has(tail)) ? tail.toUpperCase() : '');
    if (!code) continue;
    // Words no city has ("I thought Arkansas going to..."): a sentence, left to the AI.
    if (city.some(word => !/^[a-z'.-]+$/.test(word) || NOT_CITY_WORDS.has(word)) || city.length > 3) return null;
    return { city: titleCase(city), state: code };
  }
  return null;
}
export function instantLane(text, now = new Date()) {
  const raw = String(text || '');
  if (raw.includes('?') || NOT_A_LANE.test(raw)) return null;
  let tokens = raw.toLowerCase().replace(/[.!,]/g, ' ').replace(/→|->/g, ' to ').replace(/\s+/g, ' ').trim().replace(LEAD, '').split(' ').filter(Boolean);
  while (['open', 'available', 'loads', 'load', 'the', 'my', 'from', 'leaving'].includes(tokens[0])) tokens = tokens.slice(1);
  if (!tokens.length || tokens.length > 12) return null;
  // The day at the end: "tomorrow", "for Tuesday", "picking up Monday".
  const pickupDates = [];
  let dayWord = '';
  const last = tokens[tokens.length - 1];
  if (last === 'today' || last === 'tomorrow' || WEEKDAYS.includes(last)) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (last === 'tomorrow') day.setDate(day.getDate() + 1);
    else if (last !== 'today') day.setDate(day.getDate() + (WEEKDAYS.indexOf(last) - day.getDay() + 7) % 7);
    pickupDates.push(asDate(day));
    dayWord = last === 'today' || last === 'tomorrow' ? last : titleCase([last]);
    tokens = tokens.slice(0, -1);
    while (['for', 'on', 'up', 'picking', 'pickup', 'pick'].includes(tokens[tokens.length - 1])) tokens = tokens.slice(0, -1);
  }
  const toAt = tokens.findIndex(word => word === 'to' || word === 'into');
  if (toAt < 0 || toAt === tokens.length - 1) return null;
  let left = tokens.slice(0, toAt);
  if (['going', 'headed', 'heading', 'delivering'].includes(left[left.length - 1])) left = left.slice(0, -1);
  const from = left.length ? lanePlace(left) : null;
  const to = lanePlace(tokens.slice(toAt + 1));
  if (!to || (left.length && !from)) return null;
  const search = {
    ...BLANK_SEARCH, statuses: ['OPEN'], pickupDates,
    originCities: from?.city ? [from.city] : [], originStates: from ? [from.state] : [],
    destCities: to.city ? [to.city] : [], destStates: [to.state]
  };
  const name = place => (place.city ? `${place.city}, ${place.state}` : place.state);
  const words = `open loads ${from ? `from ${name(from)} ` : ''}to ${name(to)}${dayWord ? ` picking up ${dayWord}` : ''}`;
  return { search, words };
}

// -> null (not a clear command: ask the AI), { kind: 'action', action, found }, or
//    { kind: 'search', answer } where answer has the AI's shape (reply with {count}, search, action).
export function instantCommand(customerOrdersMap, text, now = new Date()) {
  const change = instantCopy(customerOrdersMap, text, now) || instantAction(customerOrdersMap, text);
  if (change) return { kind: 'action', ...change };
  const found = instantSearch(text, now) || instantLane(text, now);
  if (found) return { kind: 'search', answer: { reply: `{count} ${found.words}.`, search: found.search, action: { ...ACTION_BLANK, type: 'show_loads' } } };
  return null;
}
