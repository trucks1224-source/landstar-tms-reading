import test from 'node:test';
import assert from 'node:assert/strict';
import { createSharedDatToken } from './_lib/datSharedToken.js';

// A tiny stand-in for the dat_tokens table and claim_dat_signin (supabase/dat-tokens.sql).
function fakeDb(clock) {
  const row = { user_token: null, expires_at: null, lease_owner: null, lease_until: 0 };
  const matches = filters => filters.every(([key, value]) => key === 'id' ? value === 'dat' : row[key] === value);
  const db = {
    row,
    from() {
      const filters = [];
      let patch = null;
      const query = {
        select() { return query; },
        update(values) { patch = values; return query; },
        eq(key, value) { filters.push([key, value]); return query; },
        maybeSingle: async () => ({ data: { ...row }, error: null }),
        then(resolve, reject) {
          if (patch && matches(filters)) Object.assign(row, patch, patch.lease_until === null ? { lease_until: 0 } : {});
          return Promise.resolve({ error: null }).then(resolve, reject);
        }
      };
      return query;
    },
    async rpc(name, { p_owner, p_lease_seconds }) {
      assert.equal(name, 'claim_dat_signin');
      const tokenGood = row.user_token && Date.parse(row.expires_at) > clock.now + 60000;
      if (row.lease_until > clock.now || tokenGood) return { data: false, error: null };
      row.lease_owner = p_owner;
      row.lease_until = clock.now + p_lease_seconds * 1000;
      return { data: true, error: null };
    }
  };
  return db;
}

function copyOfTms(db, clock, signIns, name) {
  return createSharedDatToken({
    getDb: () => db,
    now: () => clock.now,
    sleep: async ms => { clock.now += ms; await new Promise(resolve => setTimeout(resolve, 5)); },
    owner: name,
    log: () => {},
    signIn: async () => {
      signIns.push(name);
      await new Promise(resolve => setTimeout(resolve, 30));
      return { token: `token-${signIns.length}`, expiresAt: clock.now + 3600e3 };
    }
  });
}

// Daniel 2026-12-07 (DAT production): never several authentication calls at once.
test('the website copies and the bot PC server share one DAT sign-in', async () => {
  const clock = { now: Date.parse('2026-12-07T15:00:00Z') };
  const db = fakeDb(clock);
  const signIns = [];
  const copies = ['bot-pc', 'website-1', 'website-2', 'website-3'].map(name => copyOfTms(db, clock, signIns, name));
  const tokens = await Promise.all(copies.flatMap(copy => [copy.get(), copy.get()]));
  assert.equal(signIns.length, 1, 'one sign-in for every copy');
  assert.equal(new Set(tokens).size, 1, 'every copy uses the same token');
  assert.equal(db.row.user_token, tokens[0]);
  assert.equal(db.row.lease_owner, null, 'the sign-in lock is let go');

  const later = copyOfTms(db, clock, signIns, 'website-4');
  assert.equal(await later.get(), tokens[0], 'a new website copy reuses the saved token');
  assert.equal(signIns.length, 1);
});

test('a refused token is cleared everywhere and the next call signs in once', async () => {
  const clock = { now: Date.parse('2026-12-07T15:00:00Z') };
  const db = fakeDb(clock);
  const signIns = [];
  const a = copyOfTms(db, clock, signIns, 'bot-pc');
  const b = copyOfTms(db, clock, signIns, 'website');
  const first = await a.get();
  assert.equal(await b.get(), first);
  await b.forget(first);
  assert.equal(db.row.user_token, null);
  a.reset();
  const [x, y] = await Promise.all([a.get(), b.get()]);
  assert.equal(x, y);
  assert.equal(signIns.length, 2, 'one more sign-in, not one per copy');
});

test('an old token being cleared does not wipe a newer one another copy saved', async () => {
  const clock = { now: Date.parse('2026-12-07T15:00:00Z') };
  const db = fakeDb(clock);
  const a = copyOfTms(db, clock, [], 'bot-pc');
  await a.get();
  db.row.user_token = 'newer';
  await a.forget('token-1');
  assert.equal(db.row.user_token, 'newer');
});

test('a DAT refusal is not followed by a second sign-in', async () => {
  const clock = { now: Date.parse('2026-12-07T15:00:00Z') };
  const db = fakeDb(clock);
  let calls = 0;
  const copy = createSharedDatToken({
    getDb: () => db, now: () => clock.now, owner: 'bot-pc', log: () => {},
    signIn: async () => { calls += 1; throw new Error('DAT organization authentication failed (401).'); }
  });
  await assert.rejects(copy.get(), /401/);
  assert.equal(calls, 1);
  assert.equal(db.row.lease_owner, null, 'the lock is let go so the next try is not held up');
});

test('without the database each server signs in by itself, as before', async () => {
  let calls = 0;
  const copy = createSharedDatToken({
    getDb: () => null, log: () => {},
    signIn: async () => { calls += 1; return { token: 't', expiresAt: Date.now() + 3600e3 }; }
  });
  await Promise.all([copy.get(), copy.get(), copy.get()]);
  assert.equal(calls, 1);
});

test("the posting user's token has its own row and claim (2026-12-08)", async () => {
  const { createSharedDatToken } = await import('./_lib/datSharedToken.js');
  const calls = [];
  const db = {
    from: () => {
      const q = { select: () => q, update: () => q, eq: (field, value) => { calls.push(['eq', field, value]); return q; }, maybeSingle: async () => ({ data: null, error: null }), then: resolve => resolve({ error: null }) };
      return q;
    },
    rpc: async (name, args) => { calls.push(['rpc', name, args.p_id]); return { data: true, error: null }; }
  };
  const shared = createSharedDatToken({ rowId: 'dat-post', getDb: () => db, signIn: async () => ({ token: 't', expiresAt: Date.now() + 3600000 }), log: () => {} });
  assert.equal(await shared.get(), 't');
  assert.ok(calls.some(call => call[0] === 'rpc' && call[1] === 'claim_dat_signin_row' && call[2] === 'dat-post'));
  assert.ok(calls.some(call => call[0] === 'eq' && call[1] === 'id' && call[2] === 'dat-post'));
});
