import test from 'node:test';
import assert from 'node:assert/strict';
import { datMatchToLoad, datGroupToLoad, groupDatMatches, searchCompanyLoads } from './_lib/datSearch.js';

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
  assert.deepEqual(criteria.lane.equipment, { classes: ['V', 'F', 'R'] });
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
  const { complete } = await searchCompanyLoads({ company: 'Coolmore Logistics', token: 't', fetchImpl });
  assert.equal(complete, false);
});
