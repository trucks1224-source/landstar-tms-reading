// One DAT sign-in shared by every copy of the TMS (Daniel 2026-12-07: "make them share").
//
// DAT production asked that we never make several authentication calls at once. Inside one
// server the sign-in was already shared (api/dat-rate.js), but the website runs on Vercel,
// where every instance kept its own token, and the bot PC's TMS server kept another. Now the
// user token lives in the dat_tokens table (supabase/dat-tokens.sql):
//   - a good token in the table is used as is;
//   - otherwise one copy claims the sign-in (claim_dat_signin, a 30-second lease), signs in
//     and saves the token; every other copy waits and picks that token up;
//   - a token DAT refuses (401) is removed from the table, so the next call signs in once.
// Without a database (no SUPABASE_SERVICE_ROLE_KEY) it signs in by itself, as before.
import crypto from 'node:crypto';

// Rate lookups use row 'dat'; postings, made as the posting user (Daniel 2026-12-08: postings show
// daniel.gomez@landstarmail.com), use row 'dat-post', so each user has its own single sign-in.
export function createSharedDatToken({
  rowId: ROW_ID = 'dat',
  getDb,
  signIn,
  now = () => Date.now(),
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  waitMs = 25000,
  pollMs = 1000,
  leaseSeconds = 30,
  skewMs = 60 * 1000,
  owner = `${process.env.VERCEL ? 'website' : 'tms-server'}-${crypto.randomUUID()}`,
  log = console.warn
}) {
  let cached = null;
  let pending = null;
  const good = entry => entry?.token && Number.isFinite(entry.expiresAt) && now() < entry.expiresAt - skewMs;

  async function readRow(db) {
    const { data, error } = await db.from('dat_tokens').select('user_token, expires_at').eq('id', ROW_ID).maybeSingle();
    if (error) throw error;
    return data ? { token: data.user_token, expiresAt: Date.parse(data.expires_at || '') } : null;
  }

  async function fromDatabase(db) {
    const deadline = now() + waitMs;
    for (;;) {
      const row = await readRow(db);
      if (good(row)) return row;
      const { data: claimed, error } = ROW_ID === 'dat'
        ? await db.rpc('claim_dat_signin', { p_owner: owner, p_lease_seconds: leaseSeconds })
        : await db.rpc('claim_dat_signin_row', { p_id: ROW_ID, p_owner: owner, p_lease_seconds: leaseSeconds });
      if (error) throw error;
      if (claimed === true) {
        try {
          const fresh = await signIn();
          const { error: saveError } = await db.from('dat_tokens').update({
            user_token: fresh.token,
            expires_at: new Date(fresh.expiresAt).toISOString(),
            lease_owner: null,
            lease_until: null,
            updated_at: new Date(now()).toISOString()
          }).eq('id', ROW_ID).eq('lease_owner', owner);
          if (saveError) log('DAT token could not be saved for the other TMS copies:', saveError.message);
          return fresh;
        } catch (signInError) {
          // Let the next caller try right away instead of waiting out the lease.
          await db.from('dat_tokens').update({ lease_owner: null, lease_until: null }).eq('id', ROW_ID).eq('lease_owner', owner)
            .then(() => {}, () => {});
          // DAT refused or could not be reached: never followed by a second sign-in here.
          if (signInError && typeof signInError === 'object') signInError.datSignIn = true;
          throw signInError;
        }
      }
      if (now() >= deadline) throw new Error('Another TMS copy is still signing in to DAT. Try the DAT rate again in a minute.');
      await sleep(pollMs);
    }
  }

  async function get() {
    if (good(cached)) return cached.token;
    if (pending) return pending;
    pending = (async () => {
      const db = getDb();
      let entry;
      if (!db) {
        entry = await signIn();
      } else {
        try {
          entry = await fromDatabase(db);
        } catch (error) {
          // A DAT refusal or a wait that ran out is passed on; only a database problem
          // (table missing, network) falls back to this copy's own sign-in.
          if (error?.datSignIn || /signing in to DAT/.test(error?.message || '')) throw error;
          log('Shared DAT token unavailable, signing in on this server only:', error?.message || error);
          entry = await signIn();
        }
      }
      cached = entry;
      return entry.token;
    })();
    try {
      return await pending;
    } finally {
      pending = null;
    }
  }

  // DAT answered 401 with this token: forget it here and in the table (only if the table still
  // holds this same token; another copy may already have saved a newer one).
  async function forget(token) {
    if (!token || cached?.token === token) cached = null;
    const db = getDb();
    if (!db || !token) return;
    try {
      await db.from('dat_tokens').update({ user_token: null, expires_at: null }).eq('id', ROW_ID).eq('user_token', token);
    } catch (error) {
      log('Could not clear the shared DAT token:', error?.message || error);
    }
  }

  return { get, forget, reset: () => { cached = null; pending = null; } };
}
