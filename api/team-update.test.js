import test from 'node:test';
import assert from 'node:assert/strict';
import { processTeamKeyRequest } from './team-key.js';
import { processTeamUpdateRequest, resetManifestCache } from './team-update.js';
import { addKey, findKeyOwner, hashKey } from './_lib/teamBotKeys.js';

const OWNER = '1ad2f272-4490-4fe8-9c7d-bd692e107f8a';

// A fake Supabase: auth.getUser by token, team_data in memory.
function fakeClient(users, store = {}) {
  return {
    store,
    auth: { getUser: async token => (users[token] ? { data: { user: users[token] } } : { data: null, error: new Error('bad') }) },
    from: () => ({
      select: () => ({ eq: (_, key) => ({ maybeSingle: async () => ({ data: store[key] ? { value: store[key] } : null }) }) }),
      upsert: async row => { store[row.key] = row.value; return {}; }
    })
  };
}

test('a teammate gets a bot key; the owner and turned-off teammates do not', async () => {
  const client = fakeClient({ ivan: { id: 'u-ivan', email: 'ivan@x.com' }, dan: { id: OWNER } });
  const ok = await processTeamKeyRequest({ method: 'POST', authorization: 'Bearer ivan' }, { getClient: () => client, newKey: () => 'k'.repeat(43) });
  assert.equal(ok.status, 200);
  const saved = JSON.parse(client.store.teamBotKeys);
  assert.equal(saved['u-ivan'].keys[0].hash, hashKey('k'.repeat(43)), 'only the hash is saved');
  assert.equal(JSON.stringify(saved).includes('k'.repeat(43)), false);
  assert.equal((await processTeamKeyRequest({ method: 'POST', authorization: 'Bearer dan' }, { getClient: () => client })).status, 400);
  assert.equal((await processTeamKeyRequest({ method: 'POST', authorization: 'Bearer nobody' }, { getClient: () => client })).status, 401);
  client.store.teamBotKeys = JSON.stringify({ 'u-ivan': { ...saved['u-ivan'], revoked: true } });
  assert.equal((await processTeamKeyRequest({ method: 'POST', authorization: 'Bearer ivan' }, { getClient: () => client })).status, 403);
});

test('a teammate keeps their newest 3 keys (one per computer)', () => {
  let keys = {};
  for (const k of ['a1', 'a2', 'a3', 'a4']) keys = addKey(keys, 'u1', 'e', k.repeat(20));
  assert.equal(keys.u1.keys.length, 3);
  assert.equal(findKeyOwner(keys, 'a1'.repeat(20)), null, 'the oldest key stops working');
  assert.equal(findKeyOwner(keys, 'a4'.repeat(20)).userId, 'u1');
  assert.equal(findKeyOwner({ u1: { ...keys.u1, revoked: true } }, 'a4'.repeat(20)), null, 'turned off');
});

test('the update link serves only listed bot files, and only with a working key', async () => {
  resetManifestCache();
  const keys = addKey({}, 'u-ivan', 'ivan@x.com', 'good-key-good-key-good');
  const client = fakeClient({}, { teamBotKeys: JSON.stringify(keys) });
  const repo = { 'team-files.json': JSON.stringify({ files: ['upload.js'] }), 'upload.js': 'code', 'secret.js': 'no' };
  const deps = { getClient: () => client, readFile: async name => repo[name] };
  assert.equal((await processTeamUpdateRequest({ method: 'GET', file: 'upload.js', key: 'wrong' }, deps)).status, 401);
  assert.equal((await processTeamUpdateRequest({ method: 'GET', file: 'upload.js' }, deps)).status, 401);
  const good = await processTeamUpdateRequest({ method: 'GET', file: 'upload.js', key: 'good-key-good-key-good' }, deps);
  assert.deepEqual(good, { status: 200, body: 'code' });
  assert.equal((await processTeamUpdateRequest({ method: 'GET', file: 'team-files.json', key: 'good-key-good-key-good' }, deps)).status, 200);
  assert.equal((await processTeamUpdateRequest({ method: 'GET', file: 'secret.js', key: 'good-key-good-key-good' }, deps)).status, 404, 'not in the list');
  assert.equal((await processTeamUpdateRequest({ method: 'GET', file: '../.env', key: 'good-key-good-key-good' }, deps)).status, 400);
});
