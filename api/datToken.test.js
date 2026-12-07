import test from 'node:test';
import assert from 'node:assert/strict';
import { getOrgToken, getUserToken, clearDatTokens, parseExpiry } from './dat-rate.js';

// Daniel 2026-12-07: "the DAT authentication call is being triggered multiple times instead of
// just once ... it should be using the same token".
test('lookups at the same moment share one DAT sign-in, and later ones reuse the token', async () => {
  clearDatTokens();
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    calls.push(String(url).split('/').pop());
    await new Promise(resolve => setTimeout(resolve, 20));
    return { ok: true, json: async () => ({ accessToken: `token-${calls.length}`, expiresWhen: new Date(Date.now() + 3600e3).toISOString() }) };
  };
  try {
    const both = async () => getUserToken('https://auth', await getOrgToken('https://auth', 'u', 'p'), 'me');
    const tokens = await Promise.all([both(), both(), both(), both(), both()]);
    assert.deepEqual(calls, ['organization', 'user'], 'one org sign-in and one user sign-in for five lookups');
    assert.equal(new Set(tokens).size, 1);
    await both();
    assert.deepEqual(calls, ['organization', 'user'], 'a later lookup reuses the cached token');
    clearDatTokens();
    await both();
    assert.deepEqual(calls, ['organization', 'user', 'organization', 'user'], 'after a 401 (tokens cleared) it signs in once more');
  } finally {
    globalThis.fetch = realFetch;
    clearDatTokens();
  }
});

test('an expiry that reads as already past does not make every call sign in again', () => {
  const now = Date.parse('2026-12-07T19:00:00Z');
  assert.equal(parseExpiry({ expiresWhen: '2026-12-07T19:59:00Z' }, now), Date.parse('2026-12-07T19:59:00Z'));
  assert.equal(parseExpiry({ expiresWhen: '2026-12-07T18:00:00Z' }, now), now + 50 * 60 * 1000, 'past -> 50 minutes');
  assert.equal(parseExpiry({ expiresIn: 3600 }, now), now + 3600 * 1000);
  assert.equal(parseExpiry({}, now), now + 50 * 60 * 1000);
});
