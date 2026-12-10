// 📡 Get from DAT (Daniel 2026-12-09: instead of DAT screenshots, the TMS reads a broker's DAT loads
// itself). DAT's load search (freight.api.dat.com/search/v3) finds every load one company posts
// (criteria.includeCompanies = the company name as DAT shows it, e.g. "Coolmore Logistics"); each
// match becomes a TMS load with DAT's own posting number as its order #, so getting the list again
// updates the same loads. The search is deleted right after it is read. Tested in datSearch.test.js.

export const DAT_SEARCH_STATES = 'AL AR AZ CA CO CT DE FL GA IA ID IL IN KS KY LA MA MD ME MI MN MO MS MT NC ND NE NH NJ NM NV NY OH OK OR PA RI SC SD TN TX UT VA VT WA WI WV WY'.split(' ');
// Whole equipment classes (12/09: types V/F/R/SD missed Coolmore's 9 FD = flatbed-or-step-deck loads).
export const DAT_SEARCH_CLASSES = ['V', 'F', 'R'];
const BASE = 'https://freight.api.dat.com';

// DAT dates are whole days in Pacific time (12/16 = 08:00Z to 07:59Z next day): the day it means.
function datDay(iso) {
  const time = Date.parse(iso || '');
  if (!Number.isFinite(time)) return '';
  const d = new Date(time - 8 * 60 * 60 * 1000);
  return `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}/${d.getUTCFullYear()}`;
}

const upper = value => String(value || '').trim().toUpperCase();

// One DAT match -> a TMS load (pickup 0800 - 1600 on its day(s); delivery from the miles later).
export function datMatchToLoad(match, { company = '' } = {}) {
  const asset = match?.matchingAssetInfo || {};
  const origin = asset.origin || {};
  const destination = asset.destination?.place || asset.destination || {};
  const first = datDay(match?.availability?.earliestWhen);
  const last = datDay(match?.availability?.latestWhen) || first;
  const rate = Number(match?.loadBoardRateInfo?.bookable?.rateUsd || match?.loadBoardRateInfo?.nonBookable?.rateUsd) || 0;
  const weight = Number(match?.maximumWeightPounds || asset.capacity?.shipment?.maximumWeightPounds) || 0;
  const poster = match?.posterInfo || {};
  const notes = [
    match?.comments ? `DAT comments: ${match.comments}` : '',
    poster.companyName ? `Posted by ${poster.companyName}${poster.contact?.phone ? ` ${poster.contact.phone}` : ''}` : '',
    match?.postersReferenceId ? `Their ref #${match.postersReferenceId}` : '',
    match?.maximumLengthFeet ? `${match.maximumLengthFeet} ft` : ''
  ].filter(Boolean).join(' · ');
  const id = `DAT-${match?.postingId || asset.matchingPostingId || match?.matchId}`;
  return {
    id,
    fromDat: true,
    eCode: upper(asset.equipmentType) || 'V',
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
    miles: match?.tripLength?.miles ? String(match.tripLength.miles) : '',
    rateInput: rate ? String(Math.round(rate)) : '',
    ...(rate ? { rateSource: 'dat-screenshot' } : {}),
    planningComment: `Imported from DAT search${company ? ` (${company})` : ''}`,
    notes,
    carrier: '', driver: '', truck: '', trailer: '', brokerable: 'false'
  };
}

// Midnight Eastern of the day `now` is in.
function startOfDayEastern(now) {
  const eastern = new Date(now - 5 * 60 * 60 * 1000);
  return Date.UTC(eastern.getUTCFullYear(), eastern.getUTCMonth(), eastern.getUTCDate()) + 5 * 60 * 60 * 1000;
}

// Every load `company` has on DAT from today to `days` days ahead. token: a DAT user token.
export async function searchCompanyLoads({ company, token, headers = {}, fetchImpl = fetch, now = Date.now(), days = 30 }) {
  const name = String(company || '').trim();
  if (!name) throw new Error('No DAT company name is set for this customer.');
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers };
  const criteria = {
    lane: { assetType: 'SHIPMENT', equipment: { classes: DAT_SEARCH_CLASSES }, origin: { area: { states: DAT_SEARCH_STATES } }, destination: { open: {} } },
    // From the start of today (Eastern), so today's pickups count too, to `days` ahead.
    availability: { earliestWhen: new Date(startOfDayEastern(now)).toISOString(), latestWhen: new Date(now + days * 86400000).toISOString() },
    includeCompanies: [name]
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
    const matches = (Array.isArray(result.matches) ? result.matches : [])
      .filter(match => String(match?.posterInfo?.companyName || '').trim().toLowerCase() === name.toLowerCase());
    return { matches, total: Number(result.matchCounts?.totalCount) || matches.length };
  } finally {
    await fetchImpl(`${BASE}/search/v3/queries/${encodeURIComponent(query.queryId)}`, { method: 'DELETE', headers: auth }).catch(() => {});
  }
}
