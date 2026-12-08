import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildDatLoadBody, readPostingId, createDatPostingService, DAT_REPOST_MINUTES } from './_lib/datPosting.js';

const posting = {
  customer: 'AMERI 18347- ATZ', referenceId: '5001',
  origin: { city: 'Colony', state: 'WY', zip: '' }, destination: { city: 'Red Bluff', state: 'CA', zip: '96080' },
  equipmentType: 'V', lengthFeet: 53, weightPounds: 42000,
  earliestAvailabilityWhen: '2026-11-30T13:00:00.000Z', latestAvailabilityWhen: '2026-11-30T14:00:00.000Z',
  rateUsd: 0, comments: []
};

// A fake DAT: records calls, hands out posting ids, refuses a second live posting with the
// same referenceId (like DAT staging did), and can fail on demand.
function fakeDat() {
  const calls = [];
  const live = new Map();
  let next = 1;
  const fail = { post: null, delete: null };
  const request = async (method, apiPath, body) => {
    calls.push({ method, apiPath, body });
    if (method === 'POST' && apiPath === '/posting/v2/loads') {
      if (fail.post) return { ok: false, status: fail.post, result: { errors: [{ dataPath: '/lane', message: ': DAT is down' }] } };
      if ([...live.values()].includes(body.referenceId)) {
        return { ok: false, status: 422, result: { errors: [{ dataPath: '/referenceId', message: 'The referenceId is already in use' }] } };
      }
      const id = `XS00${next++}`;
      live.set(id, body.referenceId);
      return { ok: true, status: 201, result: { id } };
    }
    if (method === 'DELETE') {
      if (fail.delete) return { ok: false, status: fail.delete, result: { message: 'try later' } };
      const id = apiPath.split('/').pop();
      return live.delete(id) ? { ok: true, status: 200, result: {} } : { ok: false, status: 404, result: {} };
    }
    return { ok: true, status: 200, result: {} };
  };
  return { calls, request, fail, live };
}

const tempStore = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dat-')), 'dat-postings.json');

test('DAT body: lane, equipment, dates; no rate block when the rate is 0; rate as a non-bookable offer', () => {
  const { body, error } = buildDatLoadBody(posting);
  assert.equal(error, undefined);
  assert.deepEqual(body.lane, { origin: { city: 'Colony', stateProv: 'WY' }, destination: { city: 'Red Bluff', stateProv: 'CA', postalCode: '96080' } });
  assert.deepEqual(body.freight, { equipmentType: 'V', fullPartial: 'FULL', lengthFeet: 53, weightPounds: 42000 });
  assert.deepEqual(body.exposure.audience, { loadBoard: { includesExtendedNetwork: false } });
  assert.equal(body.exposure.earliestAvailabilityWhen, '2026-11-30T13:00:00.000Z');
  assert.equal(body.exposure.preferredContactMethod, 'EMAIL', 'carriers contact by email, not phone (2026-12-08)');
  assert.equal(body.referenceId, '5001');
  assert.equal(buildDatLoadBody({ ...posting, referenceId: '2274611-ALTA' }).body.referenceId, '2274611A', 'DAT allows 8 characters');
  const priced = buildDatLoadBody({ ...posting, rateUsd: 4800, comments: ['HAZMAT'] }).body;
  assert.deepEqual(priced.exposure.audience.loadBoard.transactionDetails, { loadOfferRateUsd: 4800, transactionType: 'NONBOOKABLE_OFFER_RATE' });
  assert.deepEqual(priced.freight.comments, [{ comment: 'HAZMAT' }]);
  assert.match(buildDatLoadBody({ ...posting, equipmentType: 'D-ST' }).error, /equipment/);
  assert.match(buildDatLoadBody({ ...posting, origin: { city: 'Colony' } }).error, /origin/);
  assert.match(buildDatLoadBody({ ...posting, latestAvailabilityWhen: '2026-11-29T00:00:00Z' }).error, /pickup/);
});

test('DAT posting id comes from the reply or its Location header', () => {
  assert.equal(readPostingId({ id: 'XS1' }), 'XS1');
  assert.equal(readPostingId({ postingId: 'XS2' }), 'XS2');
  assert.equal(readPostingId({}, 'https://freight.api.dat.com/posting/v2/loads/XS3'), 'XS3');
  assert.equal(readPostingId({}, ''), '');
});

