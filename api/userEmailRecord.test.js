import test from 'node:test';
import assert from 'node:assert/strict';
import { sendOnceForUser, markUserEmailSkipped, SENDING_TIMEOUT_MS } from './_lib/userEmailRecord.js';

// An in-memory user_email_record with the few query shapes the module uses.
function fakeClient() {
  const rows = new Map();
  const id = (userId, key) => `${userId}|${key}`;
  const query = () => {
    const filters = {};
    let op = 'select';
    let payload = null;
    const match = row => Object.entries(filters).every(([field, value]) => row[field] === value);
    const builder = {
      insert(row) { op = 'insert'; payload = row; return builder; },
      upsert(row) { op = 'upsert'; payload = row; return builder; },
      update(values) { op = 'update'; payload = values; return builder; },
      delete() { op = 'delete'; return builder; },
      select() { return builder; },
      eq(field, value) { filters[field] = value; return builder; },
      async maybeSingle() { return { data: [...rows.values()].find(match) || null, error: null }; },
      then(resolve) {
        if (op === 'insert') {
          if (rows.has(id(payload.user_id, payload.key))) return resolve({ error: { code: '23505' } });
          rows.set(id(payload.user_id, payload.key), { ...payload });
        } else if (op === 'upsert') rows.set(id(payload.user_id, payload.key), { ...payload });
        else if (op === 'update') [...rows.values()].filter(match).forEach(row => Object.assign(row, payload));
        else if (op === 'delete') [...rows.entries()].filter(([, row]) => match(row)).forEach(([key]) => rows.delete(key));
        return resolve({ error: null });
      }
    };
    return builder;
  };
  return { rows, from: () => query() };
}

test("a teammate's tracking email goes out once; a failed send can be tried again; Don't send sticks (2026-12-08)", async () => {
  const client = fakeClient();
  let sends = 0;
  const ok = async () => { sends += 1; return { status: 200, body: { ok: true } }; };
  const fail = async () => ({ status: 502, body: { error: 'Gmail down' } });
  const key = 'R X O 2429200 - SNB|24900001|departed';
  assert.equal((await sendOnceForUser(client, 'ivan', key, {}, fail)).status, 502);
  assert.equal(client.rows.size, 0, 'a failed send frees the key');
  assert.equal((await sendOnceForUser(client, 'ivan', key, {}, ok)).status, 200);
  const again = await sendOnceForUser(client, 'ivan', key, {}, ok);
  assert.equal(again.status, 409);
  assert.equal(again.body.emailRecord, 'sent');
  assert.equal(sends, 1, 'never twice');
  assert.equal((await sendOnceForUser(client, 'olga', key, {}, ok)).status, 200, "each teammate has their own record");
  await markUserEmailSkipped(client, 'ivan', 'X|1|loaded');
  assert.equal((await sendOnceForUser(client, 'ivan', 'X|1|loaded', {}, ok)).body.emailRecord, 'skipped');
});

test('a send that never finished is unknown and never retried by itself', async () => {
  const client = fakeClient();
  const now = Date.now();
  client.rows.set('ivan|K|1', { user_id: 'ivan', key: 'K|1', state: 'sending', at: new Date(now - SENDING_TIMEOUT_MS - 1000).toISOString() });
  const result = await sendOnceForUser(client, 'ivan', 'K|1', {}, async () => ({ status: 200, body: {} }), now);
  assert.equal(result.body.emailRecord, 'unknown');
  assert.equal(client.rows.get('ivan|K|1').state, 'unknown');
});
