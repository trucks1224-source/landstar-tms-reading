// Moved out of App.jsx (Daniel 2026-11-27: splitting the TMS's main file). App.jsx imports
// everything here, so it is used exactly as before.
import { normalizeCustomerName } from '../lib/trackingEmails.js';
import { accountKey } from '../lib/accountAliases.js';

// AMERI 18347- ATZ (exact account; Daniel 2026-11-25): every load ships from Colony, WY.
// Contractor rates from "americo rates.xlsx" (updated 2026-12-04 from the new sheet: Porterville, Shell Rock, Plano,
// Terre Haute, Holiday City, Iron Ridge): the Rate column, never the Notes column. A lane's
// "Got $X on 11/xx" note (an amount already approved) goes on imported loads as a Planning
// Comment, not into the rate (Daniel, 2026-11-25). Flatbed-only rates
// (Tacoma $2,800, Lovell $1,400) are left out: the list doesn't say the equipment.
const ameriCustomerKey = 'AMERI18347ATZ';

// Any AMERI 18347 account, whoever's TMS it is in (Daniel 2026-12-02: ATZ and AAQ get the same
// customer, rules and rates; ATZ named it "americo 18347").
function isAmeriCustomer(name) {
  const key = normalizeCustomerName(name).toUpperCase().replace(/[^A-Z0-9]/g, '');
  // Its DAT sections too (Daniel 2026-12-09: "AMERI should have the same split"): AMERI 18347- ATZ - FLAT etc.
  return key === ameriCustomerKey || /^AMERI(?:CO)?18347(?:ATZ)?(?:VAN|FLAT|REEFER|HAZ)?$/.test(key);
}