test(`DAT loads are reposted every ${DAT_REPOST_MINUTES} minutes: old posting deleted, then posted again`, async () => {
  assert.equal(DAT_REPOST_MINUTES, 15, "every 15 minutes (2026-12-08)");
  let now = Date.parse('2026-11-30T05:00:00Z');
  const dat = fakeDat();
  const service = createDatPostingService({ request: dat.request, storePath: tempStore(), now: () => now });
  const posted = await service.post(posting);
  assert.equal(posted.postingId, 'XS001');
  assert.equal(service.list()[0].body, undefined, 'the list leaves out the request body');

  now += 14 * 60_000;
  assert.deepEqual(await service.repostDue(), { reposted: 0, removed: 0, failed: [] }, 'not yet 15 minutes');
  now += 60_000;
  assert.deepEqual(await service.repostDue(), { reposted: 1, removed: 0, failed: [] });
  const [del, create] = dat.calls.slice(-2);
  assert.equal(del.method, 'DELETE');
  assert.equal(del.apiPath, '/posting/v2/loads/XS001');
  assert.equal(create.method, 'POST');
  assert.deepEqual(create.body, buildDatLoadBody(posting).body, 'same load details');
  assert.deepEqual([...dat.live.keys()], ['XS002'], 'exactly one live posting on DAT');
  const [live] = service.list();
  assert.equal(live.postingId, 'XS002');
  assert.equal(live.referenceId, '5001');
  assert.equal(live.firstPostedAt, '2026-11-30T05:00:00.000Z');
  assert.equal(live.postedAt, '2026-11-30T05:15:00.000Z');
  assert.equal(service.list().length, 1);

  now += 13 * 60_000;
  assert.equal((await service.repostDue()).reposted, 0, 'counts from the last repost');
  now += 2 * 60_000;
  assert.equal((await service.repostDue()).reposted, 1);
  assert.equal(service.list()[0].postingId, 'XS003');

  now = Date.parse('2026-11-30T14:01:00Z');
  assert.deepEqual(await service.repostDue(), { reposted: 0, removed: 1, failed: [] }, 'pickup window over');
  assert.deepEqual([...dat.live.keys()], []);
  assert.deepEqual(service.list(), []);
});

test('repost failures: old posting kept if DAT will not delete it; a failed new post is retried next pass', async () => {
  let now = Date.parse('2026-11-30T05:00:00Z');
  const dat = fakeDat();
  const service = createDatPostingService({ request: dat.request, storePath: tempStore(), now: () => now });
  await service.post(posting);

  now += DAT_REPOST_MINUTES * 60_000;
  dat.fail.delete = 500;
  const kept = await service.repostDue();
  assert.equal(kept.reposted, 0);
  assert.deepEqual([...dat.live.keys()], ['XS001'], 'old posting still up');
  assert.equal(dat.calls.filter(call => call.method === 'POST').length, 1, 'no second post');
  assert.equal(service.list()[0].lastError, 'try later');

  dat.fail.delete = null;
  dat.fail.post = 503;
  now += 30_000;
  const off = await service.repostDue();
  assert.match(off.failed[0], /^5001: off DAT, reposting next pass: lane DAT is down$/);
  assert.deepEqual([...dat.live.keys()], []);
  assert.equal(service.list()[0].offBoard, true);

  dat.fail.post = null;
  now += 30_000;
  assert.deepEqual(await service.repostDue(), { reposted: 1, removed: 0, failed: [] }, 'posted again right away');
  assert.deepEqual([...dat.live.keys()], ['XS002']);
  const [record] = service.list();
  assert.equal(record.postingId, 'XS002');
  assert.equal(record.offBoard, undefined);
  assert.equal(record.lastError, undefined);
});

test('posting a load again with a new lane replaces its DAT posting; each account keeps its own', async () => {
  const dat = fakeDat();
  const service = createDatPostingService({ request: dat.request, storePath: tempStore(), now: () => Date.parse('2026-11-30T05:00:00Z') });
  await service.post(posting);
  const again = await service.post({ ...posting, destination: { city: 'Redding', state: 'CA', zip: '' } });
  assert.equal(again.postingId, 'XS002');
  assert.ok(dat.calls.some(call => call.method === 'DELETE' && call.apiPath === '/posting/v2/loads/XS001'));
  assert.deepEqual(service.list().map(record => record.postingId), ['XS002']);
  await service.post({ ...posting, customer: 'AMERI 18347- ATZ H', referenceId: '5002' });
  assert.equal(service.list().length, 2, 'another account keeps its own posting');
  assert.equal((await service.remove('XS002')).ok, true);
  assert.deepEqual(service.list().map(record => record.postingId), ['XS003']);
});

