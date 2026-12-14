import test from 'node:test';
import assert from 'node:assert/strict';
import { processTeamBotRequest } from './_lib/teamBotRequest.js';
import { approveRequest, isFreshReport, makeReport, MAX_REPORT_RAISES } from './_lib/teamBotCloud.js';
import { hashKey } from './_lib/teamBotKeys.js';

// In-memory team_data and sign-in, like the Supabase client the endpoint uses.
function fakeClient(users = {}) {
  const rows = {};
  const client = {
    rows,
    auth: { getUser: async token => (users[token] ? { data: { user: users[token] } } : { error: new Error('bad token') }) },
    from: () => ({
      select: () => ({ eq: (_col, key) => ({ maybeSingle: async () => ({ data: key in rows ? { value: rows[key] } : null }) }) }),
      upsert: async row => { rows[row.key] = row.value; return {}; }
    })
  };
  return client;
}

test('a bot asks to connect, Daniel approves it, then it reports and picks up jobs', async () => {
  const client = fakeClient({ 'jorge-token': { id: 'jorge', email: 'jorge@example.com' } });
  const call = (body, extra = {}) => processTeamBotRequest({ method: 'POST', body, ...extra }, { getClient: () => client, now: 1000, newId: () => 'job-1' });
  const key = 'k'.repeat(43);

  // Not approved yet: report is refused, the bot asks to connect.
  let reply = await call({ action: 'report', status: { state: 'logged-in' } }, { teamKey: key });
  assert.equal(reply.status, 401);
  reply = await call({ action: 'request', key, postingCode: 'atz', computer: 'JORGE-PC' });
  assert.equal(reply.status, 200);
  const requests = JSON.parse(client.rows.teamBotRequests);
  assert.deepEqual(requests[hashKey(key)], { postingCode: 'ATZ', computer: 'JORGE-PC', at: 1000 });
  assert.equal((await call({ action: 'report', status: {} }, { teamKey: key })).body.waiting, true);

  // Daniel approves it for Jorge (TeamStatusPanel writes these two values).
  const approved = approveRequest({}, requests, hashKey(key), 'jorge', 'jorge@example.com');
  client.rows.teamBotKeys = JSON.stringify(approved.keys);
  client.rows.teamBotRequests = JSON.stringify(approved.requests);

  // Jorge's TMS leaves Remove all; the bot reports and gets it; next report confirms it.
  reply = await call({ action: 'job', type: 'mass-unpost', payload: { customer: 'AMERI' } }, { authorization: 'Bearer jorge-token' });
  assert.deepEqual(reply.body, { ok: true, id: 'job-1' });
  reply = await call({ action: 'report', status: { state: 'logged-in', message: 'Watching for exports' }, computer: 'JORGE-PC' }, { teamKey: key });
  assert.equal(reply.status, 200);
  assert.deepEqual(reply.body.jobs.map(job => [job.type, job.payload.customer]), [['mass-unpost', 'AMERI']]);
  reply = await call({ action: 'report', status: { state: 'logged-in' }, ack: ['job-1'] }, { teamKey: key });
  assert.deepEqual(reply.body.jobs, []);

  // Jorge's TMS reads its bot's report.
  reply = await call({ action: 'mine' }, { authorization: 'Bearer jorge-token' });
  assert.equal(reply.body.report.state, 'logged-in');
  assert.equal(reply.body.fresh, true);
  assert.equal(isFreshReport(reply.body.report, 1000 + 6 * 60 * 1000), false, 'older than 5 minutes: not fresh');
});

test('refuses strangers: no sign-in, bad key, unknown jobs', async () => {
  const client = fakeClient({});
  const call = (body, extra = {}) => processTeamBotRequest({ method: 'POST', body, ...extra }, { getClient: () => client });
  assert.equal((await call({ action: 'mine' })).status, 401);
  assert.equal((await call({ action: 'job', type: 'unpost', payload: { postings: [] } }, { authorization: 'Bearer nope' })).status, 401);
  await assert.rejects(() => call({ action: 'request', key: 'short' }), /Not a bot key/);
  assert.equal((await processTeamBotRequest({ method: 'GET' }, { getClient: () => client })).status, 405);
});

test("a teammate's Book Load reaches their bot through the cloud, and its result comes back (2026-12-07)", async () => {
  const client = fakeClient({ 'jorge-token': { id: 'jorge', email: 'jorge@example.com' } });
  const call = (body, extra = {}) => processTeamBotRequest({ method: 'POST', body, ...extra }, { getClient: () => client, now: 1000, newId: () => 'job-a' });
  const booking = { customer: 'R X O 2429200 - ATZ', loadId: '24900001', truck: '582212', posting: { originZip: '55401', destZip: '72143', pickupThru: '12/08/26 08:00', weight: 42000 } };
  assert.deepEqual((await call({ action: 'job', type: 'assign', payload: { bookings: [booking] } }, { authorization: 'Bearer jorge-token' })).body, { ok: true, id: 'job-a' });
  assert.equal(JSON.parse(client.rows.teamBotJobs).jorge[0].type, 'assign');
  await assert.rejects(() => call({ action: 'job', type: 'assign', payload: {} }, { authorization: 'Bearer jorge-token' }), /No bookings/);
  const now = 5 * 24 * 60 * 60 * 1000;
  const report = makeReport({ assignResults: [{ customer: 'R X O 2429200 - ATZ', loadId: '24900001', truck: '582212', ok: true, message: 'Assigned 582212 - LDWY', landstarLoadId: '193100001', at: now - 1000 }] }, now);
  assert.deepEqual(report.assigns, [{ customer: 'R X O 2429200 - ATZ', loadId: '24900001', truck: '582212', ok: true, message: 'Assigned 582212 - LDWY', landstarLoadId: '193100001', at: now - 1000 }]);
});

