// A copy of the shared loads kept in this browser (Daniel 2026-12-15, "you can do one through 4": faster
// opening). Opening the TMS read every shared load (16 MB, ~10,000 rows) before showing anything; opening took
// 20-25 seconds and up to a minute. With this copy only the rows changed since the last read are downloaded,
// plus the list of which rows exist (to see deletions): about an eighth of the rows change in an hour.
// The copy lives in IndexedDB (it does not fit in localStorage). If anything is off (no copy, another user,
// too old, a row the copy does not have) the TMS reads everything as before. The full read every
// 20 minutes while the TMS is open (cloudSync.js) still corrects anything a short read could miss.

const DB_NAME = 'landstar-shared-cache';
const STORE = 'cache';
export const CACHE_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;
// Rows changed a little before the last read are read again (a save still in flight, clock differences).
export const OVERLAP_MS = 30 * 60 * 1000;

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('no IndexedDB')); return; }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function readSharedCache(userId) {
  try {
    const db = await openDb();
    const value = await new Promise((resolve, reject) => {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).get('loads');
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return value && value.userId === userId ? value : null;
  } catch {
    return null;
  }
}

export async function writeSharedCache(userId, rows, syncedAt) {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put({ userId, syncedAt, savedAt: Date.now(), rows }, 'loads');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch { /* the next opening reads everything */ }
}

// The newest updated_at among rows (ISO text), or ''.
export function newestUpdate(rows) {
  let best = '';
  for (const row of rows || []) {
    const at = String(row?.updated_at || '');
    if (at && (!best || Date.parse(at) > Date.parse(best))) best = at;
  }
  return best;
}

// When the short read may be used: a copy of this user's, not too old. -> the time to read changes from, or ''.
export function changesSince(cache, now = Date.now()) {
  if (!cache || !Array.isArray(cache.rows) || !cache.syncedAt) return '';
  const synced = Date.parse(cache.syncedAt);
  if (!Number.isFinite(synced) || now - Number(cache.savedAt || 0) > CACHE_MAX_AGE_MS) return '';
  return new Date(synced - OVERLAP_MS).toISOString();
}

// The whole table from the copy, the list of rows that exist, and the rows changed since. -> the rows
// ({ customer_name, load_id, data, updated_at }) in the list's order, or null when the copy is missing one.
export function mergeSharedRows(cachedRows, idRows, changedRows) {
  const key = (customer, id) => `${customer}\u0000${id}`;
  const changed = new Map((changedRows || []).map(row => [key(row.customer_name, row.load_id), row]));
  const cached = new Map((cachedRows || []).map(([customer, id, data, updatedAt]) => [key(customer, id), { customer_name: customer, load_id: id, data, updated_at: updatedAt }]));
  const out = [];
  for (const { customer_name: customer, load_id: id } of idRows || []) {
    const row = changed.get(key(customer, id)) || cached.get(key(customer, id));
    if (!row) return null;
    out.push(row);
  }
  return out;
}

// Rows -> the copy's compact form.
export const toCacheRows = rows => (rows || []).map(row => [row.customer_name, row.load_id, row.data, row.updated_at || '']);
