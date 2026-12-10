import test from 'node:test';
import assert from 'node:assert/strict';
import { datMatchToLoad, datGroupToLoad, groupDatMatches, searchCompanyLoads, splitDatSearch, datClassesFor, DAT_SEARCH_STATES, DAT_SEARCH_CLASSES } from './_lib/datSearch.js';

// Shaped like the real Coolmore Logistics matches DAT returned on 12/09.
const posting = (overrides = {}) => ({
  postingId: 'P1',
  servicedWhen: '2026-12-09T20:00:00Z',
  availability: { earliestWhen: '2026-12-16T08:00:00.000Z', latestWhen: '2026-12-17T07:59:59.999Z' },
  matchingAssetInfo: {
    origin: { city: 'Paragould', stateProv: 'AR', postalCode: '72450' },
    destination: { place: { city: 'Canton', stateProv: 'MS', postalCode: '39046' } },
    equipmentType: 'F'
  },
  posterInfo: { companyName: 'Coolmore Logistics', userId: 1, contact: { phone: '+19015608087' } },
  tripLength: { miles: 712 },
  maximumWeightPounds: 45800,
  maximumLengthFeet: 48,
  comments: 'tarps',
  ...overrides
});

test('one posting becomes a TMS load: pickup 8 to 4 on its day, ZIPs, weight, miles, notes; no rate posted = none', () => {
  const load = datMatchToLoad(posting(), { company: 'Coolmore Logistics' });
  assert.match(load.id, /^DAT-[0-9A-Z]+$/);
  assert.equal(load.route, 'PARAGOULD, AR → CANTON, MS');
  assert.equal(load.pickupTime, '12/16/2026 0800 - 1600');
  assert.equal(load.origZip, '72450');
  assert.equal(load.eCode, 'F');
  assert.equal(load.weight, '45800 lbs');
  assert.equal(load.miles, '712');
  assert.equal(load.rateInput, '');
  assert.equal(load.rateSource, undefined);
  assert.equal(load.fromDat, true);
  assert.match(load.notes, /DAT: tarps · Coolmore Logistics \+19015608087 · 48 ft/);
  const twoDays = datMatchToLoad(posting({ availability: { earliestWhen: '2026-12-10T08:00:00Z', latestWhen: '2026-12-12T07:59:59Z' } }));
  assert.equal(twoDays.pickupTime, '12/10/2026 0800 - 12/11/2026 1600');
});

test('the same lane and day posted by many dispatchers is one load: best rate, every comment and phone (12/09 Houston -> Larchwood x8)', () => {
  const lane = { origin: { city: 'Houston', stateProv: 'TX', postalCode: '77002' }, destination: { place: { city: 'Larchwood', stateProv: 'IA', postalCode: '51241' } }, equipmentType: 'V' };
  const day = { earliestWhen: '2026-12-09T08:00:00Z', latestWhen: '2026-12-11T07:59:59Z' };
  const postings = [
    posting({ postingId: 'A', matchingAssetInfo: lane, availability: day, comments: 'Tanker needed', posterInfo: { companyName: 'Coolmore Logistics', userId: 1, contact: { phone: '+1901A' } } }),
    posting({ postingId: 'B', matchingAssetInfo: lane, availability: day, comments: 'tanker needed', posterInfo: { companyName: 'Coolmore Logistics', userId: 2, contact: { phone: '+1901B' } } }),
    posting({ postingId: 'C', matchingAssetInfo: lane, availability: day, comments: 'Straps, load bars', loadBoardRateInfo: { nonBookable: { rateUsd: 2400 } }, posterInfo: { companyName: 'Coolmore Logistics', userId: 3, contact: { email: 'mark.k@coolmorelogistics.com' } } }),
    posting({ postingId: 'D' })
  ];
  const groups = groupDatMatches(postings);
  assert.equal(groups.length, 2, 'Houston -> Larchwood 12/9 is one load; Paragould -> Canton another');
  const houston = datGroupToLoad(groups.find(group => group.length === 3), { company: 'Coolmore Logistics' });
  assert.equal(houston.rateInput, '2400', 'the posted rate wins');
  assert.equal(houston.rateSource, 'dat-screenshot');
  assert.equal(houston.pickupTime, '12/09/2026 0800 - 12/10/2026 1600');
  assert.match(houston.notes, /DAT: Straps, load bars \| Tanker needed · Coolmore Logistics: posted 3 times by 3 dispatcher\(s\)/);
  assert.match(houston.notes, /mark\.k@coolmorelogistics\.com/);
  assert.equal(datGroupToLoad(groups[0]).id, datGroupToLoad([...groups[0]].reverse()).id, 'the same id every time');
  const shipments = datGroupToLoad([posting({ comments: 'Shipment #31447-64992' }), posting({ comments: 'Shipment #31407-71111' })]);
  assert.match(shipments.notes, /⚠ 2 loads on this lane and day/);
});

