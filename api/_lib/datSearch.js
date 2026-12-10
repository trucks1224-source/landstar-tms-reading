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
// DAT's classes: V vans, S special vans (team VM), F flatbeds (F, FT, FD, VF, VT), R reefers,
// Z HAZMAT (VZ, RZ, FZ - its own class: with V/F/R alone no hazmat load came in), D decks (SD),
// N conestoga. Not searched: K (RGN, lowboy), O (power only, box trucks), C, T, B.
export const DAT_SEARCH_CLASSES = ['V', 'S', 'F', 'R', 'Z', 'D', 'N'];
// DAT gives 500 postings per search at most; a bigger company is asked for in pieces (see below).
const PAGE_LIMIT = 500;

// DAT's equipment type -> the TMS's code. Daniel 2026-12-09: "VF is van or flat, FT is flatbed with
// tarps". DAT's VT is van-or-flatbed with tarps (the TMS's VT means a team van, so it becomes VF);
// FZ is the TMS's FV (flatbed hazmat); team types (VM, RM, FM) are the plain trailer with Team on.
// Types the TMS does not post (doubles, hotshot vans, over-dimension, double drop...) are left out.
const DAT_TYPES = {
  V: 'V', VA: 'V', VL: 'V', VP: 'V', VC: 'V', VG: 'V', VI: 'V', VV: 'V', VW: 'V', VB: 'V', VM: 'V',
  VR: 'V,R', IR: 'V,R', VF: 'VF', VT: 'VF', FR: 'VF', VZ: 'VZ',
  R: 'R', RA: 'R', RL: 'R', RP: 'R', RV: 'R', RM: 'R', RZ: 'RZ',
  F: 'F', FA: 'F', FS: 'F', FC: 'F', FM: 'F', FT: 'FT', FD: 'FD', FH: 'FH', FZ: 'FV',
  FN: 'FLCS', CN: 'FLCS', SN: 'FLCS', SD: 'SD', SR: 'SD'
};
// What DAT's type asks for beyond the trailer: goes in the load's notes.
const TYPE_NOTES = {
  VA: 'Air-ride', RA: 'Air-ride', FA: 'Air-ride', VG: 'Lift-gate', VI: 'Insulated van', VV: 'Vented van', VW: 'Blanket wrap',
  VB: 'Roller bed', VC: 'Curtain van', VP: 'Pallet exchange', RP: 'Pallet exchange', FS: 'Flatbed with sides', FC: 'Chains',
  FT: 'Tarps required', VT: 'Tarps required on a flatbed', FR: 'Flatbed, van or reefer', IR: 'Insulated van or reefer',
  RV: 'Reefer or vented van', SN: 'Step deck conestoga', SR: 'Step deck or RGN'
};
const HAZMAT_TYPES = new Set(['VZ', 'RZ', 'FZ']);
const TEAM_TYPES = new Set(['VM', 'RM', 'FM']);
const datType = match => String(match?.matchingAssetInfo?.equipmentType || '').trim().toUpperCase();
// '' when the TMS does not post that equipment.
export const datEquipment = type => DAT_TYPES[String(type || '').trim().toUpperCase()] || '';

// ⚙ Rules -> "What to bring from DAT" (Daniel 2026-12-09: "import them by equipment type and
// hazmat"): each DAT type is in one group, so a hazmat account and a van account of the same
// company never get the same load. Van-or-flatbed and van-or-reefer loads are vans (the TMS posts
// them as a van with the other trailer second); step decks and conestogas are flatbeds.
export const DAT_LOAD_GROUPS = ['van', 'reefer', 'flatbed', 'hazmat'];
const GROUP_OF_CODE = {
  V: 'van', 'V,R': 'van', VF: 'van', VZ: 'hazmat', R: 'reefer', RZ: 'hazmat',
  F: 'flatbed', FT: 'flatbed', FD: 'flatbed', FH: 'flatbed', FV: 'hazmat', FLCS: 'flatbed', SD: 'flatbed'
};
export const datLoadGroup = type => GROUP_OF_CODE[datEquipment(type)] || '';
// [] or nothing = every group.
const wantedGroups = groups => {
  const list = (Array.isArray(groups) ? groups : []).filter(group => DAT_LOAD_GROUPS.includes(group));
  return list.length ? new Set(list) : null;
};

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