test('postings sign in as the posting user; if DAT refuses that user, the rate user posts and it retries later (2026-12-08)', async () => {
  const { postingToken, resetPostingUserRefusal } = await import('./_lib/datPosting.js');
  resetPostingUserRefusal();
  const config = { postingUserUsername: 'daniel.gomez@landstarmail.com' };
  const logs = [];
  const ok = await postingToken(config, { getPosting: async () => 'post-token', getRate: async () => 'rate-token', now: 1000 });
  assert.deepEqual(ok, { token: 'post-token', posting: true });
  const refused = async () => { throw Object.assign(new Error('DAT user authentication failed (403).'), { datSignIn: true }); };
  const fallback = await postingToken(config, { getPosting: refused, getRate: async () => 'rate-token', now: 2000, log: line => logs.push(line) });
  assert.deepEqual(fallback, { token: 'rate-token', posting: false });
  assert.match(logs[0], /daniel\.gomez@landstarmail\.com/);
  let tried = 0;
  await postingToken(config, { getPosting: async () => { tried += 1; return 'post-token'; }, getRate: async () => 'rate-token', now: 2000 + 60 * 1000 });
  assert.equal(tried, 0, 'not asked again right away');
  const later = await postingToken(config, { getPosting: async () => 'post-token', getRate: async () => 'rate-token', now: 2000 + 31 * 60 * 1000 });
  assert.equal(later.posting, true, 'tried again after 30 minutes');
  await assert.rejects(postingToken(config, { getPosting: async () => { throw new Error('network down'); }, getRate: async () => 'rate-token', now: 9e9 }), /network down/);
});

test('DAT gets the pickup date as Pacific reads it, the hours as text, and the real end still takes it down (DAT support 2026-12-08)', async () => {
  const { buildDatLoadBody } = await import('./_lib/datPosting.js');
  const { buildDatPosting, datHoursText } = await import('../src/app/datPosting.js');
  // Midnight-to-noon pickup in New York on 12/9: Pacific would read 05:00 UTC as 12/8.
  const { posting } = buildDatPosting('R X O 2429200 - VAN', {
    eCode: 'V', id: 'T1', origCity: 'ALBANY', origSt: 'NY', destCity: 'DENVER', destSt: 'CO', weight: '40000', rateInput: '1000',
    pickupTime: '12/09/2026 0000 - 12/09/2026 1200', deliveryTime: '12/11/2026 0800 - 12/11/2026 0800'
  });
  assert.equal(posting.pickupHours, 'Dec 9 @ 12am-12pm ET');
  assert.equal(posting.dropOffHours, 'Dec 11 @ 8am MT');
  const { body, takeDownAfter } = buildDatLoadBody(posting);
  assert.equal(body.exposure.earliestAvailabilityWhen, '2026-12-09T20:00:00.000Z', '12/9 in Pacific time');
  assert.equal(body.exposure.latestAvailabilityWhen, '2026-12-09T20:00:00.000Z');
  assert.equal(body.freight.pickupHours, 'Dec 9 @ 12am-12pm ET');
  assert.equal(body.freight.dropOffHours, 'Dec 11 @ 8am MT');
  assert.equal(takeDownAfter, '2026-12-09T17:00:00.000Z', 'comes down at noon Eastern, the real end');
  // Noon pickups and the other shapes.
  const serial = (y, m, d, h, min = 0) => (Date.UTC(y, m - 1, d, h, min) - Date.UTC(1899, 11, 30)) / 86400000;
  assert.equal(datHoursText(serial(2026, 12, 9, 12), serial(2026, 12, 9, 12), 'America/Denver'), 'Dec 9 @ 12pm MT');
  assert.equal(datHoursText(serial(2026, 12, 12, 8), serial(2026, 12, 12, 12), 'America/Denver'), 'Dec 12 @ 8am-12pm MT');
  assert.equal(datHoursText(serial(2026, 12, 9, 0), serial(2026, 12, 9, 23, 59), 'America/Chicago'), 'Dec 9 @ any time');
  assert.equal(datHoursText(serial(2026, 12, 9, 8), serial(2026, 12, 10, 16), 'America/Chicago'), 'Dec 9 8am - Dec 10 4pm CT');
  assert.equal(datHoursText(serial(2026, 12, 9, 13, 30), serial(2026, 12, 9, 13, 30), 'America/New_York'), 'Dec 9 @ 1:30pm ET');
});

test('an edit of a load already on DAT is a PATCH of that posting; if DAT no longer has it, it is posted fresh (2026-12-08)', async () => {
  const dat = fakeDat();
  const service = createDatPostingService({ request: dat.request, storePath: tempStore(), now: () => Date.parse('2026-11-30T05:00:00Z') });
  await service.post(posting);
  const edited = await service.post({ ...posting, rateUsd: 1800, comments: ['Drop trailer available'] });
  assert.equal(edited.edited, true);
  assert.equal(edited.postingId, 'XS001', 'the same posting');
  const patch = dat.calls.find(call => call.method === 'PATCH');
  assert.equal(patch.apiPath, '/posting/v2/loads/XS001');
  assert.deepEqual(Object.keys(patch.body).sort(), ['exposure', 'freight'], 'no lane in a PATCH');
  assert.equal(patch.body.exposure.audience.loadBoard.transactionDetails.loadOfferRateUsd, 1800);
  assert.deepEqual(patch.body.freight.comments, [{ comment: 'Drop trailer available' }]);
  assert.equal(dat.calls.filter(call => call.method === 'DELETE').length, 0);
  assert.equal(service.list()[0].postingId, 'XS001', 'still one posting');
  // DAT lost it: PATCH answers 404, so it is taken down here and posted fresh.
  const lost = fakeDat();
  const service2 = createDatPostingService({ request: async (method, apiPath, body) => (method === 'PATCH' ? { ok: false, status: 404, result: {} } : lost.request(method, apiPath, body)), storePath: tempStore(), now: () => 0 });
  await service2.post(posting);
  const fresh = await service2.post({ ...posting, rateUsd: 1800 });
  assert.equal(fresh.postingId, 'XS002');
  assert.equal(fresh.edited, undefined);
});