test('the search looks back 24 hours, asks for that company only, keeps only its loads, and deletes the search', async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : null });
    if (options.method === 'POST') return { ok: true, status: 201, json: async () => ({ queryId: 'Q1' }) };
    if (options.method === 'DELETE') return { ok: true, status: 204, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ matchCounts: { totalCount: 2 }, matches: [posting(), posting({ postingId: 'X', posterInfo: { companyName: 'Someone Else' } })] }) };
  };
  const { matches, complete } = await searchCompanyLoads({ company: 'Coolmore Logistics', token: 't', fetchImpl, now: Date.parse('2026-12-09T20:00:00Z') });
  assert.equal(matches.length, 1);
  assert.equal(complete, true);
  const criteria = calls[0].body.criteria;
  assert.equal(criteria.maxAgeMinutes, 1440, 'without it DAT returns only the last ~45 minutes of postings');
  assert.deepEqual(criteria.includeCompanies, ['Coolmore Logistics']);
  assert.deepEqual(criteria.lane.equipment, { classes: ['V', 'S', 'F', 'R', 'Z', 'D', 'N'] }, 'Z = hazmat (VZ, RZ, FZ)');
  assert.equal(criteria.availability.earliestWhen, '2026-12-09T05:00:00.000Z', 'from the start of today');
  assert.match(calls[1].url, /queryMatches\/Q1\?limit=500$/);
  assert.equal(calls[2].method, 'DELETE');
  await assert.rejects(searchCompanyLoads({ company: '', token: 't', fetchImpl }), /No DAT company name/);
});

test('a cut-off answer is not complete, so nothing is taken off', async () => {
  const fetchImpl = async (url, options = {}) => {
    if (options.method === 'POST') return { ok: true, status: 201, json: async () => ({ queryId: 'Q1' }) };
    if (options.method === 'DELETE') return { ok: true, status: 204, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ matchCounts: { totalCount: 900 }, matches: [posting()] }) };
  };
  const { complete, queries } = await searchCompanyLoads({ company: 'Coolmore Logistics', token: 't', fetchImpl, sleep: async () => {} });
  assert.equal(complete, false);
  assert.equal(queries, 40, 'it stops asking after 40 searches');
});

test('DAT equipment: VF van or flatbed, FT flatbed with tarps, hazmat types are hazmat; one account group per load', () => {
  const at = type => posting({ matchingAssetInfo: { ...posting().matchingAssetInfo, equipmentType: type } });
  const vf = datMatchToLoad(at('VF'));
  assert.equal(vf.eCode, 'VF'); assert.equal(vf.datGroup, 'van');
  const ft = datMatchToLoad(at('FT'));
  assert.equal(ft.eCode, 'FT'); assert.equal(ft.datGroup, 'flatbed'); assert.match(ft.notes, /Tarps required/);
  const fz = datMatchToLoad(at('FZ'));
  assert.equal(fz.eCode, 'FV'); assert.equal(fz.hazmat, 'true'); assert.equal(fz.datGroup, 'hazmat');
  assert.equal(datMatchToLoad(at('VZ')).datGroup, 'hazmat');
  assert.equal(datMatchToLoad(at('VM')).team, 'true');
  assert.equal(groupDatMatches([at('DD'), at('PO')]).length, 0, 'equipment the TMS does not post is left out');
  const rated = datGroupToLoad([posting({ loadBoardRateInfo: { nonBookable: { rateUsd: 2600 } } }), posting({ loadBoardRateInfo: { nonBookable: { rateUsd: 2400 } } })]);
  assert.deepEqual(rated.datRates, [2400, 2600]);
});

