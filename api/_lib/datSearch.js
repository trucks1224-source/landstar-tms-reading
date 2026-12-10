// 📡 Get from DAT (Daniel 2026-12-09: instead of DAT screenshots, the TMS reads a broker's DAT loads
// itself). DAT's load search (freight.api.dat.com/search/v3) finds every load one company posts
// (criteria.includeCompanies = the company name as DAT shows it, e.g. "Coolmore Logistics").
// maxAgeMinutes: without it DAT returns only postings from about the last 45 minutes (43 of Coolmore's
// loads); with 24 hours it returns them all (174, Daniel's DAT screen showed 167 + 9 similar).
// A company's dispatchers post the same load many times (Houston -> Larchwood 12/9: 8 postings by 8
// dispatchers), so the postings are grouped into one load per lane and pickup day - the TMS's and
// Landstar's rule - with the best rate, every dispatcher's comments and phones in the notes. The
// search is deleted right after it is read. Tested in datSearch.test.js.

export const DAT_SEARCH_STATES = 'AL AR AZ CA CO CT DE FL GA IA ID IL IN KS KY LA MA MD ME MI MN MO MS MT NC ND NE NH NJ NM NV NY OH OK OR PA RI SC SD TN TX UT VA VT WA WI WV WY'.split(' ');
// Whole equipment classes (12/09: types V/F/R/SD missed Coolmore's 9 FD = flatbed-or-step-deck loads).
export const DAT_SEARCH_CLASSES = ['V', 'F', 'R'];
// How far back DAT looks for postings, like "Search back 24 hrs" on DAT's screen.
export const DAT_SEARCH_MAX_AGE_MINUTES = 24 * 60;
const BASE = 'https://freight.api.dat.com';

// DAT dates are whole days in Pacific time (12/16 = 08:00Z to 07:59Z next day): the day it means.
function datDay(iso) {
  const time = Date.parse(iso || '');
  if (!Number.isFinite(time)) return '';
  const d = new Date(time - 8 * 60 * 60 * 1000);
  return `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}/${d.getUTCFullYear()}`;
}

const upper = value => String(value || '').trim().toUpperCase();
const placeOf = match => {
  const asset = match?.matchingAssetInfo || {};
  return { origin: asset.origin || {}, destination: asset.destination?.place || asset.destination || {} };
};
const rateOf = match => Number(match?.loadBoardRateInfo?.bookable?.rateUsd || match?.loadBoardRateInfo?.nonBookable?.rateUsd) || 0;

// One load per lane and pickup day (the same key the TMS import and Landstar use).
export function datLaneDayKey(match) {
  const { origin, destination } = placeOf(match);
  return [upper(origin.city), upper(origin.stateProv), upper(destination.city), upper(destination.stateProv), datDay(match?.availability?.earliestWhen)].join('|');
}

export function groupDatMatches(matches) {
  const groups = new Map();
  for (const match of matches || []) {
    const key = datLaneDayKey(match);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(match);
  }
  return [...groups.values()];
}

// A short, stable id for a lane and day, so getting the list again updates the same load.
function stableId(key) {
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  return `DAT-${hash.toString(36).toUpperCase()}`;
}

const mostCommon = values => {
  const counts = new Map();
  values.filter(Boolean).forEach(value => counts.set(value, (counts.get(value) || 0) + 1));
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
};

