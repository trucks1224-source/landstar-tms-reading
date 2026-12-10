import test from 'node:test';
import assert from 'node:assert/strict';
import { datMatchToLoad, searchCompanyLoads } from './_lib/datSearch.js';

// Shaped like the real Coolmore Logistics match DAT returned on 12/09.
const match = {
  postingId: 'ZS1ubyS7',
  availability: { earliestWhen: '2026-12-16T08:00:00.000Z', latestWhen: '2026-12-17T07:59:59.999Z' },
  matchingAssetInfo: {
    origin: { city: 'Paragould', stateProv: 'AR', postalCode: '72450' },
    destination: { place: { city: 'Canton', stateProv: 'MS', postalCode: '39046' } },
    equipmentType: 'F'
  },
  posterInfo: { companyName: 'Coolmore Logistics', contact: { phone: '+18005550100' } },
  tripLength: { miles: 712 },
  maximumWeightPounds: 45800,
  maximumLengthFeet: 48,
  comments: 'tarps',
  loadBoardRateInfo: { nonBookable: { rateUsd: 2450, basis: 'FLAT' } }
};

test('a DAT match becomes a TMS load: DAT posting # as order #, pickup 8 to 4 on its day, rate, weight, miles, notes', () => {
  const load = datMatchToLoad(match, { company: 'Coolmore Logistics' });
  assert.equal(load.id, 'DAT-ZS1ubyS7');
  assert.equal(load.route, 'PARAGOULD, AR → CANTON, MS');
  assert.equal(load.pickupTime, '12/16/2026 0800 - 1600');
  assert.equal(load.origZip, '72450');
  assert.equal(load.eCode, 'F');
  assert.equal(load.weight, '45800 lbs');
  assert.equal(load.miles, '712');
  assert.equal(load.rateInput, '2450');
  assert.equal(load.rateSource, 'dat-screenshot');
  assert.match(load.notes, /DAT comments: tarps · Posted by Coolmore Logistics \+18005550100 · 48 ft/);
  const twoDays = datMatchToLoad({ ...match, availability: { earliestWhen: '2026-12-10T08:00:00Z', latestWhen: '2026-12-12T07:59:59Z' } });
  assert.equal(twoDays.pickupTime, '12/10/2026 0800 - 12/11/2026 1600');
  const noRate = datMatchToLoad({ ...match, loadBoardRateInfo: undefined });
  assert.equal(noRate.rateInput, '');
  assert.equal(noRate.rateSource, undefined);
});

test('the search asks DAT for that company only, keeps only its loads, and deletes the search', async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : null });
    if (options.method === 'POST') return { ok: true, status: 201, json: async () => ({ queryId: 'Q1' }) };
    if (options.method === 'DELETE') return { ok: true, status: 204, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ matchCounts: { totalCount: 2 }, matches: [match, { ...match, postingId: 'X', posterInfo: { companyName: 'Someone Else' } }] }) };
  };
  const { matches } = await searchCompanyLoads({ company: 'Coolmore Logistics', token: 't', fetchImpl, now: Date.parse('2026-12-09T20:00:00Z') });
  assert.equal(matches.length, 1);
  assert.deepEqual(calls[0].body.criteria.includeCompanies, ['Coolmore Logistics']);
  assert.deepEqual(calls[0].body.criteria.lane.equipment, { classes: ['V', 'F', 'R'] }, 'whole classes: FD loads too');
  assert.equal(calls[0].body.criteria.availability.earliestWhen, '2026-12-09T05:00:00.000Z', 'from the start of today');
  assert.match(calls[1].url, /queryMatches\/Q1\?limit=500$/);
  assert.equal(calls[2].method, 'DELETE');
  await assert.rejects(searchCompanyLoads({ company: '', token: 't', fetchImpl }), /No DAT company name/);
});