// A stand-in for DAT's search: it keeps the searches it was given, answers 500 postings per read
// (newest first, or oldest first with orderBy=desc(age)) with its count, and has no next page.
const TYPE_CLASS = { V: 'V', VM: 'S', F: 'F', R: 'R', VZ: 'Z', RZ: 'Z', SD: 'D', CN: 'N' };
function fakeDat(postings, { refuse = () => false } = {}) {
  const searches = new Map();
  const log = { created: [], reads: 0, deleted: 0, refused: 0 };
  const answer = (status, body, headers = {}) => ({ ok: status < 300, status, json: async () => body, headers: { get: name => headers[name.toLowerCase()] ?? null } });
  const fetchImpl = async (url, options = {}) => {
    if (refuse(log)) { log.refused += 1; return answer(429, {}, { 'retry-after': '7' }); }
    if (options.method === 'POST') {
      const id = 'Q' + (searches.size + 1);
      const criteria = JSON.parse(options.body).criteria;
      searches.set(id, criteria);
      log.created.push(criteria);
      return answer(201, { queryId: id });
    }
    if (options.method === 'DELETE') { log.deleted += 1; return answer(204, {}); }
    const [, id, query] = url.match(/queryMatches\/(\w+)\?(.*)$/);
    const criteria = searches.get(id);
    const destinations = criteria.lane.destination.area?.states;
    const fits = postings.filter(item => criteria.lane.equipment.classes.includes(TYPE_CLASS[item.matchingAssetInfo.equipmentType])
      && criteria.lane.origin.area.states.includes(item.matchingAssetInfo.origin.stateProv)
      && (!destinations || destinations.includes(item.matchingAssetInfo.destination.place.stateProv)));
    const ordered = [...fits].sort((a, b) => (/orderBy=desc\(age\)/.test(query) ? a.age - b.age : b.age - a.age));
    log.reads += 1;
    return answer(200, { matchCounts: { totalCount: fits.length }, matches: ordered.slice(0, 500) });
  };
  return { fetchImpl, log };
}
// count postings: pickup states by share (like a real company: a few big states, many small ones),
// delivery states one after another, newest = highest age number.
const SHARES = { TX: 6, CA: 5, GA: 4, OH: 3, FL: 3, IL: 3, PA: 2, NC: 2, TN: 2, MO: 2, IN: 2, AZ: 1, WA: 1, NJ: 1, MI: 1, KY: 1, AL: 1 };
function manyPostings(count, { states = SHARES, type = 'V', dests = ['IL', 'WY', 'FL', 'GA', 'NV'], from = 0 } = {}) {
  const wheel = Object.entries(states).flatMap(([state, share]) => Array.from({ length: share }, () => state));
  return Array.from({ length: count }, (_, i) => ({ ...posting({ postingId: type + '-' + (from + i) }), age: from + i,
    matchingAssetInfo: { origin: { city: 'A', stateProv: wheel[i % wheel.length], postalCode: '10001' }, destination: { place: { city: 'B', stateProv: dests[i % dests.length], postalCode: '60601' } }, equipmentType: type } }));
}
const quiet = { sleep: async () => {} };

test('up to 1,000 postings come from one search: read newest first, then oldest first', async () => {
  const dat = fakeDat(manyPostings(800));
  const { matches, complete, queries, total } = await searchCompanyLoads({ company: 'Coolmore Logistics', token: 't', fetchImpl: dat.fetchImpl, ...quiet });
  assert.equal(matches.length, 800);
  assert.equal(total, 800);
  assert.equal(complete, true);
  assert.equal(queries, 1);
  assert.equal(dat.log.reads, 2);
  assert.equal(dat.log.deleted, 1, 'the search is deleted after it is read');
});

test('a big company (12/10: Nolan 4,009 postings came back 3,327) is read whole, cut by pickup state', async () => {
  const postings = [...manyPostings(3400), ...manyPostings(350, { type: 'F', from: 3400 }), ...manyPostings(250, { type: 'R', from: 3750 }), ...manyPostings(9, { type: 'VZ', from: 4000 })];
  const dat = fakeDat(postings);
  const { matches, complete, queries, total } = await searchCompanyLoads({ company: 'Coolmore Logistics', token: 't', fetchImpl: dat.fetchImpl, ...quiet });
  assert.equal(total, 4009);
  assert.equal(matches.length, 4009, 'every posting, flatbeds and reefers too');
  assert.equal(complete, true);
  assert.ok(queries <= 16, 'in ' + queries + ' searches (it was 24, and not enough)');
  assert.equal(dat.log.deleted, queries);
  // Every state is asked for once the search is cut: none is left out.
  const pieces = dat.log.created.slice(1);
  assert.deepEqual([...new Set(pieces.flatMap(criteria => criteria.lane.origin.area.states))].sort(), [...DAT_SEARCH_STATES].sort());
});