test("a teammate bot's removal results go in its cloud report (covered loads turn RMOV, 2026-12-07)", () => {
  const now = 10 * 24 * 60 * 60 * 1000;
  const results = [
    { customer: 'R X O 2429200 - ATZ', loadId: '24900001', state: 'removed', at: now - 60 * 1000, extra: 'dropped' },
    { customer: 'R X O 2429200 - ATZ', loadId: '24800001', state: 'removed', at: now - 3 * 24 * 60 * 60 * 1000 },
    { loadId: 'no-customer', state: 'removed', at: now }
  ];
  assert.deepEqual(makeReport({ state: 'logged-in', removalResults: results }, now).removals,
    [{ customer: 'R X O 2429200 - ATZ', loadId: '24900001', state: 'removed', at: now - 60 * 1000 }]);
  assert.equal('removals' in makeReport({ state: 'logged-in' }, now), false);
});

test("a teammate's offer on their own load goes into Daniel's chat queue once (Olga 2026-12-07)", async () => {
  const client = fakeClient({ 'olga-token': { id: 'olga', email: 'olga@example.com' } });
  const call = (body, extra = {}) => processTeamBotRequest({ method: 'POST', body, ...extra }, { getClient: () => client, now: 2000 });
  const offer = { action: 'offer', kind: 'rxo', text: 'ANP (Olga): Offer on 24900001 $1,500', key: 'offer|R X O 2429200 - ATZ|24900001|1' };
  assert.equal((await call(offer)).status, 401, 'signed in only');
  assert.deepEqual((await call(offer, { authorization: 'Bearer olga-token' })).body, { ok: true });
  await call(offer, { authorization: 'Bearer olga-token' });
  assert.deepEqual(JSON.parse(client.rows.chatOutbox), [{ kind: 'rxo', text: offer.text, key: offer.key, at: 2000, by: 'olga' }]);
  assert.equal((await call({ ...offer, kind: 'email' }, { authorization: 'Bearer olga-token' })).status, 400);
  // An offer she made in the chat by hand (only written down) and a CH offer (12/14).
  await call({ ...offer, key: 'manual|rxo|24900002|3', manual: true, loadId: '#24900002' }, { authorization: 'Bearer olga-token' });
  await call({ ...offer, kind: 'ch', key: 'offer|CH|5|4' }, { authorization: 'Bearer olga-token' });
  const list = JSON.parse(client.rows.chatOutbox);
  assert.deepEqual(list[1], { kind: 'rxo', text: offer.text, key: 'manual|rxo|24900002|3', at: 2000, by: 'olga', manual: true, loadId: '24900002' });
  assert.equal(list[2].kind, 'ch');
});

test("a teammate bot's rate raises go in its cloud report (Daniel 2026-12-07: ATZ showed no ⬆ RAISED)", () => {
  const raise = n => ({
    landstarLoadId: String(193000000 + n), posting: { originZip: '55401', destZip: '72143', pickupThru: '12/07/26 08:00', weight: 42000 },
    lane: 'Fridley, MN -> Searcy, AR', from: 2500, to: 2635 + n, competitor: 'NJP', competitorRate: 2625, hazmat: false, at: 1000 + n
  });
  const report = makeReport({ state: 'logged-in', message: 'Ready', rateRaises: Array.from({ length: 40 }, (_, n) => raise(n)) }, 5000, 'Bossman');
  assert.equal(report.raises.length, MAX_REPORT_RAISES);
  assert.deepEqual(report.raises.at(-1), {
    landstarLoadId: '193000039', posting: { originZip: '55401', destZip: '72143', pickupThru: '12/07/26 08:00', weight: 42000 },
    lane: 'Fridley, MN -> Searcy, AR', from: 2500, to: 2674, competitor: 'NJP', competitorRate: 2625, at: 1039
  });
  assert.equal('raises' in makeReport({ state: 'logged-in' }, 5000), false);
  assert.equal(makeReport({ rateRaises: [{ to: 900, at: 1 }] }, 5000).raises, undefined, 'a raise without its posting is left out');
});

test("tracking: the teammate's newest booked-load list replaces an older one, and Clarity results come back in the report (2026-12-08)", async () => {
  const { addJob, reportTracking } = await import('./_lib/teamBotCloud.js');
  let jobs = addJob({}, 'ivan', { type: 'tracking', payload: { loads: [{ loadId: '1' }] } }, 'a', 1);
  jobs = addJob(jobs, 'ivan', { type: 'unpost', payload: { postings: [] } }, 'b', 2);
  jobs = addJob(jobs, 'ivan', { type: 'tracking', payload: { loads: [{ loadId: '2' }] } }, 'c', 3);
  assert.deepEqual(jobs.ivan.map(job => job.id), ['b', 'c'], 'only the newest tracking list waits');
  assert.throws(() => addJob({}, 'ivan', { type: 'tracking', payload: {} }, 'd', 4), /No loads/);
  const now = 3 * 24 * 60 * 60 * 1000;
  const fresh = { key: 'X|1', customer: 'R X O 2429200 - SNB', loadId: '1', ok: true, stage: 'Loaded', at: now - 1000 };
  const old = { ...fresh, key: 'X|2', loadId: '2', at: 1 };
  assert.deepEqual(reportTracking([fresh, old, null, { at: now }], now), [fresh]);
  assert.deepEqual(makeReport({ state: 'logged-in', trackingResults: [fresh] }, now).tracking, [fresh]);
});
