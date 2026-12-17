// Moved out of App.jsx (Daniel 2026-11-27: splitting the TMS's main file). App.jsx imports
// everything here, so it is used exactly as before.
import { normalizeCustomerName } from '../lib/trackingEmails.js';
import { isAmeriCustomer, fixedLaneRates, ameriMenardsStops, ameriPickupHours, applyAmeriLoadDefaults, fixedLaneEquipment } from './laneRates.js';
import { stateCodes, editDistance } from './screenshotParsers.js';

// ==========================================
// CITY/STATE GRID SCREENSHOTS (AMERI 18347- ATZ and other shipper-portal lists)
// ==========================================
// Columns: Origin city | Origin state | Dest city | Dest st | Early P/U dt | Early del dt.
// No load numbers. OCR of these grids is noisy (2026-11-25, AMERI screenshots): cell borders
// read as "[" or "|", spaces vanish ("SANTJAMES"), states garble ("hz" = AZ, "JL" = IL,
// "|A" = IA, "Wv" = WY) and highlighted rows lose their slashes ("1124120260600" =
// 11/24/2026 0600). Each city is matched to a real place: the customer's rate-sheet lanes
// first, then the ZIP database's cities in that state (or nearby state codes).
// The header as OCR reads it, misreadings included (Daniel 2026-12-04: Jorge's small AMERI picture
// came out "ongin city ongin state |oest ty vest si.."), or, with no header at all, three or more
// rows shaped like the list: "CITY ST CITY ST 12/04/2026 0600 12/06/2026 0500".
const CITY_GRID_ROW = /[A-Z][A-Z .'-]+\s+[|\[(]?[A-Z]{2}\b.*\d{1,2}[/1Il|]?\d{2}[/1Il|]20\d{2}.*\d{1,2}[/1Il|]?\d{2}[/1Il|]20\d{2}/;
function isCityGridScreenshot(lineTexts) {
  const lines = (lineTexts || []).map(text => String(text || ''));
  if (lines.some(text => /(origin|ongin|orgin|onigin|0rigin)\s*c\w*/i.test(text) && /(dest|oest|vest|desi)/i.test(text))) return true;
  return lines.filter(text => CITY_GRID_ROW.test(text)).length >= 3;
}

const ocrStateLookalikes = { I: 'TLJ', J: 'I', L: 'I', T: 'I', V: 'Y', Y: 'V', H: 'A', '|': 'I', 1: 'I' };

// OCR date like 11/30/2026 0600, 12/0412026 0600, 1112412026 0600 or 1124120260600.
function readCityGridDates(text) {
  const dates = [];
  const pattern = /(\d{1,2})[/1Il|]?(\d{2})[/1Il|](20\d{2})\s*(\d{4})?/g;
  let match;
  while ((match = pattern.exec(text))) {
    const [, month, day, year, time] = match;
    if (Number(day) < 1 || Number(day) > 31) continue;
    dates.push({ month: Number(month), day: Number(day), year: Number(year), time: time || '', index: match.index, end: match.index + match[0].length });
  }
  return dates;
}

function parseCityGridScreenshotText(lineTexts, zipData, customer) {
  const letters = value => String(value || '').toUpperCase().replace(/[^A-Z]/g, '');
  const known = [];
  // Every AMERI 18347 account uses the AMERI sheet's places (Jorge's "americo 18347" got none before
  // 2026-12-04, so its cities were matched against all of the US).
  fixedLaneRates.filter(lane => lane.customer && (normalizeCustomerName(lane.customer) === normalizeCustomerName(customer)
    || (isAmeriCustomer(customer) && isAmeriCustomer(lane.customer))))
    .forEach(lane => {
      known.push({ city: lane.origCity, state: lane.origSt });
      known.push({ city: lane.destCity, state: lane.destSt });
    });
  if (isAmeriCustomer(customer)) {
    [...Object.keys(ameriPickupHours), ...ameriMenardsStops].forEach(key => {
      const [city, state] = key.split('|');
      known.push({ city, state });
    });
  }
  const cityCache = new Map();
  const citiesIn = state => {
    if (!cityCache.has(state)) {
      const names = new Set((zipData?.lookupByState?.(state) || []).map(item => String(item.city || '').toUpperCase()));
      known.filter(place => place.state === state).forEach(place => names.add(place.city));
      cityCache.set(state, [...names].map(name => ({ name, key: letters(name), known: known.some(place => place.state === state && place.city === name) })));
    }
    return cityCache.get(state);
  };
  const stateCandidates = raw => {
    let code = String(raw || '').toUpperCase().replace(/[^A-Z|1]/g, '');
    // A table line read in front of the state ("|WY" -> "MWY", Daniel 2026-12-11: "LOVELL MWY").
    if (code.length === 3 && (/^[LIJ|]/.test(code) || (!stateCodes.has(code) && stateCodes.has(code.slice(1))))) code = code.slice(1);
    const out = new Map();
    if (stateCodes.has(code)) out.set(code, 0);
    const lookalike = code.split('').map(char => [char, ...(ocrStateLookalikes[char] || '')]);
    if (code.length === 2) {
      lookalike[0].forEach(a => lookalike[1].forEach(b => { if (stateCodes.has(a + b) && !out.has(a + b)) out.set(a + b, 0.02); }));
    }
    stateCodes.forEach(state => {
      if (!out.has(state) && code && editDistance(code, state) <= 1) out.set(state, 0.05);
    });
    return out;
  };
  // Best real place for an OCR city (letters, possibly truncated with "..") in the given states.
  const matchCity = (ocrText, states) => {
    const truncated = /\.\s*\.?\s*$|…/.test(String(ocrText).trim());
    const raw = letters(ocrText);
    if (raw.length < 3) return null;
    const variants = [raw];
    if (/^[IJL]/.test(raw) && raw.length > 4) variants.push(raw.slice(1));
    let best = null;
    states.forEach((penalty, state) => {
      citiesIn(state).forEach(city => {
        variants.forEach((variant, variantIndex) => {
          if (truncated && city.key.length < variant.length) return;
          const target = truncated ? city.key.slice(0, variant.length) : city.key;
          const distance = editDistance(variant, target);
          const limit = variant.length >= 6 ? 2 : 1;
          if (distance > limit) return;
          const score = 1 - distance / Math.max(variant.length, target.length) - penalty
            + (city.known ? 0.05 : 0) - (variantIndex ? 0.03 : 0);
          if (score >= 0.72 && (!best || score > best.score)) best = { city: city.name, state, score };
        });
      });
    });
    return best;
  };
  const allStates = new Map([...stateCodes].map(state => [state, 0.08]));
  const pad = value => String(value).padStart(2, '0');
  const loads = [];
  const skippedRows = [];
  const laneDayCounts = new Map();
  lineTexts.forEach(rawText => {
    const text = String(rawText || '').replace(/[[\]{}~_¥—–“”"'’`]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!text || /origin\s*c/i.test(text)) return;
    let dates = readCityGridDates(text);
    // AMERI's second layout (Daniel 2026-12-08: "just a different way the screen shot gets sent"):
    // Early P/U dt | Early del dt | Order | Brokerage (AVAIL) | Carrier name | Origin city | O | Dest city | D | Dist.
    // The row starts with the dates; the places come after them.
    const datesFirst = /^\d/.test(text) && dates.length >= 2 && dates[0].index <= 2;
    if (!datesFirst && !/^[A-Za-z|]/.test(text)) return;
    // A sentence around the table ("Here is my list of loads.", read as "Here 1s my list ...") has
    // no year, time or date at all: not a row (Daniel 2026-12-09), so it never blocks anything.
    if (dates.length < 2 && !/\d{4}|\d\s*\/\s*\d/.test(text)) return;
    if (dates.length < 2) {
      skippedRows.push(`${text} (pickup or delivery date not readable)`);
      return;
    }
    // Teresa's layout (Daniel 2026-12-09): Early P/U | Late P/U | Early del | Late del. Four dates on the
    // row: the pickup window is the first two and the delivery window the last two. Before this the
    // late pickup was taken for the delivery.
    const windows = !datesFirst && dates.length >= 4 ? { pickupEnd: dates[1], deliveryEnd: dates[3] } : null;
    dates = windows ? [dates[0], dates[2]] : dates.slice(0, 2);
    // A lost leading "1" (2/02 for 12/02) shows up as a month far before the other date's.
    const [pickup, delivery] = dates;
    // A year misread a year back ("121412025" = 12/14/2026, 12/11): the delivery is never before the pickup's year.
    if (delivery.year < pickup.year && delivery.month >= pickup.month) delivery.year = pickup.year;
    [[pickup, delivery], [delivery, pickup]].forEach(([date, other]) => {
      if (date.month <= 2 && other.month >= 11 && date.month + 10 <= 12) date.month += 10;
    });
    if (dates.some(date => date.month < 1 || date.month > 12)) {
      skippedRows.push(`${text} (date not readable)`);
      return;
    }
    // Order number (AMERI's own, 7 digits) and the place part of the row.
    const afterDates = datesFirst ? text.slice(dates[1].end) : '';
    const orderNumber = datesFirst ? (afterDates.match(/\b(\d{6,8})\b/) || [])[1] || '' : '';
    const placeText = datesFirst
      // Brokerage words (AVAIL) and the order/distance numbers are not places.
      ? afterDates.replace(/\b\d+(?:\.\d+)?\b/g, ' ').replace(/\bAVA\w*\b/gi, ' ')
      : text.slice(0, pickup.index);
    const words = placeText.replace(/[|]/g, ' ').split(/\s+/).filter(token => /[A-Za-z]/.test(token));
    // A state is a short token; a border read in front of it can add a letter ("liz" = AZ).
    const isStateToken = token => !/\.\./.test(token)
      && (letters(token).length <= 2 || letters(token).length === 3 && /^[LIJ|]/i.test(token));
    // Origin: the first place on the row; destination: the rest. States are the short tokens.
    let origin = null;
    let destWords = [];
    let destStateRaw = '';
    const originStateIndex = words.findIndex((token, index) => index > 0 && isStateToken(token));
    if (originStateIndex > 0) {
      origin = matchCity(words.slice(0, originStateIndex).join(' '), stateCandidates(words[originStateIndex]));
      const rest = words.slice(originStateIndex + 1);
      // The last token is the delivery state, also when a table line was read in front of it ("MWY").
      const lastLetters = letters(rest[rest.length - 1]);
      const borderedState = lastLetters.length === 3 && stateCodes.has(lastLetters.slice(1)) && !/\.\./.test(rest[rest.length - 1]);
      if (rest.length > 1 && (isStateToken(rest[rest.length - 1]) || borderedState)) {
        destStateRaw = rest[rest.length - 1];
        destWords = rest.slice(0, -1);
      } else {
        destWords = rest;
      }
    } else {
      // No readable origin state: try the first word as the origin city anywhere.
      origin = matchCity(words[0] || '', allStates);
      destWords = words.slice(1);
      if (destWords.length > 1 && isStateToken(destWords[destWords.length - 1])) destStateRaw = destWords.pop();
    }
    // A state read cleanly (a real 2-letter code) is trusted: no city in another state is taken for it
    // (Daniel 2026-12-14: "WEST HAZLET..., PA" became West Pawlet, VT, 382 miles instead of 106). Such a row
    // is listed as not readable, to add by hand.
    const clearState = stateCodes.has(letters(destStateRaw)) && letters(destStateRaw).length === 2;
    let destination = destWords.length
      ? matchCity(destWords.join(' '), destStateRaw ? stateCandidates(destStateRaw) : allStates)
        || (destStateRaw && !clearState ? matchCity(destWords.join(' '), allStates) : null)
      : null;
    // A city the rate sheet has in exactly one state wins over a misread state (Daniel 2026-12-04:
    // 1209MOU1 went out as Mount Pleasant, AR: "IA" read as "|A"). Only a state read clearly as
    // that other state keeps it.
    if (destination) {
      const readCode = letters(destStateRaw);
      const sameCity = known.filter(place => letters(place.city) === letters(destination.city));
      const sheetStates = [...new Set(sameCity.map(place => place.state))];
      const readClearly = stateCodes.has(readCode) && readCode === destination.state;
      if (!readClearly && sheetStates.length === 1 && sheetStates[0] !== destination.state) {
        destination = { ...destination, state: sheetStates[0] };
      }
    }
    if (!origin || !destination) {
      skippedRows.push(`${text} (${!origin ? 'origin' : 'destination'} city not readable)`);
      return;
    }
    const dateText = date => `${pad(date.month)}/${pad(date.day)}/${date.year}${date.time ? ` ${date.time}` : ''}`;
    const laneDay = `${pad(pickup.month)}${pad(pickup.day)}${letters(destination.city).slice(0, 3)}`;
    const count = (laneDayCounts.get(laneDay) || 0) + 1;
    laneDayCounts.set(laneDay, count);
    loads.push(applyAmeriLoadDefaults(customer, {
      id: `${laneDay}${count}`,
      // AMERI: van/reefer, except lanes the rate sheet has only as flatbed (Tacoma, Daniel 2026-12-04).
      eCode: isAmeriCustomer(customer)
        ? (fixedLaneEquipment(customer, { origCity: origin.city, origSt: origin.state, destCity: destination.city, destSt: destination.state }) || 'VR')
        : 'V',
      status: 'OPEN',
      tag: 'OPEN',
      route: `${origin.city}, ${origin.state} → ${destination.city}, ${destination.state}`,
      puDate: `PU: ${dateText(pickup)}`,
      delDate: `DFL: ${dateText(delivery)}`,
      pickupTime: windows ? `${dateText(pickup)} - ${dateText(windows.pickupEnd)}` : dateText(pickup),
      origCity: origin.city,
      origSt: origin.state,
      origZip: '',
      weight: '',
      deliveryTime: windows ? `${dateText(delivery)} - ${dateText(windows.deliveryEnd)}` : dateText(delivery),
      destCity: destination.city,
      destSt: destination.state,
      destZip: '',
      miles: '',
      planningComment: orderNumber ? `AMERI order ${orderNumber}` : '',
      carrier: '',
      driver: '',
      truck: '',
      trailer: '',
      rateInput: '',
      brokerable: 'false',
      notes: ''
    }));
  });
  return { loads, skippedRows };
}

// AMERI's list paints the date cells of pickups already past in red (Daniel 2026-12-07: 8 such rows
// read as "date not readable" and kept every old load). -> true when the row's date area (right
// part of the picture) is mostly red. pixels: RGBA bytes of the whole picture.
function isRedCityGridRow(pixels, width, height, bbox) {
  const top = Math.max(0, Math.floor(Number(bbox?.y0) || 0));
  const bottom = Math.min(height - 1, Math.ceil(Number(bbox?.y1) || 0));
  if (!(bottom > top) || !(width > 0)) return false;
  const redShare = (from, to) => {
    let red = 0;
    let total = 0;
    for (let y = top; y <= bottom; y += 2) {
      for (let x = Math.floor(width * from); x < Math.floor(width * to); x += 3) {
        const offset = (y * width + x) * 4;
        const [r, g, b] = [pixels[offset], pixels[offset + 1], pixels[offset + 2]];
        total += 1;
        if (r >= 170 && g <= 90 && b <= 90) red += 1;
      }
    }
    return total > 0 ? red / total : 0;
  };
  // Usual layout: the dates are on the right. Second layout (dates first, Daniel 2026-12-08): the
  // pickup date is the first column, so a red left edge means the same.
  return redShare(0.58, 0.98) >= 0.25 || redShare(0.01, 0.15) >= 0.5;
}

// Notes written under an AMERI email table (Daniel 2026-12-07): "WY to CA is a flatbed",
// "TX to WY is HAZMAT load". Each note names an origin and a destination state; the loads on that
// lane become flatbed (eCode F, so the sheet's flatbed rate applies) or HAZMAT (commodity).
function applyEmailTableNotes(loads, lineTexts) {
  const notes = [];
  (lineTexts || []).forEach(raw => {
    const match = String(raw || '').match(/\b([A-Z]{2})\s+to\s+([A-Z]{2})\b(.*)$/i);
    if (!match) return;
    const rest = match[3];
    const flatbed = /flat\s*-?\s*bed/i.test(rest);
    const hazmat = /haz\s*-?\s*mat/i.test(rest);
    if (flatbed || hazmat) notes.push({ from: match[1].toUpperCase(), to: match[2].toUpperCase(), flatbed, hazmat, text: String(raw).trim() });
  });
  if (!notes.length) return loads;
  return loads.map(load => {
    const lane = notes.filter(note => String(load.origSt || '').toUpperCase() === note.from && String(load.destSt || '').toUpperCase() === note.to);
    if (!lane.length) return load;
    const next = { ...load };
    if (lane.some(note => note.flatbed)) next.eCode = 'F';
    if (lane.some(note => note.hazmat)) next.commodity = 'HAZMAT';
    const said = lane.map(note => `Email: "${note.text}"`).join('; ');
    next.planningComment = next.planningComment ? `${next.planningComment}; ${said}` : said;
    return next;
  });
}

export {
  applyEmailTableNotes,
  isRedCityGridRow,
  isCityGridScreenshot,
  ocrStateLookalikes,
  readCityGridDates,
  parseCityGridScreenshotText
};
