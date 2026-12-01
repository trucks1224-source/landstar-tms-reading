// One key per teammate for their bot's updates (Daniel 2026-11-30: the GitHub repo goes private;
// teammates' bots then get new code through the TMS website instead of public GitHub, and Daniel
// can turn one teammate off without touching the others).
// Stored in team_data 'teamBotKeys' (only the owner and the server write it):
//   { [userId]: { email, revoked, keys: [{ hash, at }] } }
// Only a SHA-256 of each key is saved; the key itself lives only in that teammate's bot
// (bot/team-key.json). A teammate's newest 3 keys work (one per computer they run a bot on).
import crypto from 'node:crypto';

export const TEAM_BOT_KEYS = 'teamBotKeys';
export const KEYS_PER_TEAMMATE = 3;

export const hashKey = key => crypto.createHash('sha256').update(String(key || '')).digest('hex');
export const makeKey = (randomBytes = crypto.randomBytes) => randomBytes(32).toString('base64url');

export async function readTeamBotKeys(client) {
  const { data, error } = await client.from('team_data').select('value').eq('key', TEAM_BOT_KEYS).maybeSingle();
  if (error) throw error;
  try { return data?.value ? JSON.parse(data.value) || {} : {}; } catch { return {}; }
}

export async function saveTeamBotKeys(client, keys) {
  const { error } = await client.from('team_data')
    .upsert({ key: TEAM_BOT_KEYS, value: JSON.stringify(keys), updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (error) throw error;
}

// The teammate this key belongs to (and not turned off), or null.
export function findKeyOwner(keys, key) {
  if (!key) return null;
  const hash = hashKey(key);
  for (const [userId, entry] of Object.entries(keys || {})) {
    const match = (entry?.keys || []).some(item => typeof item?.hash === 'string' && item.hash.length === hash.length
      && crypto.timingSafeEqual(Buffer.from(item.hash), Buffer.from(hash)));
    if (match) return entry.revoked ? null : { userId, email: entry.email || '' };
  }
  return null;
}

// Adds a new key for this teammate (keeps their newest KEYS_PER_TEAMMATE).
export function addKey(keys, userId, email, key, now = new Date().toISOString()) {
  const entry = keys[userId] || { email, revoked: false, keys: [] };
  return {
    ...keys,
    [userId]: { ...entry, email: email || entry.email, keys: [...(entry.keys || []), { hash: hashKey(key), at: now }].slice(-KEYS_PER_TEAMMATE) }
  };
}