// groups: which loads to bring (van, reefer, flatbed, hazmat); none given = all of them.
export function groupDatMatches(matches, { groups } = {}) {
  const wanted = wantedGroups(groups);
  const byLaneDay = new Map();
  for (const match of matches || []) {
    // Equipment the TMS does not post is not imported.
    const group = datLoadGroup(datType(match));
    if (!group || (wanted && !wanted.has(group))) continue;
    // By ZIP codes when DAT gives them: DAT spells one city two ways ("PLEASANT PR" / "PLEASANT PRAIRIE").
    const { origin, destination } = placeOf(match);
    const zips = [origin.postalCode, destination.postalCode].map(zip => String(zip || '').replace(/\D/g, '').slice(0, 5));
    const key = zips.every(zip => zip.length === 5) ? `${zips.join('|')}|${datDay(match?.availability?.earliestWhen)}` : datLaneDayKey(match);
    if (!byLaneDay.has(key)) byLaneDay.set(key, []);
    byLaneDay.get(key).push(match);
  }
  return [...byLaneDay.values()];
}

// A short, stable id for a lane and day, so getting the list again updates the same load.
function stableId(key) {
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  return `DAT-${hash.toString(36).toUpperCase()}`;
}

const datReferenceOf = match => String(match?.postersReferenceId || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');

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
  // The poster's reference ID on DAT is the load number (Daniel 2026-12-09); several on one lane and day
  // go in the notes.
  const references = [...new Set(postings.map(posting => String(posting?.postersReferenceId || '').trim().toUpperCase()).filter(Boolean))];
  // Equipment: a hazmat posting makes the load hazmat; otherwise what most dispatchers posted.
  const types = postings.map(datType).filter(datEquipment);
  const hazmatType = mostCommon(types.filter(type => HAZMAT_TYPES.has(type)));
  const type = hazmatType || mostCommon(types) || 'V';
  const notes = [
    hazmatType ? 'HAZMAT' : '',
    TEAM_TYPES.has(type) ? 'Team' : '',
    TYPE_NOTES[type] || '',
    trucks > 1 ? `⚠ ${trucks} loads on this lane and day` : '',
    references.length > 1 ? `Reference IDs: ${references.join(', ')}` : '',
    comments.length ? `DAT: ${comments.slice(0, 4).join(' | ')}` : '',
    company ? `${company}${postings.length > 1 ? `: posted ${postings.length} times by ${dispatchers || 1} dispatcher(s)` : ''}${contacts.length ? ` ${contacts.slice(0, 3).join(', ')}` : ''}` : '',
    best?.maximumLengthFeet ? `${best.maximumLengthFeet} ft` : ''
  ].filter(Boolean).join(' · ');
  return {
    id: datReferenceOf(best) || stableId(datLaneDayKey(best)),
    ...(references.length ? { datReference: datReferenceOf(best) || references[0] } : {}),
    fromDat: true,
    eCode: datEquipment(type) || 'V',
    // DAT's own code, so the TMS can show what DAT said (VF, FT, VZ...).
    datEquipment: type,
    // van / reefer / flatbed / hazmat: which account of the customer takes it (⚙ Rules).
    datGroup: datLoadGroup(type),
    // Every rate the company posted for this lane and day, lowest first (Nolan: never over the lowest).
    datRates: [...new Set(postings.map(rateOf).filter(Boolean))].sort((a, b) => a - b),
    ...(hazmatType ? { hazmat: 'true' } : {}),
    ...(TEAM_TYPES.has(type) ? { team: 'true' } : {}),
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

// Every posting a company has on DAT from today to "days" days ahead. token: a DAT user token.
// complete: DAT gave every posting it counted (nothing cut off), so loads missing from it are gone.
//
// DAT gives 500 postings per read and has no next page (2026-12-09: offset and page are ignored). Until
// 12/10 a big company was cut by equipment class and then by halves of the states, 24 searches at most.
// Nolan (4,009 postings) came back 3,327 and never complete, nearly all vans: its flatbed and reefer
// loads stopped coming in, and loads gone from DAT were never taken off (Daniel 2026-12-10: "I don't
// feel like all of the DAT stuff is going into my TMS"). Now:
//   - one search is read twice, newest first and oldest first: up to 1,000 postings;
//   - a search with more is cut by pickup state into pieces of about 600 postings, sized from the
//     postings already read (Nolan: 9 searches instead of 24 that were not enough); one state with
//     more than 1,000 is cut by delivery state, then by equipment class;
//   - the searches run one after another with a short pause, and when DAT answers "too many
//     requests" (429) the search waits and asks again instead of giving up;
//   - groups (van, reefer, flatbed, hazmat) = what the TMS takes from this company: when that is only
//     hazmat, only DAT's hazmat class is asked for (RXO: about 120 postings instead of 5,000).
export function datClassesFor(groups) {
  const wanted = wantedGroups(groups);
  // Only hazmat has a DAT class of its own (Z). Van-or-flatbed and van-or-reefer postings sit in
  // another class than their TMS group says, so any other pick asks for every class.
  return wanted && wanted.size === 1 && wanted.has('hazmat') ? ['Z'] : DAT_SEARCH_CLASSES;
}

// What one piece of a cut search should hold (two reads give 1,000; the estimate can be off).
const PIECE_TARGET = 600;

// A search too big for two reads, cut into smaller ones. By pickup state first: the postings already
// read say roughly how many each state has; the states are put together into pieces of about
// PIECE_TARGET postings (the biggest states first, each into the first piece with room). One pickup
// state alone: the same way by delivery state; then one equipment class at a time. null = cannot be cut.
export function splitDatSearch(piece, matches = [], total = 0) {
  const scale = total / Math.max(1, matches.length);
  const together = (names, nameOf) => {
    const seen = new Map(names.map(name => [name, 0]));
    for (const match of matches) {
      const name = upper(nameOf(match));
      if (seen.has(name)) seen.set(name, seen.get(name) + 1);
    }
    // A state that is not in what was read still gets a little room.
    const size = name => Math.max(seen.get(name), 0.25) * scale;
    const ordered = [...names].sort((a, b) => size(b) - size(a));
    const bins = [];
    for (const name of ordered) {
      const bin = bins.find(item => item.size + size(name) <= PIECE_TARGET);
      if (bin) { bin.names.push(name); bin.size += size(name); } else bins.push({ names: [name], size: size(name) });
    }
    if (bins.length > 1) return bins.map(bin => bin.names);
    const half = Math.ceil(ordered.length / 2);
    return [ordered.slice(0, half), ordered.slice(half)];
  };
  if (piece.states.length > 1) return together(piece.states, match => placeOf(match).origin.stateProv).map(states => ({ ...piece, states }));
  const destinations = piece.destinations || DAT_SEARCH_STATES;
  if (destinations.length > 1) return together(destinations, match => placeOf(match).destination.stateProv).map(list => ({ ...piece, destinations: list }));
  if (piece.classes.length > 1) return piece.classes.map(item => ({ ...piece, classes: [item] }));
  return null;
}

export async function searchCompanyLoads({ company, token, headers = {}, fetchImpl = fetch, now = Date.now(), days = 30, maxAgeMinutes = DAT_SEARCH_MAX_AGE_MINUTES, maxQueries = 40, groups = null,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), paceMs = 700, refusalWaitsMs = [15000, 30000, 60000] }) {
  const name = String(company || '').trim();
  if (!name) throw new Error('No DAT company name is set for this customer.');
  const auth = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...headers };
  // From the start of today (Eastern), so today's pickups count too, to "days" ahead.
  const availability = { earliestWhen: new Date(startOfDayEastern(now)).toISOString(), latestWhen: new Date(now + days * 86400000).toISOString() };
  // One request to DAT. "Too many requests" (429): wait as long as DAT says, or 15, 30, then 60
  // seconds, and ask again; after that the refusal is passed on.
  let refusals = 0;
  const call = async (url, options) => {
    for (;;) {
      const response = await fetchImpl(url, options);
      if (response.status !== 429 || refusals >= refusalWaitsMs.length) return response;
      const asked = Number(response.headers?.get?.('retry-after'));
      const wait = Number.isFinite(asked) && asked > 0 ? Math.min(asked * 1000, 90000) : refusalWaitsMs[refusals];
      refusals += 1;
      await sleep(wait);
    }
  };
  const read = async (queryId, order) => {
    const response = await call(BASE + '/search/v3/queryMatches/' + encodeURIComponent(queryId) + '?limit=' + PAGE_LIMIT + order, { headers: auth });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error('DAT search results failed (HTTP ' + response.status + ').');
      error.status = response.status;
      throw error;
    }
    const all = Array.isArray(result.matches) ? result.matches : [];
    return { all, total: Number(result.matchCounts?.totalCount) || all.length };
  };
  const found = new Map();
  let queries = 0;
  let complete = true;
  // One piece of the search: its postings (up to 1,000) and DAT's count. null = no searches left.
  const ask = async piece => {
    if (queries >= maxQueries) { complete = false; return null; }
    if (queries && paceMs) await sleep(paceMs);
    queries += 1;
    const criteria = {
      lane: { assetType: 'SHIPMENT', equipment: { classes: piece.classes }, origin: { area: { states: piece.states } },
        destination: piece.destinations ? { area: { states: piece.destinations } } : { open: {} } },
      availability,
      includeCompanies: [name],
      maxAgeMinutes
    };
    const created = await call(BASE + '/search/v3/queries', { method: 'POST', headers: auth, body: JSON.stringify({ criteria }) });
    const query = await created.json().catch(() => ({}));
    if (!created.ok || !query.queryId) {
      const error = new Error('DAT search refused (HTTP ' + created.status + '): ' + JSON.stringify(query).slice(0, 200));
      error.status = created.status;
      throw error;
    }
    try {
      const newest = await read(query.queryId, '');
      // More than one read holds: the oldest 500 as well (the same search, the other way round).
      const oldest = newest.all.length < newest.total ? await read(query.queryId, '&orderBy=desc(age)') : { all: [], total: 0 };
      const matches = [...newest.all, ...oldest.all];
      const ids = new Set();
      matches.forEach((match, index) => {
        const id = match?.postingId || match?.matchId || [piece.classes.join(''), piece.states.join(''), (piece.destinations || []).join(''), index].join('-');
        ids.add(id);
        found.set(id, match);
      });
      return { matches, read: ids.size, total: Math.max(newest.total, oldest.total) };
    } finally {
      await fetchImpl(BASE + '/search/v3/queries/' + encodeURIComponent(query.queryId), { method: 'DELETE', headers: auth }).catch(() => {});
    }
  };
  // Two reads hold 1,000 postings at most. Postings come and go while a search is read, so a few
  // short of DAT's count is still everything.
  const allRead = got => got.total <= 2 * PAGE_LIMIT && got.read >= got.total - Math.max(3, Math.ceil(got.total * 0.01));
  // -> DAT's count for the piece (0 when there were no searches left for it).
  const collect = async piece => {
    const got = await ask(piece);
    if (!got) return 0;
    if (allRead(got)) return got.total;
    const parts = splitDatSearch(piece, got.matches, got.total);
    if (!parts) { complete = false; return got.total; }
    let counted = 0;
    for (const part of parts) counted += await collect(part);
    // The pieces together hold clearly fewer postings than the whole: some are outside the pieces.
    if (counted < got.total * 0.95 - 5) complete = false;
    return got.total;
  };
  const total = await collect({ classes: datClassesFor(groups), states: DAT_SEARCH_STATES, destinations: null });
  const matches = [...found.values()].filter(match => String(match?.posterInfo?.companyName || '').trim().toLowerCase() === name.toLowerCase());
  return { matches, total: Math.max(total, found.size), complete, queries };
}
