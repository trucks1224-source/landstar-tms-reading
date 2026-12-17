import test from 'node:test';
import assert from 'node:assert/strict';
import { tenderReminderDue, buildTenderReminder, dayStart, TENDER_MARK } from './_lib/tenderReminders.js';
import { runTenderReminders } from './_lib/gmailThread.js';

const at = text => new Date(text).getTime();
const TENDER = at('2026-12-17T11:40:00');
const PICKUP = dayStart('12/18/2026');

test('a reminder is due an hour after the tender or the last email, 6 AM - 9 PM, until the pickup day ends', () => {
  assert.equal(tenderReminderDue({ tenderAt: TENDER, pickupDay: PICKUP, now: at('2026-12-17T12:30:00') }), false, 'under an hour');
  assert.equal(tenderReminderDue({ tenderAt: TENDER, pickupDay: PICKUP, now: at('2026-12-17T12:41:00') }), true);
  assert.equal(tenderReminderDue({ tenderAt: TENDER, lastAt: at('2026-12-17T12:41:00'), pickupDay: PICKUP, now: at('2026-12-17T13:30:00') }), false);
  assert.equal(tenderReminderDue({ tenderAt: TENDER, lastAt: at('2026-12-17T12:41:00'), pickupDay: PICKUP, now: at('2026-12-17T13:42:00') }), true);
  assert.equal(tenderReminderDue({ tenderAt: TENDER, pickupDay: PICKUP, now: at('2026-12-17T22:00:00') }), false, 'night');
  assert.equal(tenderReminderDue({ tenderAt: TENDER, pickupDay: PICKUP, now: at('2026-12-18T15:00:00') }), true, 'pickup day');
  assert.equal(tenderReminderDue({ tenderAt: TENDER, pickupDay: PICKUP, now: at('2026-12-19T09:00:00') }), false, 'after the pickup day');
  assert.equal(tenderReminderDue({ tenderAt: at('2026-12-16T11:00:00'), now: at('2026-12-17T12:00:00') }), false, 'tenders from before this went live');
  assert.match(buildTenderReminder('7785171'), new RegExp(`^${TENDER_MARK}: freight bill 7785171`));
});

const ME = 'agent@example.com';
const CARRIER = 'carrier@example.com';
const LANDSTAR = 'agent@landstarmail.com';
const msg = (id, from, date) => ({
  id, threadId: 'th1', internalDate: String(at(date)),
  payload: { headers: [
    { name: 'From', value: from }, { name: 'To', value: `${CARRIER}, ${ME}` },
    { name: 'Subject', value: 'Landstar Revised Load Tender 7785171 (Freight Bill Number)' }, { name: 'Message-ID', value: `<${id}@x>` }
  ] }
});

let runs = 0;
async function run({ messages, carrierEmails = [], now }) {
  const th = `th${++runs}`;
  const calls = [];
  const store = new Set();
  const realFetch = globalThis.fetch;
  process.env.GMAIL_REQUEST_SPACING_MS = '0';
  globalThis.fetch = async (url, options = {}) => {
    const u = String(url);
    calls.push({ url: u, method: options.method || 'GET', body: options.body });
    let json = {};
    if (u.includes('/threads?q=')) json = { threads: [{ id: th }] };
    else if (u.includes(`/threads/${th}`)) json = { id: th, messages };
    else if (u.includes('/messages?q=')) json = { messages: carrierEmails };
    else if (u.includes('format=full')) json = { payload: { parts: [] } };
    return { ok: true, status: 200, json: async () => json, headers: { get: () => null } };
  };
  try {
    const results = await runTenderReminders(
      { store: { has: key => store.has(key), add: key => store.add(key) }, readPdfText: async () => '', now },
      { connectGmail: async () => ({ accessToken: th, myEmail: ME }) }
    );
    return { results, calls, store };
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.GMAIL_REQUEST_SPACING_MS;
  }
}

test('no answer from the carrier: the first reminders wait as drafts in the tender email, Landstar on Cc', async () => {
  const { results, calls } = await run({ messages: [msg('m1', LANDSTAR, '2026-12-17T11:40:00')], now: at('2026-12-17T12:45:00') });
  assert.equal(results.length, 1);
  assert.deepEqual(results[0].to, [CARRIER]);
  assert.equal(results[0].drafted, true);
  const draft = calls.find(call => call.url.endsWith('/drafts'));
  const raw = Buffer.from(JSON.parse(draft.body).message.raw, 'base64url').toString('utf8');
  assert.match(raw, /Cc: agent@landstarmail\.com/);
  assert.equal(JSON.parse(draft.body).message.threadId, 'th1');
});

test('the carrier answered on the tender, or in any other email since: no more reminders', async () => {
  // Each run has its own access token, so Gmail reads kept from another run (30 s) are not reused.
  const elsewhere = await run({ messages: [msg('m1', LANDSTAR, '2026-12-17T11:40:00')], carrierEmails: [{ id: 'x' }], now: at('2026-12-17T12:45:00') });
  assert.equal(elsewhere.results[0].accepted, 'email');
  assert.ok(!elsewhere.calls.some(call => call.method === 'POST'));
  const replied = await run({ messages: [msg('m1', LANDSTAR, '2026-12-17T11:40:00'), msg('m2', `AF <${CARRIER}>`, '2026-12-17T12:10:00')], now: at('2026-12-17T12:45:00') });
  assert.equal(replied.results[0].accepted, 'reply');
  assert.ok(replied.store.has('tenderDone|7785171'));
  assert.ok(!replied.calls.some(call => call.method === 'POST'));
});

test('accepted on Landstar (the helper bot read Booked in MercuryGate): no reminder; still waiting: listed for the helper', async () => {
  const waiting = [];
  const realFetch = globalThis.fetch;
  process.env.GMAIL_REQUEST_SPACING_MS = '0';
  const messages = [msg('m1', LANDSTAR, '2026-12-17T11:40:00')];
  globalThis.fetch = async url => {
    const u = String(url);
    const json = u.includes('/threads?q=') ? { threads: [{ id: 'thL' }] } : u.includes('/threads/thL') ? { id: 'thL', messages } : u.includes('format=full') ? { payload: { parts: [] } } : {};
    return { ok: true, status: 200, json: async () => json, headers: { get: () => null } };
  };
  try {
    const keys = new Set();
    const store = { has: key => keys.has(key), add: key => keys.add(key) };
    const deps = { connectGmail: async () => ({ accessToken: 'tL1', myEmail: ME }) };
    await runTenderReminders({ store, readPdfText: async () => '', now: at('2026-12-17T12:10:00'), waiting }, deps);
    assert.deepEqual(waiting, ['7785171']);
    keys.add('tenderAccepted|7785171');
    const results = await runTenderReminders({ store, readPdfText: async () => '', now: at('2026-12-17T12:45:00') }, { connectGmail: async () => ({ accessToken: 'tL2', myEmail: ME }) });
    assert.equal(results[0].accepted, 'landstar');
    assert.ok(keys.has('tenderDone|7785171'));
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.GMAIL_REQUEST_SPACING_MS;
  }
});
