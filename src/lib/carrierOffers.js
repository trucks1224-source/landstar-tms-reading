// AMERI carrier emails (Daniel, 2026-12-08): carriers who see an AMERI load on DAT email
// trucks1224@gmail.com ("Belle Fourche, SD to Bentonville, AR for 12/12" / "Pick Up: ...
// Drop Off: ... From load posted on DAT"). The TMS answers in that thread with the load
// information and a first offer of 78% of the posted rate, asking for their MC number.
// Daniel does not negotiate by email: when the carrier answers with their own number, the
// TMS only tells him what they offered.
import { isAmeriCustomer } from '../app/laneRates.js';

export const CARRIER_OFFER_SHARE = 0.78;
export const CARRIER_OFFER_SIGNATURE = [
  'Thank you',
  '',
  'Daniel Urdaneta',
  'Relationship over money!',
  'Independent Agent for Landstar!',
  'Cell: (484) 650-8300',
  'Email: Trucks1224@gmail.com'
].join('\n');

// Teammates who get the AMERI carrier emails in their own website TMS, from their own Gmail
// (Daniel 2026-12-09: Olga only). Matched by the Landstar email they sign in with.
export const AMERI_CARRIER_EMAIL_TEAMMATES = ['olga.castro@landstarmail.com'];
export const carrierEmailsForTeammate = email => AMERI_CARRIER_EMAIL_TEAMMATES.includes(String(email || '').trim().toLowerCase());

