import assert from 'node:assert/strict';
import test from 'node:test';
import { createProspectEmailHandler } from './prospect-email.js';
import { createUserState, readUserState } from './_lib/userGmail.js';

const SECRET = 'test-secret';
const USER = { id: '11111111-2222-3333-4444-555555555555', email: 'zaden@example.com' };
const env = { GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret', GOOGLE_REDIRECT_URI: 'https://site/api/gmail-connect', CRON_SECRET: SECRET };

async function call(handler, req) {
  const res = {
    statusCode: 0, body: null, headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
  await handler({ method: 'POST', headers: {}, ...req }, res);
  return res;
}

function handlerWith(overrides = {}) {
  const calls = { connected: [], sent: [] };
  const handler = createProspectEmailHandler({
    env,
    getClient: () => ({}),
    getUser: async req => (req.headers.authorization === 'Bearer good' ? USER : null),
    readGmail: async userId => (userId === USER.id ? { email: 'zaden@gmail.com', refresh_token: 'r' } : null),
    removeGmail: async () => {},
    connectGmail: async userId => { calls.connected.push(userId); return { accessToken: 'a', myEmail: 'zaden@gmail.com' }; },
    sendProspect: async (body, { connectGmail }) => { await connectGmail(); calls.sent.push(body); return { status: 200, body: { ok: true } }; },
    ...overrides
  });
  return { handler, calls };
}

test('only a signed-in TMS user can use prospect email', async () => {
  const { handler, calls } = handlerWith();
  const res = await call(handler, { body: { action: 'prospectSend', to: 'broker@example.com' } });
  assert.equal(res.statusCode, 401);
  assert.equal(calls.sent.length, 0);
});

test('a teammate sends from their own Gmail, never anyone else\'s', async () => {
  const { handler, calls } = handlerWith();
  const res = await call(handler, { headers: { authorization: 'Bearer good' }, body: { action: 'prospectSend', to: 'broker@example.com', subject: 's', text: 't' } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls.connected, [USER.id], 'the Gmail of the signed-in user');
  assert.equal(calls.sent[0].to, 'broker@example.com');
});

test("a teammate's settlements are read from their own Gmail", async () => {
  const read = [];
  const { handler, calls } = handlerWith({
    readSettlements: async (body, { connectGmail }) => { await connectGmail(); read.push(body); return { status: 200, body: { settlements: [{ date: '2026-11-28' }] } }; }
  });
  const res = await call(handler, { headers: { authorization: 'Bearer good' }, body: { action: 'settlements', max: 6 } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.settlements, [{ date: '2026-11-28' }]);
  assert.deepEqual(calls.connected, [USER.id], 'their own Gmail');
  assert.equal(read[0].max, 6);
  assert.equal((await call(handler, { body: { action: 'settlements' } })).statusCode, 401);
});

test('status and connect link for the signed-in user', async () => {
  const { handler } = handlerWith();
  const status = await call(handler, { headers: { authorization: 'Bearer good' }, body: { action: 'status' } });
  assert.deepEqual(status.body, { connected: true, email: 'zaden@gmail.com' });
  const link = await call(handler, { headers: { authorization: 'Bearer good' }, body: { action: 'connectUrl' } });
  const state = new URL(link.body.url).searchParams.get('state');
  assert.equal(readUserState(state, SECRET), USER.id, 'Google sends the signed state back to /api/gmail-connect');
  const bad = await call(handler, { headers: { authorization: 'Bearer good' }, body: { action: 'deleteEverything' } });
  assert.equal(bad.statusCode, 400);
});

test('connect links are signed, tied to one user, and expire', () => {
  const now = Date.parse('2026-11-20T18:00:00Z');
  const state = createUserState(USER.id, SECRET, now);
  assert.equal(readUserState(state, SECRET, now), USER.id);
  assert.equal(readUserState(state, 'other-secret', now), null, 'not signed by this server');
  assert.equal(readUserState(state.replace(USER.id, '99999999-2222-3333-4444-555555555555'), SECRET, now), null, 'user swapped');
  assert.equal(readUserState(state, SECRET, now + 16 * 60 * 1000), null, 'expired after 15 minutes');
  assert.equal(readUserState('anything', SECRET, now), null);
});

test("tracking emails go through the signed-in teammate's own Gmail, with only the tracking fields (2026-12-08)", async () => {
  const tracked = [];
  const claims = [];
  const { handler, calls } = handlerWith({
    trackingEmail: async (request, { connectGmail }) => { tracked.push({ request, gmail: await connectGmail() }); return { status: 200, body: { ok: true } }; },
    sendOnce: async (client, userId, key, meta, send) => { claims.push([userId, key]); return send(); }
  });
  const unsigned = await call(handler, { body: { action: 'trackingSend', orderNumber: '24900001', text: 'Loaded' } });
  assert.equal(unsigned.statusCode, 401);
  assert.equal(tracked.length, 0);
  const res = await call(handler, { headers: { authorization: 'Bearer good' },
    body: { action: 'trackingSend', emailKey: 'R X O 2429200 - SNB|24900001|departed', orderNumber: '24900001', broker: 'rxo', text: 'Loaded', postingCode: 'SNB', to: 'someone@else.com' } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls.connected, [USER.id], 'the Gmail of the signed-in user');
  assert.deepEqual(tracked[0].request, { action: 'send', orderNumber: '24900001', broker: 'rxo', text: 'Loaded' }, 'no posting-code copies, no recipients from the page');
  assert.deepEqual(claims, [[USER.id, 'R X O 2429200 - SNB|24900001|departed']], 'sent under the email record of the signed-in user');
  await call(handler, { headers: { authorization: 'Bearer good' }, body: { action: 'trackingThread', orderNumber: '2293384' } });
  assert.deepEqual(tracked[1].request, { action: 'thread', orderNumber: '2293384' });
});

  
test('a teammate tracking send without its email record key is refused (2026-12-08)', async () => {
  let sent = 0;
  const { handler } = handlerWith({ trackingEmail: async () => { sent += 1; return { status: 200, body: { ok: true } }; } });
  const res = await call(handler, { headers: { authorization: 'Bearer good' }, body: { action: 'trackingSend', orderNumber: '24900001', text: 'Loaded' } });
  assert.equal(res.statusCode, 400);
  assert.equal(sent, 0);
});

test('AMERI carrier emails from the website: own Gmail, own Landstar Cc, sends need a record key', async () => {
  const olga = { id: 'olga-id', email: 'Olga.Castro@landstarmail.com' };
  const seen = [];
  const records = [];
  const { handler, calls } = handlerWith({
    getUser: async () => olga,
    carrierOffers: async (request, { connectGmail, landstarCc }) => { await connectGmail(); seen.push({ request, landstarCc }); return { status: 200, body: { ok: true, threads: [] } }; },
    ameriAvailability: async (request, { connectGmail }) => { await connectGmail(); seen.push({ request }); return { status: 200, body: { ok: true } }; },
    carrierCheck: async mc => ({ status: 200, body: { level: 'ok', mc } }),
    sendOnce: async (supabase, userId, key, meta, run) => { records.push({ userId, key, meta }); return run(); }
  });
  const headers = { authorization: 'Bearer x' };
  assert.equal((await call(handler, { headers, body: { action: 'carrierInquiries' } })).statusCode, 200);
  assert.deepEqual(seen[0], { request: { action: 'carrierInquiries', threadId: '', text: '', loadIds: [] }, landstarCc: 'olga.castro@landstarmail.com' });
  assert.deepEqual(calls.connected, ['olga-id'], 'her own Gmail');
  assert.equal((await call(handler, { headers, body: { action: 'carrierOfferSend', threadId: 'abc123def', text: 'hi' } })).statusCode, 400, 'no record key');
  assert.equal((await call(handler, { headers, body: { action: 'carrierOfferSend', threadId: 'abc123def', text: 'hi', emailKey: 'carrierOffer|m1' } })).statusCode, 200);
  assert.deepEqual(records[0], { userId: 'olga-id', key: 'carrierOffer|m1', meta: { kind: 'carrierOfferSend' } });
  assert.equal((await call(handler, { headers, body: { action: 'ameriAvailabilitySend', contact: 'tego', subject: 's', text: 'Is it available?', emailKey: 'ameriAvail|x|1' } })).statusCode, 200);
  assert.deepEqual(seen[2].request, { contact: 'tego', subject: 's', text: 'Is it available?' });
  const check = await call(handler, { headers, body: { action: 'carrierCheck', mc: '441786' } });
  assert.deepEqual(check.body, { level: 'ok', mc: '441786' });
});