test('the DAT Comment from the load card goes on the posting with HAZMAT / TEAM (2026-12-08)', async () => {
  const { buildDatPosting } = await import('../src/app/datPosting.js');
  const { posting: built } = buildDatPosting('R X O 2429200 - VAN', {
    eCode: 'VZ', id: 'T2', origCity: 'ALBANY', origSt: 'NY', destCity: 'DENVER', destSt: 'CO', weight: '40000', rateInput: '1000',
    pickupTime: '12/09/2026 0800 - 12/09/2026 1200', datComment: '  Quick load,   drop trailer  '
  });
  assert.deepEqual(built.comments, ['HAZMAT', 'Quick load, drop trailer']);
});

test('hand-added loads get an AMERI-style DAT reference; a new reference posts fresh, not a PATCH (2026-12-08)', async () => {
  const { datReferenceFor, buildDatPosting } = await import('../src/app/datPosting.js');
  const serial = (y, m, d, h) => (Date.UTC(y, m - 1, d, h) - Date.UTC(1899, 11, 30)) / 86400000;
  const base = { origCity: 'VANCOUVER', destCity: 'LOVELL', destSt: 'WY' };
  assert.equal(datReferenceFor({ ...base, id: '1', manualEntry: true }, serial(2026, 12, 8, 8)), '1208VANL');
  assert.equal(datReferenceFor({ ...base, id: 'MANUAL-1796666401805-98yvlt57', origCity: 'Alvin' }, serial(2026, 12, 9, 8)), '1209ALVL');
  assert.equal(datReferenceFor({ ...base, id: '85' }, serial(2026, 12, 8, 8)), '1208VANL');
  assert.equal(datReferenceFor({ ...base, id: '1209MEN1' }, serial(2026, 12, 9, 8)), '1209MEN1', 'regular AMERI ids stay');
  assert.equal(datReferenceFor({ ...base, id: '2293384' }, serial(2026, 12, 9, 8)), '2293384', 'Para / RXO load numbers stay');
  const { posting: built } = buildDatPosting('AMERI 18347- ATZ', { ...base, id: '1', manualEntry: true, origSt: 'WA', eCode: 'V', weight: '40000', rateInput: '5000', pickupTime: '12/08/2026 0800 - 12/08/2026 1500' });
  assert.equal(built.referenceId, '1', 'the TMS still matches the posting to load 1');
  assert.equal(built.datReferenceId, '1208VANL');
  // An old posting under reference "1": the next post takes it down and posts the new reference.
  const dat = fakeDat();
  const service = createDatPostingService({ request: dat.request, storePath: tempStore(), now: () => Date.parse('2026-11-30T05:00:00Z') });
  await service.post({ ...posting, referenceId: '1' });
  const again = await service.post({ ...posting, referenceId: '1', datReferenceId: '1208VANL' });
  assert.equal(again.edited, undefined);
  assert.ok(dat.calls.some(call => call.method === 'DELETE'));
  assert.equal(dat.calls.filter(call => call.method === 'POST').pop().body.referenceId, '1208VANL');
});

test('AMERI loads picking up in York, PA never go to DAT (Landstar only, 2026-12-08)', async () => {
  const { buildDatPosting } = await import('../src/app/datPosting.js');
  const york = { eCode: 'V', id: '1209ATL1', origCity: 'York', origSt: 'PA', destCity: 'ATLANTA', destSt: 'GA', weight: '40000', rateInput: '2000', pickupTime: '12/09/2026 0600 - 12/09/2026 2000' };
  assert.match(buildDatPosting('AMERI 18347- ATZ', york).error, /York, PA.*not brokerable/);
  assert.ok(buildDatPosting('R X O 2429200 - VAN', york).posting, 'other customers from York still post');
  assert.ok(buildDatPosting('AMERI 18347- ATZ', { ...york, origCity: 'COLONY', origSt: 'WY' }).posting, 'other AMERI origins still post');
});