test('one state with more than 1,000 postings is cut by delivery state', async () => {
  const postings = [...manyPostings(2000, { states: { TX: 1 } }), ...manyPostings(300, { states: { TX: 1 }, type: 'R', from: 2000 })];
  const dat = fakeDat(postings);
  const { matches, complete, queries } = await searchCompanyLoads({ company: 'Coolmore Logistics', token: 't', fetchImpl: dat.fetchImpl, ...quiet });
  assert.equal(matches.length, 2300);
  assert.equal(complete, true);
  assert.ok(queries <= 10, 'in ' + queries + ' searches');
  assert.ok(dat.log.created.some(criteria => criteria.lane.destination.area), 'delivery states were used');
  // One state, one delivery state, more than 1,000: one equipment class at a time; what still does not
  // fit is not called complete.
  const packed = fakeDat([...manyPostings(900, { states: { TX: 1 }, dests: ['IL'] }), ...manyPostings(400, { states: { TX: 1 }, dests: ['IL'], type: 'R', from: 900 })]);
  const byClass = await searchCompanyLoads({ company: 'Coolmore Logistics', token: 't', fetchImpl: packed.fetchImpl, maxQueries: 80, ...quiet });
  assert.equal(byClass.matches.length, 1300);
  assert.equal(byClass.complete, true);
  const tooMany = fakeDat(manyPostings(1100, { states: { TX: 1 }, dests: ['IL'] }));
  const cut = await searchCompanyLoads({ company: 'Coolmore Logistics', token: 't', fetchImpl: tooMany.fetchImpl, maxQueries: 80, ...quiet });
  assert.equal(cut.complete, false, '1,100 vans from one state to one state do not fit: said, not hidden');
});

test('how a search is cut: big states alone, small ones together, every state once', () => {
  const sample = manyPostings(1000, { states: { TX: 5, CA: 3, GA: 1, OH: 1 }, dests: ['IL'] });
  const parts = splitDatSearch({ classes: DAT_SEARCH_CLASSES, states: DAT_SEARCH_STATES, destinations: null }, sample, 3000);
  assert.deepEqual(parts[0].states, ['TX'], 'Texas (about 1,500) is a piece of its own');
  assert.deepEqual(parts.flatMap(part => part.states).sort(), [...DAT_SEARCH_STATES].sort());
  assert.ok(parts.length <= 8);
  assert.equal(splitDatSearch({ classes: ['V'], states: ['TX'], destinations: ['IL'] }, sample, 3000), null, 'one class, one state, one delivery state cannot be cut');
});

test('DAT says "too many requests": the search waits and asks again; it gives up only after three waits', async () => {
  const waits = [];
  let failNext = true;
  const dat = fakeDat(manyPostings(40), { refuse: () => { const now = failNext; failNext = false; return now; } });
  const { matches, complete } = await searchCompanyLoads({ company: 'Coolmore Logistics', token: 't', fetchImpl: dat.fetchImpl, sleep: async ms => { waits.push(ms); } });
  assert.equal(matches.length, 40);
  assert.equal(complete, true);
  assert.deepEqual(waits, [7000], 'as long as DAT asked for');
  const always = fakeDat(manyPostings(40), { refuse: () => true });
  await assert.rejects(searchCompanyLoads({ company: 'Coolmore Logistics', token: 't', fetchImpl: always.fetchImpl, sleep: async () => {} }), error => error.status === 429);
  assert.equal(always.log.refused, 4, 'asked once and three more times');
});

test('only hazmat wanted (RXO, 12/10): only DAT\'s hazmat class is asked for', async () => {
  assert.deepEqual(datClassesFor(['hazmat']), ['Z']);
  assert.deepEqual(datClassesFor(['van']), DAT_SEARCH_CLASSES, 'van-or-flatbed postings sit in the flatbed class');
  assert.deepEqual(datClassesFor(['hazmat', 'van']), DAT_SEARCH_CLASSES);
  assert.deepEqual(datClassesFor([]), DAT_SEARCH_CLASSES);
  const dat = fakeDat([...manyPostings(5000), ...manyPostings(120, { type: 'VZ', from: 5000 })]);
  const { matches, complete, queries } = await searchCompanyLoads({ company: 'Coolmore Logistics', token: 't', fetchImpl: dat.fetchImpl, groups: ['hazmat'], ...quiet });
  assert.equal(matches.length, 120);
  assert.equal(queries, 1);
  assert.equal(complete, true);
  assert.deepEqual(dat.log.created[0].lane.equipment.classes, ['Z']);
});

test('the poster\'s reference ID on DAT is the load number (Daniel 2026-12-09)', () => {
  const load = datMatchToLoad(posting({ postersReferenceId: ' 1209ott1 ' }));
  assert.equal(load.id, '1209OTT1');
  assert.equal(load.datReference, '1209OTT1');
  assert.match(datMatchToLoad(posting()).id, /^DAT-/, 'no reference: a DAT- number');
  const two = datGroupToLoad([posting({ postersReferenceId: 'A1' }), posting({ postersReferenceId: 'B2' })]);
  assert.match(two.notes, /Reference IDs: A1, B2/);
});