// A rate-sheet customer name, with every AMERI 18347 spelling counted as one customer.
function fixedRateCustomerKey(name) {
  return isAmeriCustomer(name) ? ameriCustomerKey : normalizeCustomerName(name).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

const ameriColonyRates = [
  ['BENTONVILLE', 'AR', 3000], ['BUCKEYE', 'AZ', 4100], ['APPLE VALLEY', 'CA', 4000],
  ['RED BLUFF', 'CA', 4000, 'Got $4,800 approved on 11/19'], ['PORTERVILLE', 'CA', 4000 /* both were 4500; Daniel 2026-12-17: "colony Wyoming going to Red Bluff and Porterville California pay 4000" */], ['LOVELAND', 'CO', 1800],
  ['MOUNT PLEASANT', 'IA', 2600], ['SHELL ROCK', 'IA', 1900], ['PLANO', 'IL', 2300],
  ['GRANITE CITY', 'IL', 2150], ['SPRING VALLEY', 'IL', 2800], ['TERRE HAUTE', 'IN', 3000],
  ['HOPKINSVILLE', 'KY', 3200 /* Daniel 2026-12-09: "colony Wyoming to Hopkinsville KY pays 3200" */],
  ['SEYMOUR', 'IN', 3000, 'Got $3,800 approved on 11/18'], ['OTTAWA', 'KS', 2400], ['SAGINAW', 'MI', 3400],
  ['SAINT JAMES', 'MO', 2800 /* was 3000; Daniel 2026-12-07: "new rate is 2800" */], ['SULLIVAN', 'MO', 2700], ['MCKENZIE', 'ND', 1000],
  ['VALLEY', 'NE', 1600], ['WASHINGTON COURT HOUSE', 'OH', 3400], ['HOLIDAY CITY', 'OH', 2950],
  ['HERMISTON', 'OR', 3500, 'Got $4,100 approved on 11/16'], ['SEALY', 'TX', 3700], ['PALESTINE', 'TX', 4000, 'Got $4,300 approved on 11/18'],
  ['PLAINVIEW', 'TX', 2900], ['NEW BRAUNFELS', 'TX', 4000, 'Got $4,400 approved on 11/18'], ['SANGER', 'TX', 3500, 'Got $3,500 approved on 11/18'],
  ['GRANTSVILLE', 'UT', 2700, 'Got $3,000 approved on 11/23'], ['EAU CLAIRE', 'WI', 1650], ['IRON RIDGE', 'WI', 2300],
  ['MENOMONIE', 'WI', 1900], ['BEAVER DAM', 'WI', 2500], ['SEATTLE', 'WA', 2400],
  ['FIFE', 'WA', 2500], ['LOVELL', 'WY', 1500 /* was 1200; Daniel 2026-12-08: "this lane pays 1500 not 1200" */],
  // Flatbed lanes (Daniel 2026-12-04: the sheet's Equipment column, "Tacoma WA should be a flatbed").
  // Tacoma is flatbed only, so its loads import as flatbed; Lovell has both, and a load the list
  // shows without equipment stays van/reefer at $1,500.
  ['TACOMA', 'WA', 2800, null, 'F'], ['LOVELL', 'WY', 1400, null, 'F']
].map(([destCity, destSt, rate, approved, equipment]) => ({
  customer: 'AMERI 18347- ATZ', origCity: 'COLONY', origSt: 'WY', destCity, destSt, rate: String(rate),
  ...(approved ? { approved } : {}),
  ...(equipment ? { equipment } : {})
}));

// AMERI 18347- ATZ loads picking up in York, PA (the sheet's "York PA" tab).
const ameriYorkRates = [
  ['RAYMOND', 'NH', 2200], ['SHELBY', 'NC', 1350], ['HOPE MILLS', 'NC', 1500],
  ['FORT PIERCE', 'FL', 4100], ['ALACHUA', 'FL', 3400], ['LAGRANGE', 'GA', 2200],
  ['DOUGLAS', 'GA', 2100], ['SUTHERLAND', 'VA', 1000], ['MIAMI', 'FL', 4100], ['SMYRNA', 'DE', 800]
].map(([destCity, destSt, rate]) => ({
  customer: 'AMERI 18347- ATZ', origCity: 'YORK', origSt: 'PA', destCity, destSt, rate: String(rate)
}));

// Fixed lane-rate overrides: these lanes always pay the listed amount.
const fixedLaneRates = [
  { origSt: 'ID', destSt: 'FL', rate: '11000' },
  ...ameriColonyRates,
  ...ameriYorkRates
];

// AMERI 18347- ATZ load details its list doesn't show (Daniel, 2026-11-25):
// - Menards loads weigh 43,500 lbs and deliver 7 AM to 9 PM; every other load is 41,500 lbs.
//   Menards stops are the rate sheet's "Menards 7am - 9pm FCFS" destinations.
// - Pickups use the shipping location's hours ("americo rates - Colony WY" pickup list);
//   Colony is the West Plant, 6 AM to 11 PM. Tilden, TX is by appointment only.
const ameriMenardsStops = new Set([
  'SHELL ROCK|IA', 'TERRE HAUTE|IN', 'SAGINAW|MI', 'SULLIVAN|MO', 'MCKENZIE|ND', 'VALLEY|NE',
  'WASHINGTON COURT HOUSE|OH', 'HOLIDAY CITY|OH', 'EAU CLAIRE|WI', 'IRON RIDGE|WI'
]);

const ameriPickupHours = {
  'LOVELL|WY': ['0700', '1400'], 'COLONY|WY': ['0600', '2300'], 'DILLON|MT': ['0800', '1800'],
  'GREEN RIVER|WY': ['0700', '1700'], 'CHEYENNE|WY': ['0700', '1400'], 'TILDEN|TX': ['0700', '1400'],
  'MILWAUKEE|WI': ['0700', '1430'], 'YORK|PA': ['0600', '2000'], 'CEDARBURG|WI': ['0700', '1400'],
  'PHOENIX|AZ': ['0700', '1500'], 'ROCKFORD|IL': ['0730', '1500'], 'CARTERSVILLE|GA': ['0700', '1400'],
  'EATON|CO': ['0700', '1500'], 'EVANSVILLE|IN': ['0700', '1500'], 'SCOTT CITY|MO': ['0800', '1600'],
  'SEATTLE|WA': ['0700', '1500'], 'NEENAH|WI': ['0700', '1400'], 'WINCHESTER|KY': ['0730', '1430'],
  'GREYBULL|WY': ['0800', '2100'], 'VALLEY|NE': ['0700', '2100'], 'SCRANTON|ND': ['0700', '1400'],
  'GRANITE CITY|IL': ['0800', '1530']
};

// Saturday hours where they differ (Daniel 2026-12-08: "colony loads on Saturday pick up anywhere
// from 8 to noon").
const ameriSaturdayPickupHours = { 'COLONY|WY': ['0800', '1200'] };

function ameriSaturdayHours(city, state, pickupDate) {
  const hours = ameriSaturdayPickupHours[ameriPlaceKey(city, state)];
  const [month, day, year] = String(pickupDate || '').split('/').map(Number);
  if (!hours || !month || !day || !year) return null;
  return new Date(year, month - 1, day).getDay() === 6 ? hours : null;
}

// Every way an AMERI load gets its pickup time (DAT/AI screenshot import, the assistant's copies and
// new loads) ends here, so a Saturday Colony pickup is 0800 - 1200 and never the 0800 - 1600 default
// (Daniel 2026-12-17: 2555985 Colony -> Hopkinsville on Saturday 12/19 showed 0800 - 1600).
// One-day windows only; a window spanning several days is left as it is.
function withAmeriSaturdayPickup(customer, load) {
  if (!load || !isAmeriCustomer(customer)) return load;
  const dates = String(load.pickupTime || '').match(/\b\d{1,2}\/\d{1,2}\/\d{4}\b/g) || [];
  if (new Set(dates).size !== 1) return load;
  const hours = ameriSaturdayHours(load.origCity, load.origSt, dates[0]);
  if (!hours) return load;
  const pickupTime = `${dates[0]} ${hours[0]} - ${hours[1]}`;
  return pickupTime === load.pickupTime ? load : { ...load, pickupTime };
}

const AMERI_MENARDS_WEIGHT = '43500 lbs';

const AMERI_WEIGHT = '41500 lbs';

function ameriPlaceKey(city, state) {
  return `${String(city || '').trim().toUpperCase().replace(/\s+/g, ' ')}|${String(state || '').trim().toUpperCase()}`;
}

function isAmeriMenardsLoad(load) {
  return ameriMenardsStops.has(ameriPlaceKey(load?.destCity, load?.destSt));
}

// Fills weight and pickup/delivery windows on an imported AMERI load (other customers unchanged).
function applyAmeriLoadDefaults(customer, load) {
  if (!isAmeriCustomer(customer)) return load;
  const dateOf = value => String(value || '').match(/\b\d{1,2}\/\d{1,2}\/\d{4}\b/)?.[0] || '';
  const menards = isAmeriMenardsLoad(load);
  const next = { ...load, weight: menards ? AMERI_MENARDS_WEIGHT : AMERI_WEIGHT };
  // The amount already approved on this lane (rate sheet note), shown on the load.
  const lane = fixedLaneRates.find(entry => entry.approved && entry.customer === 'AMERI 18347- ATZ'
    && normalizeFixedLaneCity(entry.origCity) === normalizeFixedLaneCity(load.origCity) && entry.origSt === String(load.origSt || '').toUpperCase()
    && normalizeFixedLaneCity(entry.destCity) === normalizeFixedLaneCity(load.destCity) && entry.destSt === String(load.destSt || '').toUpperCase());
  if (lane && !String(load.planningComment || '').includes(lane.approved)) {
    next.planningComment = load.planningComment ? `${lane.approved}; ${load.planningComment}` : lane.approved;
  }
  const pickupDate = dateOf(load.pickupTime);
  const hours = ameriSaturdayHours(load.origCity, load.origSt, pickupDate) || ameriPickupHours[ameriPlaceKey(load.origCity, load.origSt)];
  if (hours && pickupDate) next.pickupTime = `${pickupDate} ${hours[0]} - ${hours[1]}`;
  const deliveryDate = dateOf(load.deliveryTime);
  if (menards && deliveryDate) next.deliveryTime = `${deliveryDate} 0700 - 2100`;
  return next;
}

// City names compare without spaces/punctuation, and "Mt"/"St"/"Ft" match "Mount"/"Saint"/"Fort".
function normalizeFixedLaneCity(value) {
  return String(value || '').trim().toUpperCase()
    .replace(/^MT\.?\s+/, 'MOUNT ').replace(/^ST\.?\s+/, 'SAINT ').replace(/^FT\.?\s+/, 'FORT ')
    .replace(/[^A-Z0-9]/g, '');
}

// Accounts that pay a fixed rate per loaded mile (Daniel 2026-12-01: "UPS ... those loads pay
// 4.50 a mile"; the UPS list is an RXO list, R X O 2429200 - UPS): miles x the per-mile rate,
// rounded to the dollar.
const perMileAccountRates = { RXO2429200ATZU: 4.5 };

function getPerMileRate(customer, order) {
  const perMile = perMileAccountRates[accountKey(customer)];
  const rule = perMile ? { perMile } : null;
  if (!rule) return '';
  const miles = Number(String(order?.miles ?? '').replace(/[^\d.]/g, ''));
  return miles > 0 ? String(Math.round(miles * rule.perMile)) : '';
}

function getFixedLaneRate(customer, order) {
  const perMile = getPerMileRate(customer, order);
  if (perMile) return perMile;
  const matches = matchingFixedLanes(customer, order);
  // A lane with a flatbed rate and a van/reefer rate (AMERI Lovell): the load's equipment picks.
  const flat = isFlatbedCode(order?.eCode);
  const match = matches.find(lane => (lane.equipment === 'F') === flat) || matches[0];
  return match ? match.rate : '';
}

const isFlatbedCode = value => ['F', 'F,SD', 'FH', 'FV'].includes(String(value || '').replace(/\s/g, '').toUpperCase());

// Aladdin, WY is Colony, WY: the same plant and ZIP 82710; DAT shows Colony's loads as Aladdin (Daniel 2026-12-09:
// "Aladdin Wyoming is the same thing as colony Wyoming").
function ameriOrigin(order) {
  const city = String(order?.origCity || '').trim().toUpperCase();
  return city === 'ALADDIN' && String(order?.origSt || '').trim().toUpperCase() === 'WY' ? 'COLONY' : order?.origCity;
}

function matchingFixedLanes(customer, order) {
  const text = value => String(value || '').trim().toUpperCase();
  return fixedLaneRates.filter(lane =>
    (!lane.customer || fixedRateCustomerKey(lane.customer) === fixedRateCustomerKey(customer))
    && (!lane.origSt || text(order.origSt) === lane.origSt)
    && (!lane.destSt || text(order.destSt) === lane.destSt)
    && (!lane.origCity || normalizeFixedLaneCity(ameriOrigin(order)) === normalizeFixedLaneCity(lane.origCity))
    && (!lane.destCity || normalizeFixedLaneCity(order.destCity) === normalizeFixedLaneCity(lane.destCity)));
}

// The equipment a customer's list implies for a lane: 'F' when the rate sheet has that lane only as
// flatbed (AMERI Tacoma), '' otherwise (the account's usual equipment).
function fixedLaneEquipment(customer, order) {
  const matches = matchingFixedLanes(customer, order).filter(lane => lane.origCity && lane.destCity);
  return matches.length && matches.every(lane => lane.equipment === 'F') ? 'F' : '';
}

function createLaneRateKey(customer, order) {
  const normalize = value => String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const origin = normalize(order.origCity);
  const destination = normalize(order.destCity);
  if (!origin || !destination) return '';
  return JSON.stringify([
    normalizeCustomerName(customer),
    origin,
    normalize(order.origSt),
    '',
    destination,
    normalize(order.destSt),
    '',
    normalize(order.eCode)
  ]);
}

function getSavedLaneRate(laneRates, customer, order) {
  const fixedRate = getFixedLaneRate(customer, order);
  if (fixedRate) return fixedRate;
  const key = createLaneRateKey(customer, order);
  if (!key) return '';
  if (laneRates[key]) return laneRates[key];
  // Older saved keys include ZIPs. Keep that history usable without rewriting it.
  return legacyLaneRateIndex(laneRates).get(key) || '';
}

// Older keys (with ZIPs) by their current key, built once per saved-rates list (Daniel 2026-12-05:
// re-reading all 8,315 saved rates for every load froze a 1,294-load import for 12 seconds).
// The newest saved rate for a lane wins, as before.
const legacyIndexCache = new WeakMap();
function legacyLaneRateIndex(laneRates) {
  let index = legacyIndexCache.get(laneRates);
  if (index) return index;
  index = new Map();
  for (const [savedKey, rate] of Object.entries(laneRates)) {
    if (!rate) continue;
    let parts;
    try {
      parts = JSON.parse(savedKey);
    } catch (error) {
      console.error('Could not read a saved lane-rate key:', savedKey, error);
      continue;
    }
    if (!Array.isArray(parts) || parts.length !== 8) continue;
    const legacyOrder = {
      origCity: parts[1], origSt: parts[2], destCity: parts[4], destSt: parts[5], eCode: parts[7]
    };
    const current = createLaneRateKey(parts[0], legacyOrder);
    if (current) index.set(current, rate);
  }
  legacyIndexCache.set(laneRates, index);
  return index;
}

export {
  ameriCustomerKey,
  isAmeriCustomer,
  ameriColonyRates,
  ameriYorkRates,
  fixedLaneRates,
  ameriMenardsStops,
  ameriPickupHours,
  AMERI_MENARDS_WEIGHT,
  AMERI_WEIGHT,
  ameriPlaceKey,
  isAmeriMenardsLoad,
  applyAmeriLoadDefaults,
  withAmeriSaturdayPickup,
  normalizeFixedLaneCity,
  getFixedLaneRate,
  fixedLaneEquipment,
  createLaneRateKey,
  getSavedLaneRate
};