// The postings of one lane and day -> one TMS load (pickup 0800 - 1600 on its day(s); delivery from
// the miles later). The highest posted rate wins; otherwise the newest posting's details.
export function datGroupToLoad(group, { company = '' } = {}) {
  const postings = [...(group || [])].sort((a, b) => (rateOf(b) - rateOf(a)) || (Date.parse(b?.servicedWhen || 0) - Date.parse(a?.servicedWhen || 0)));
  const best = postings[0] || {};
  const { origin, destination } = placeOf(best);
  const first = datDay(best?.availability?.earliestWhen);
  const last = datDay(best?.availability?.latestWhen) || first;
  const rate = rateOf(best);
  const weight = Number(best?.maximumWeightPounds || best?.matchingAssetInfo?.capacity?.shipment?.maximumWeightPounds) || 0;
  const comments = [];
  const seenComments = new Set();
  postings.forEach(posting => {
    const text = String(posting?.comments || '').trim();
    if (text && !seenComments.has(text.toLowerCase())) { seenComments.add(text.toLowerCase()); comments.push(text); }
  });
  const contacts = [...new Set(postings.map(posting => posting?.posterInfo?.contact?.phone || posting?.posterInfo?.contact?.email).filter(Boolean))];
  const dispatchers = new Set(postings.map(posting => posting?.posterInfo?.userId).filter(Boolean)).size;
  // More than one truck: several shipment numbers, or "2 loads" / "10 loads" in a comment.
  const shipments = new Set(comments.flatMap(text => text.match(/shipment\s*#\s*[\w-]+/gi) || []).map(text => text.toUpperCase()));
  const saidLoads = Math.max(0, ...comments.map(text => Number(text.match(/\b(\d{1,3})\s+loads?\b/i)?.[1]) || 0));
  const trucks = Math.max(shipments.size, saidLoads);
  const notes = [
    trucks > 1 ? `⚠ ${trucks} loads on this lane and day` : '',
    comments.length ? `DAT: ${comments.slice(0, 4).join(' | ')}` : '',
    company ? `${company}${postings.length > 1 ? `: posted ${postings.length} times by ${dispatchers || 1} dispatcher(s)` : ''}${contacts.length ? ` ${contacts.slice(0, 3).join(', ')}` : ''}` : '',
    best?.maximumLengthFeet ? `${best.maximumLengthFeet} ft` : ''
  ].filter(Boolean).join(' · ');
  return {
    id: stableId(datLaneDayKey(best)),
    fromDat: true,
    eCode: upper(mostCommon(postings.map(posting => posting?.matchingAssetInfo?.equipmentType))) || 'V',
    status: 'OPEN',
    tag: 'OPEN',
    route: `${upper(origin.city)}, ${upper(origin.stateProv)} → ${upper(destination.city)}, ${upper(destination.stateProv)}`,
    puDate: first ? `PU: ${first}` : 'PU: Today',
    delDate: 'DFL: Upcoming',
    pickupTime: first ? (last && last !== first ? `${first} 0800 - ${last} 1600` : `${first} 0800 - 1600`) : '',
    deliveryTime: '',
    origCity: upper(origin.city), origSt: upper(origin.stateProv), origZip: String(origin.postalCode || '').trim(),
    destCity: upper(destination.city), destSt: upper(destination.stateProv), destZip: String(destination.postalCode || '').trim(),
    weight: weight ? `${weight} lbs` : '40000 lbs',
    miles: best?.tripLength?.miles ? String(best.tripLength.miles) : '',
    rateInput: rate ? String(Math.round(rate)) : '',
    ...(rate ? { rateSource: 'dat-screenshot' } : {}),
    planningComment: `Imported from DAT search${company ? ` (${company})` : ''}`,
    notes,
    carrier: '', driver: '', truck: '', trailer: '', brokerable: 'false'
  };
}

// One posting alone (kept for callers that have a single match).
export function datMatchToLoad(match, options = {}) {
  return datGroupToLoad([match], options);
}

// Midnight Eastern of the day `now` is in.
function startOfDayEastern(now) {
  const eastern = new Date(now - 5 * 60 * 60 * 1000);
  return Date.UTC(eastern.getUTCFullYear(), eastern.getUTCMonth(), eastern.getUTCDate()) + 5 * 60 * 60 * 1000;
}

// Every posting `company` has on DAT from today to `days` days ahead. token: a DAT user token.
// complete: DAT gave every posting it counted (nothing cut off), so loads missing from it are gone.
export async function searchCompanyLoads({ company, token, headers = {}, fetchImpl = fetch, now = Date.now(), days = 30, maxAgeMinutes = DAT_SEARCH_MAX_AGE_MINUTES }) {
  const name = String(company || '').trim();
  if (!name) throw new Error('No DAT company name is set for this customer.');
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers };
  const criteria = {
    lane: { assetType: 'SHIPMENT', equipment: { classes: DAT_SEARCH_CLASSES }, origin: { area: { states: DAT_SEARCH_STATES } }, destination: { open: {} } },
    // From the start of today (Eastern), so today's pickups count too, to `days` ahead.
    availability: { earliestWhen: new Date(startOfDayEastern(now)).toISOString(), latestWhen: new Date(now + days * 86400000).toISOString() },
    includeCompanies: [name],
    maxAgeMinutes
  };
  const created = await fetchImpl(`${BASE}/search/v3/queries`, { method: 'POST', headers: auth, body: JSON.stringify({ criteria }) });
  const query = await created.json().catch(() => ({}));
  if (!created.ok || !query.queryId) {
    const error = new Error(`DAT search refused (HTTP ${created.status}): ${JSON.stringify(query).slice(0, 200)}`);
    error.status = created.status;
    throw error;
  }
  try {
    const response = await fetchImpl(`${BASE}/search/v3/queryMatches/${encodeURIComponent(query.queryId)}?limit=500`, { headers: auth });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`DAT search results failed (HTTP ${response.status}).`);
    const all = Array.isArray(result.matches) ? result.matches : [];
    const matches = all.filter(match => String(match?.posterInfo?.companyName || '').trim().toLowerCase() === name.toLowerCase());
    const total = Number(result.matchCounts?.totalCount) || all.length;
    return { matches, total, complete: all.length >= total };
  } finally {
    await fetchImpl(`${BASE}/search/v3/queries/${encodeURIComponent(query.queryId)}`, { method: 'DELETE', headers: auth }).catch(() => {});
  }
}
