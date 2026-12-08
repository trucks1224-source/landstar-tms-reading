// A teammate's email record in the database (supabase/user-email-record.sql; teammate tracking step 3,
// Daniel 2026-12-08): the website's version of bot/email-record.js, per signed-in user. A send claims
// its key first (the primary key makes the claim atomic), so the same tracking email never goes out
// twice, whichever of the teammate's TMS windows sends it. Tested in api/userEmailRecord.test.js.
const TABLE = 'user_email_record';
export const SENDING_TIMEOUT_MS = 10 * 60 * 1000;
const KEY = /^.{3,200}$/s;

const describe = entry => {
  const when = new Date(entry.at).toLocaleString('en-US', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
  if (entry.state === 'sent') return `Already sent ${when} (email record). Not sent again.`;
  if (entry.state === 'skipped') return `You chose "Don't send" for this email ${when} (email record).`;
  if (entry.state === 'sending') return 'This email is being sent right now from another TMS window. Not sent twice.';
  return `A send of this email started ${when} but never finished, so it may or may not have gone out. Check your Gmail Sent folder.`;
};

// { ok: true } or { ok: false, state, message }.
export async function claimUserEmail(client, userId, key, meta = {}, now = Date.now()) {
  if (!userId || !KEY.test(String(key || ''))) throw new Error('An email record key is required.');
  const { error } = await client.from(TABLE).insert({ user_id: userId, key, state: 'sending', at: new Date(now).toISOString(), meta });
  if (!error) return { ok: true };
  if (error.code !== '23505') throw error;
  const { data, error: readError } = await client.from(TABLE).select('state, at').eq('user_id', userId).eq('key', key).maybeSingle();
  if (readError) throw readError;
  const entry = { state: data?.state || 'unknown', at: data?.at || new Date(now).toISOString() };
  // A send that never finished: its result is unknown, and it is never retried by itself.
  if (entry.state === 'sending' && now - Date.parse(entry.at) > SENDING_TIMEOUT_MS) {
    entry.state = 'unknown';
    await client.from(TABLE).update({ state: 'unknown' }).eq('user_id', userId).eq('key', key).eq('state', 'sending');
  }
  return { ok: false, state: entry.state, message: describe(entry) };
}

export async function markUserEmailSent(client, userId, key, now = Date.now()) {
  const { error } = await client.from(TABLE).update({ state: 'sent', at: new Date(now).toISOString() }).eq('user_id', userId).eq('key', key);
  if (error) throw error;
}

// The send failed before Gmail accepted it: free the key so it can be tried again.
export async function releaseUserEmail(client, userId, key) {
  const { error } = await client.from(TABLE).delete().eq('user_id', userId).eq('key', key).eq('state', 'sending');
  if (error) throw error;
}

// "Don't send": never sent automatically later (a sent email stays sent).
export async function markUserEmailSkipped(client, userId, key, meta = {}, now = Date.now()) {
  if (!userId || !KEY.test(String(key || ''))) throw new Error('An email record key is required.');
  const { data, error } = await client.from(TABLE).select('state').eq('user_id', userId).eq('key', key).maybeSingle();
  if (error) throw error;
  if (data?.state === 'sent') return;
  const { error: writeError } = await client.from(TABLE).upsert({ user_id: userId, key, state: 'skipped', at: new Date(now).toISOString(), meta });
  if (writeError) throw writeError;
}

// One send under the record: claim, send, then sent (ok) or released (failed). send() -> { status, body }.
export async function sendOnceForUser(client, userId, key, meta, send, now = Date.now()) {
  const claim = await claimUserEmail(client, userId, key, meta, now);
  if (!claim.ok) return { status: 409, body: { error: claim.message, emailRecord: claim.state } };
  let result;
  try {
    result = await send();
  } catch (error) {
    await releaseUserEmail(client, userId, key).catch(() => {});
    throw error;
  }
  if (result && result.status >= 200 && result.status < 300) await markUserEmailSent(client, userId, key);
  else await releaseUserEmail(client, userId, key);
  return result;
}