// A teammate's signature: name from their Landstar email ("olga.castro@..." -> "Olga Castro"),
// phone from their TMS settings.
export function buildAgentSignature({ email = '', phone = '' } = {}) {
  const name = String(email).split('@')[0].split(/[._-]+/).filter(Boolean)
    .map(part => part[0].toUpperCase() + part.slice(1).toLowerCase()).join(' ');
  const digits = String(phone || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  const shownPhone = digits.length === 10 ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : String(phone || '').trim();
  return ['Thank you', '', name || 'Landstar agent', 'Independent Agent for Landstar!',
    shownPhone ? `Cell: ${shownPhone}` : null, email ? `Email: ${email}` : null].filter(line => line !== null).join('\n');
}

const cityKey = value => String(value || '').toUpperCase()
  .replace(/\bSAINT\b/g, 'ST').replace(/\bFORT\b/g, 'FT').replace(/\bMOUNT\b/g, 'MT')
  .replace(/[^A-Z0-9]/g, '');

// "Belle Fourche, SD to Bentonville, AR for 12/12" (DAT's subject; "Re:" allowed).
// DAT also puts the posting's reference in front (Daniel 2026-12-15, "This email was not replied as well":
// "Ref # 2555145 - Aladdin, WY to Plainview, TX for 12/16" was read as the city "Ref # 2555145 - Aladdin",
// so no load matched and bluemoon carrier got no answer): the reference is not part of the city.
export function parseDatInquirySubject(subject) {
  const match = String(subject || '').replace(/^\s*(?:(?:re|fw|fwd)\s*:\s*)+/i, '')
    .replace(/^\s*ref(?:erence)?\b\s*(?:id\b|#)?\s*:?\s*[A-Za-z0-9]+\s*[-–:]\s*/i, '')
    .match(/^\s*(.+?),\s*([A-Za-z]{2})\s+to\s+(.+?),\s*([A-Za-z]{2})\s+for\s+(\d{1,2})\/(\d{1,2})\b/i);
  if (!match) return null;
  return {
    origCity: match[1].trim(), origSt: match[2].toUpperCase(),
    destCity: match[3].trim(), destSt: match[4].toUpperCase(),
    month: Number(match[5]), day: Number(match[6])
  };
}

// Carriers also write their own emails (Daniel 2026-12-09: "Alvin, TX Lovell, WY" / "Please details
// MC 1707680" got no answer): any subject naming two places, "City, ST [to] City, ST [for MM/DD]".
// City names have letters only, so ZIP codes and load numbers are never taken for a place.
// -> { origCity, origSt, destCity, destSt, month, day } (month/day null when there is no date).
export function parseLaneSubject(subject) {
  const dat = parseDatInquirySubject(subject);
  if (dat) return { ...dat, loadId: findLoadIdInSubject(subject) };
  // A load number glued to the lane ("DATK7EDO Colony, WY Saginaw, MI", 12/17: read as "EDO Colony", so the Colony load was never
  // found and the carrier got no answer): words mixing letters and digits are load numbers, never part of a city.
  const text = String(subject || '').replace(/^\s*(?:(?:re|fw|fwd)\s*:\s*)+/i, '').replace(LOAD_NUMBER_WORD, ' ');
  // Anywhere in the subject (12/09: "1209BEN1 - Colony, WY to Bentonville, AR load",
  // "Load from Belle Fourche, SD to Saginaw, MI", "Vancouver, WA to Lovell, WY 948 1 12/8").
  // A number in brackets between the two places is the truck's miles to the pickup, as DAT's search
  // shows it (Daniel 2026-12-14, "Why hasn't there been any reply to this email": NFOX Trucking's
  // "Aladdin, WY (77) Plainview, TX" was not read as a lane and got no answer).
  const match = text.match(/([A-Za-z][A-Za-z .'-]*?),\s*([A-Za-z]{2})\b\s*(?:\(\s*\d{1,4}\s*(?:mi|miles)?\.?\s*\)\s*)?(?:to\b|->|→|-|–|\/)?\s*(?:\(\s*\d{1,4}\s*(?:mi|miles)?\.?\s*\)\s*)?([A-Za-z][A-Za-z .'-]*?),\s*([A-Za-z]{2})\b(?:.*?\b(\d{1,2})\/(\d{1,2})\b)?/i);
  if (!match) return null;
  // Words in front of a city ("Can I get info on your Aladdin, WY ...") are not the city.
  const city = value => value.replace(/^.*\b(?:your|the|from|on|for|about|load|loads|lane|pick\s*up|pu)\s+(?=\S)/i, '')
    .replace(/^(?:(?:load|loads|from|the|for|to|pick\s*up|pu|lane)\s+)+/i, '').trim();
  const month = match[5] ? Number(match[5]) : null;
  const day = match[6] ? Number(match[6]) : null;
  const dated = month >= 1 && month <= 12 && day >= 1 && day <= 31;
  return {
    origCity: city(match[1]), origSt: match[2].toUpperCase(),
    destCity: city(match[3]), destSt: match[4].toUpperCase(),
    month: dated ? month : null, day: dated ? day : null,
    loadId: findLoadIdInSubject(subject)
  };
}

// An AMERI load number in the subject ("1209BEN1 - Colony, WY to ..."): DAT shows the TMS load # as
// the posting's reference, so a carrier's email can name the exact load.
// A word mixing letters and digits ("1209BEN1", "DATK7EDO"): a load number.
const LOAD_NUMBER_WORD = /\b(?=[A-Z0-9-]*\d)(?=[A-Z0-9-]*[A-Z])[A-Z0-9-]{4,}\b/gi;
// The reference DAT shows for a TMS load (api/_lib/datPosting.js: letters and digits only, first 8): "DAT-K7EDOK" -> "DATK7EDO".
export const datReferenceOf = id => String(id || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);

export function findLoadIdInSubject(subject) {
  const text = String(subject || '').toUpperCase();
  // A load the TMS made from DAT, as DAT shows it to carriers ("DATK7EDO", 12/17: Star BG got no answer).
  const datMade = text.match(/\b(DAT-?[A-Z0-9]{3,7})\b/)?.[1];
  if (datMade && /\d/.test(datMade)) return datReferenceOf(datMade);
  const lettered = text.match(/\b(\d{4}[A-Z]{3}\d{1,2})\b/)?.[1];
  if (lettered) return lettered;
  // "Ref # 2555145 - Aladdin, WY to Plainview, TX for 12/16": the 7-digit order number right after "Ref #".
  const referenced = text.match(/\bREF(?:ERENCE)?\b\s*(?:ID\b|#)?\s*:?\s*(\d{7})\b/)?.[1];
  if (referenced) return referenced;
  // A subject that is only a 7-digit AMERI order number (Daniel 2026-12-11: Larry Williams Trucking's
  // "2555983", the lane in the email: "Aladdin, WY to Bentonville, AR for Tuesday").
  return text.match(/^\s*(?:(?:RE|FW|FWD)\s*:\s*)*(?:REF(?:ERENCE)?\s*(?:ID|#)?\s*:?\s*|LOAD\s*#?\s*)?(\d{7})\s*$/)?.[1] || '';
}

// People who are never carriers asking about a load: AMERICO (lists), Landstar, brokers, DAT itself,
// teammates. Their emails can name a lane too ("Fw: Colony, WY to Loveland, CO") and must never get an offer.
const NOT_CARRIER_DOMAINS = /@(?:mineralstech\.com|landstar\.com|landstarmail\.com|landstaronline\.com|rxo\.com|rlglobal\.com|dat\.com)$/i;
const NOT_CARRIER_ADDRESSES = new Set(['trucks0221@live.com', 'trucks1224@gmail.com', 'keepontrucking@live.com', 'freightmover05@gmail.com', 'keeptrucking1@outlook.com']);
const senderEmail = from => (String(from || '').match(/<([^>]+)>/)?.[1] || String(from || '')).trim().toLowerCase();
export function isNotCarrierSender(from) {
  const email = senderEmail(from);
  return !email || NOT_CARRIER_DOMAINS.test(email) || NOT_CARRIER_ADDRESSES.has(email);
}

// One answer per carrier per load. 12/14 inbox: NFOX Trucking wrote two emails about one load 50 minutes
// apart, and Mike Wilson three in two minutes, which all three got the same answer.
// Of several emails from one carrier about one load, the ones that get no answer of their own:
// items: [{ threadId, carrier, loadKey, replied, askedAt, repliedAt }] -> Map threadId -> 'answered'
// (asked before Daniel's answer to them about that load in another email) or 'older' (a newer question
// from them is waiting: that one gets the answer). A question asked after the answer is a new question
// and is answered as before, so a carrier who writes again is never left without a reply.
export function repeatedInquiryThreads(items) {
  const groups = new Map();
  for (const item of items || []) {
    const email = senderEmail(item?.carrier);
    if (!email || !item.loadKey || !item.threadId) continue;
    const key = email + '|' + item.loadKey;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  const skip = new Map();
  const asked = item => Date.parse(item.askedAt || '') || 0;
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const lastAnswer = Math.max(0, ...group.filter(item => item.replied).map(item => Date.parse(item.repliedAt || '') || 0));
    const fresh = [];
    for (const item of group) {
      if (item.replied) continue;
      if (lastAnswer && asked(item) && asked(item) <= lastAnswer) skip.set(item.threadId, 'answered');
      else fresh.push(item);
    }
    if (fresh.length < 2) continue;
    const newest = fresh.reduce((best, item) => (asked(item) > asked(best) ? item : best), fresh[0]);
    fresh.forEach(item => { if (item !== newest) skip.set(item.threadId, 'older'); });
  }
  return skip;
}

// What a carrier's email is about. The lane in the subject; or, when the subject names no lane, the AMERI
// load number in it (Daniel 2026-12-10, "Why haven't the bots responded to this": Habeck Trucking wrote
// "1214BEA1" and "Ref ID: 1214HER1" as the subject, the lane in the email itself, and got no answer).
// The load number decides the load; the lane is read from the first lines of the email when it is there.
// A weekday named in the email ("on Monday") -> the next such day from `now` (today counts).
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
export function weekdayDate(text, now = new Date()) {
  const said = String(text || '').toLowerCase().match(/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
  if (!said) return null;
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  date.setDate(date.getDate() + ((WEEKDAYS.indexOf(said[1]) - date.getDay() + 7) % 7));
  return { month: date.getMonth() + 1, day: date.getDate() };
}

export function parseCarrierInquiry(subject, body, now = new Date()) {
  const lane = parseLaneSubject(subject);
  if (lane) return lane;
  const loadId = findLoadIdInSubject(subject);
  // Only one place in the subject (Daniel 2026-12-11: "Colony, WY", the email: "What are the details on
  // your Colony, WY to Sanger, TX load on Monday?"): the lane from the email, when it starts at that place.
  const place = String(subject || '').replace(/^\s*(?:(?:re|fw|fwd)\s*:\s*)+/i, '').match(/([A-Za-z][A-Za-z .'-]*?),\s*([A-Za-z]{2})\b/);
  if (!loadId && place) {
    const firstLines = authoredText(body).split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(0, 5);
    const fromBody = firstLines.map(line => parseLaneSubject(line)).find(Boolean);
    const cityKeyOf = value => String(value || '').toUpperCase().replace(/[^A-Z]/g, '');
    if (fromBody && cityKeyOf(fromBody.origCity).endsWith(cityKeyOf(place[1])) && fromBody.origSt === place[2].toUpperCase()) {
      const weekday = fromBody.month ? null : weekdayDate(firstLines.join(' '), now);
      return { ...fromBody, origCity: place[1].trim(), ...(weekday ? { ...weekday, dayGuessed: true } : {}), loadId: '' };
    }
  }
  if (!loadId) return null;
  const written = authoredText(body).split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(0, 4)
    .map(line => parseLaneSubject(line)).find(Boolean) || null;
  return {
    origCity: written?.origCity || '', origSt: written?.origSt || '', destCity: written?.destCity || '', destSt: written?.destSt || '',
    month: written?.month ?? null, day: written?.day ?? null, loadId
  };
}

// A carrier asking about a load: DAT's own inquiry, or a carrier's email whose subject names a lane or
// an AMERI load number.
export function isCarrierInquiry(subject, body, from) {
  if (isNotCarrierSender(from)) return false;
  return isDatInquiry(subject, body) || Boolean(parseCarrierInquiry(subject, body));
}

// AMERI load numbers as they stand in a subject ("1214BEA1"): what the email search is given, so an
// email with only the load number as its subject is found.
export const isAmeriLoadNumber = id => /^(?:\d{4}[A-Z]{3}\d{1,2}|\d{7})$/.test(String(id || '').toUpperCase().trim());

// A carrier's DAT inquiry: DAT's subject plus "From load posted on DAT" (or Pick Up / Drop Off) in the body.
export function isDatInquiry(subject, body) {
  if (!parseDatInquirySubject(subject)) return false;
  const text = String(body || '');
  return /posted\s+on\s+DAT/i.test(text) || (/pick\s*up\s*:/i.test(text) && /drop\s*off\s*:/i.test(text));
}

// The carrier's own words, without the quoted email under them.
export function authoredText(body) {
  return String(body || '')
    .split(/\r?\n\s*(?:On .{0,200}?wrote:|-{2,}\s*Original Message|From:\s|Sent from my |_{5,})|\r?\n>/i)[0]
    .trim();
}

export function findMcNumber(text) {
  // Brackets, braces and stars around the number are skipped ("MC {{ 836389 }}", "MC *{{* 836389 *}}*").
  return String(text || '').match(/\b(?:MC|M\.C\.)\s*(?:#|number|num|no\.?)?[\s:#*{}()[\]-]*(\d{4,8})\b/i)?.[1] || '';
}

// The rate a carrier asks for in their reply: "$2,100", "2100 all in", "can do it for 1900",
// "need 2.3k". Returns a whole-dollar number, or null when no rate is written.
export function findCarrierRate(text) {
  const words = authoredText(text).replace(/\b(?:MC|M\.C\.|DOT|USDOT)\s*(?:#|number|no\.?)?\s*[:#-]?\s*\d+/gi, ' ');
  const inRange = value => (value >= 300 && value <= 20000 ? Math.round(value) : null);
  const dollars = words.match(/\$\s*(\d{1,2}(?:,\d{3})+|\d{3,5})(?:\.\d{1,2})?/);
  if (dollars) return inRange(Number(dollars[1].replace(/,/g, '')));
  const thousands = words.match(/\b(\d{1,2}(?:\.\d{1,2})?)\s*k\b/i);
  if (thousands) return inRange(Number(thousands[1]) * 1000);
  const worded = words.match(/\b(?:rate|for|at|do|need|want|counter|offer|about|is|of)\s*(?:it\s+)?(?:for\s+)?(\d{1,2},\d{3}|\d{3,5})\b(?!\s*(?:mi|miles|lbs|pounds|am|pm))/i)
    || words.match(/\b(\d{1,2},\d{3}|\d{3,5})\s*(?:all\s*in|flat|usd|dollars|bucks)\b/i);
  return worded ? inRange(Number(worded[1].replace(/,/g, ''))) : null;
}

// The pickup day of a load as a date (local midnight), or null.
const pickupDate = load => {
  const match = String(load?.pickupTime || load?.puDate || '').match(/\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/);
  if (!match) return null;
  const year = match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]);
  return new Date(year, Number(match[1]) - 1, Number(match[2]));
};

const pickupMonthDay = load => {
  const match = String(load?.pickupTime || load?.puDate || '').match(/\b(\d{1,2})\/(\d{1,2})\b/);
  return match ? { month: Number(match[1]), day: Number(match[2]) } : null;
};

// DAT shows a Colony, WY pickup as Belle Fourche, SD, Aladdin, WY or Colony, WY (Daniel, 2026-12-08).
const ORIGIN_GROUPS = [['COLONY|WY', 'ALADDIN|WY', 'BELLEFOURCHE|SD']];
const placeKey = (city, st) => `${cityKey(city)}|${String(st || '').toUpperCase().trim()}`;
const samePickupPlace = (a, b) => a === b || ORIGIN_GROUPS.some(group => group.includes(a) && group.includes(b));

// The AMERI load a DAT inquiry is about: same pickup place and pickup day, and the same delivery
// city (or, when DAT names a nearby city, the only load that day going to that state).
// Open loads come first (a booked one is still found, so a carrier's later reply can be shown).
// No date in the email (a carrier's own subject): the soonest load on that lane from today on.
export function findAmeriLoadForInquiry(customerOrdersMap, inquiry, now = new Date()) {
  if (!inquiry) return null;
  // The load # from the subject names the exact load (when it is an AMERI load still on the lane).
  if (inquiry.loadId) {
    for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
      if (!isAmeriCustomer(customer) || !Array.isArray(loads)) continue;
      // Or as DAT shows it: the TMS's DAT-made numbers are cut to 8 letters and digits there ("DATK7EDO" = DAT-K7EDOK).
      const load = loads.find(item => String(item?.id || '').toUpperCase() === inquiry.loadId)
        || (/^DAT/.test(inquiry.loadId) ? loads.find(item => /^DAT/i.test(String(item?.id || '')) && datReferenceOf(item.id) === inquiry.loadId) : null);
      if (load) return { customer, load };
    }
  }
  const dated = Boolean(inquiry.month && inquiry.day);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const candidates = [];
  const origin = placeKey(inquiry.origCity, inquiry.origSt);
  for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
    if (!isAmeriCustomer(customer) || !Array.isArray(loads)) continue;
    for (const load of loads) {
      const pickup = pickupMonthDay(load);
      if (!pickup) continue;
      if (dated && (pickup.month !== inquiry.month || pickup.day !== inquiry.day)) continue;
      if (!dated && !(pickupDate(load) >= today)) continue;
      if (!samePickupPlace(placeKey(load.origCity, load.origSt), origin)) continue;
      if (String(load.destSt || '').toUpperCase() !== inquiry.destSt) continue;
      candidates.push({ customer, load });
    }
  }
  // A day worked out from a weekday ("on Monday") with no load that day: the soonest load on the lane.
  if (!candidates.length && dated && inquiry.dayGuessed) return findAmeriLoadForInquiry(customerOrdersMap, { ...inquiry, month: null, day: null, dayGuessed: false }, now);
  const exact = candidates.filter(({ load }) => cityKey(load.destCity) === cityKey(inquiry.destCity));
  const sameState = new Set(candidates.map(({ load }) => cityKey(load.destCity)));
  const matches = (exact.length ? exact : sameState.size === 1 ? candidates : [])
    .sort((a, b) => (pickupDate(a.load) || 0) - (pickupDate(b.load) || 0));
  return matches.find(match => match.load.status !== 'BOOKED' && !match.load.coveredAt) || matches[0] || null;
}

const money = value => `$${Math.round(value).toLocaleString('en-US')}`;
const titleCase = value => String(value || '').toLowerCase().replace(/\b[a-z]/g, letter => letter.toUpperCase());

function describeWindow(text) {
  const match = String(text || '').match(/\b(\d{1,2}\/\d{1,2})(?:\/\d{2,4})?(?:\s+(\d{2})(\d{2})(?:\s*-\s*(\d{2})(\d{2}))?)?/);
  if (!match) return String(text || '').trim();
  const time = (h, m) => {
    const hour = Number(h);
    return `${hour % 12 || 12}:${m} ${hour < 12 ? 'AM' : 'PM'}`;
  };
  if (match[4]) return `${match[1]}, open ${time(match[2], match[3])} to ${time(match[4], match[5])}`;
  if (match[2]) return `${match[1]} at ${time(match[2], match[3])}`;
  return match[1];
}

function equipmentLabel(load) {
  const code = String(load?.eCode || '').toUpperCase();
  if (code === 'F' || code.startsWith('F')) return 'Flatbed';
  if (code === 'R') return 'Reefer';
  if (code === 'VR') return 'Dry van (reefer OK)';
  return 'Dry van';
}

// The first offer: 78% of the rate the load is posted at.
export function getCarrierOffer(load, postedRate) {
  const posted = Number(String(postedRate ?? load?.rateInput ?? '').replace(/[$,]/g, ''));
  return posted > 0 ? Math.round(posted * CARRIER_OFFER_SHARE) : 0;
}

// The reply to the carrier: load information, the 78% offer, and a request for their MC number.
// AMERI loads out of Colony WY (and its DAT names) and York PA are cat litter (Daniel 2026-12-09).
const CAT_LITTER_ORIGINS = [...ORIGIN_GROUPS[0], 'YORK|PA'];
export function carrierCommodity(load) {
  return CAT_LITTER_ORIGINS.includes(placeKey(load?.origCity, load?.origSt)) ? 'Cat litter' : '';
}

// Daniel 2026-12-09: "Target rate" instead of "Rate: ... all in", and the commodity line.
export function buildCarrierOfferEmail(load, offer, { mc = '', signature = CARRIER_OFFER_SIGNATURE } = {}) {
  const pickupPlace = `${titleCase(load.origCity)}, ${String(load.origSt || '').toUpperCase()}`;
  const deliveryPlace = `${titleCase(load.destCity)}, ${String(load.destSt || '').toUpperCase()}`;
  const pickup = describeWindow(load.pickupTime || load.puDate);
  const delivery = describeWindow(load.deliveryTime || load.delDate);
  const lines = [
    'Hello,',
    '',
    'Thank you for reaching out! Here is the load information:',
    '',
    `Pick up: ${pickupPlace}${pickup ? ` - ${pickup}` : ''} (first come, first served)`,
    `Delivery: ${deliveryPlace}${delivery ? ` - ${delivery}` : ' - by appointment'}`,
    `Equipment: ${equipmentLabel(load)}`,
    carrierCommodity(load) ? `Commodity: ${carrierCommodity(load)}` : null,
    load.weight ? `Weight: ${String(load.weight).replace(/^(\d{2})(\d{3})\b/, '$1,$2')}` : null,
    load.miles ? `Miles: ${load.miles}` : null,
    String(load.commodity || '').toUpperCase() === 'HAZMAT' ? 'HAZMAT: hazmat endorsement and placards required' : null,
    'One pick, one drop.',
    '',
    `Target rate: ${money(offer)}`,
    '',
    mc ? `I have your MC number as ${mc}. Please let me know if this works for you.`
      : 'Please send me your MC number and let me know if this works for you.',
    '',
    signature
  ];
  return lines.filter(line => line !== null).join('\n');
}

// Short line for the alert when a carrier answers the offer.
export function describeCarrierAnswer({ carrier, rate, mc, offer }) {
  const who = String(carrier || 'Carrier').replace(/<[^>]*>/, '').replace(/"/g, '').trim() || 'Carrier';
  const ask = rate ? `asks ${money(rate)}` : 'replied (no rate written)';
  return `${who} ${ask}${offer ? ` (you offered ${money(offer)})` : ''}${mc ? ` · MC ${mc}` : ''}`;
}

export { isAmeriCustomer };

// ---------- "Is this load still available?" to the AMERICO contact (2026-12-08) ----------
// Once a carrier answers the offer, Daniel asks the AMERICO person who sent that list (Teresa or
// Tego, picked when the list is pasted) whether the load is still available. Never the rate.
// It waits for his Send, and Send stays locked until he confirms the carrier's MC number.
export const AMERI_CONTACTS = {
  teresa: { name: 'Teresa', email: 'teresa.merritt@mineralstech.com' },
  tego: { name: 'Tego', email: 'tego.grimes@mineralstech.com' }
};

export const ameriContactKey = value => (Object.hasOwn(AMERI_CONTACTS, String(value || '').toLowerCase()) ? String(value).toLowerCase() : '');

export function buildAmeriAvailabilityEmail(load, contactKey, now = new Date(), { signature = CARRIER_OFFER_SIGNATURE } = {}) {
  const contact = AMERI_CONTACTS[ameriContactKey(contactKey)];
  if (!contact) return null;
  const place = (city, st) => `${titleCase(city)}, ${String(st || '').toUpperCase()}`;
  const day = String(load.pickupTime || load.puDate || '').match(/\b(\d{1,2}\/\d{1,2})\b/)?.[1] || '';
  const order = String(load.planningComment || '').match(/AMERI order\s*(\d+)/i)?.[1] || '';
  const greeting = now.getHours() < 12 ? 'Good morning' : 'Good afternoon';
  const text = [
    `${greeting} ${contact.name},`,
    '',
    `Is the load from ${place(load.origCity, load.origSt)} to ${place(load.destCity, load.destSt)}${day ? ` picking up ${day}` : ''}${order ? ` (order ${order})` : ''} still available?`,
    '',
    signature
  ].join('\n');
  const subject = `${String(load.origCity || '').toUpperCase()}, ${String(load.origSt || '').toUpperCase()} → ${String(load.destCity || '').toUpperCase()}, ${String(load.destSt || '').toUpperCase()}${day ? ` ${day}` : ''}`;
  return { to: contact.email, contactName: contact.name, subject, text };
}

// FMCSA carrier check (api/_lib/fmcsa.js) as one line for the TMS:
// "✅ MC 441786 PRB TRANSPORTATION LLC (DOT 123): liability insurance $1,000,000 on file · 3 truck(s)".
export function describeCarrierCheck(check) {
  if (!check) return '';
  if (check.error) return `MC check unavailable: ${check.error}`;
  const icon = check.level === 'ok' ? '✅' : check.level === 'warn' ? '⚠️' : '⛔';
  const who = `MC ${check.mc}${check.name ? ` ${check.name}` : ''}${check.dot ? ` (DOT ${check.dot})` : ''}`;
  return `${icon} ${who}: ${[...(check.problems || []), ...(check.notes || [])].join(' · ')}`;
}
