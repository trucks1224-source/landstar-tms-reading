// DAT rates remembered per lane for 30 days (Daniel 2026-12-16: "remember the rates for 30 days"; imports asked
// DAT again for lanes already looked up the same day, about 15 minutes of an import day). A lane is the same
// pickup and delivery (ZIP, or city and state) and equipment, whatever the customer: the customer's own rules
// (van cut, Coolmore cut) are applied after, as before. Only DAT's answer is kept, never a typed rate.
// Kept in this browser (landstar_datRateMemory), not synced. Tested in datRateMemory.test.js.
export const DAT_MEMORY_KEY = 'landstar_datRateMemory';
export const DAT_MEMORY_DAYS = 30;
const KEEP_MS = DAT_MEMORY_DAYS * 24 * 60 * 60 * 1000;

const part = (zip, city, state) => {
  const z = String(zip || '').replace(/\D/g, '').slice(0, 5);
  return z.length === 5 ? z : `${String(city || '').trim().toUpperCase()},${String(state || '').trim().toUpperCase()}`;
};
export function datLaneKey(order) {
  const origin = part(order?.origZip, order?.origCity, order?.origSt);
  const dest = part(order?.destZip, order?.destCity, order?.destSt);
  const equipment = String(order?.eCode || '').trim().toUpperCase();
  if (origin === ',' || dest === ',' || !equipment) return '';
  return `${origin}|${dest}|${equipment}`;
}

function readStore(storage) {
  try { const data = JSON.parse(storage?.getItem(DAT_MEMORY_KEY) || '{}'); return data && typeof data === 'object' ? data : {}; } catch { return {}; }
}

// { rate, details } when the lane was looked up in the last 30 days, else null.
export function recallDatRate(order, { storage = globalThis.localStorage, now = Date.now() } = {}) {
  const key = datLaneKey(order);
  if (!key) return null;
  const entry = readStore(storage)[key];
  if (!entry || !(Number(entry.rate) > 0) || now - Number(entry.at || 0) >= KEEP_MS) return null;
  return { rate: String(entry.rate), details: entry.details || null };
}

// Saves DAT's answer for the lane; lanes older than 30 days are dropped on the way.
export function rememberDatRate(order, rate, details = null, { storage = globalThis.localStorage, now = Date.now() } = {}) {
  const key = datLaneKey(order);
  if (!key || !(Number(rate) > 0) || !storage) return;
  const store = readStore(storage);
  for (const [lane, entry] of Object.entries(store)) if (now - Number(entry?.at || 0) >= KEEP_MS) delete store[lane];
  store[key] = { rate: Number(rate), at: now, ...(details ? { details } : {}) };
  try { storage.setItem(DAT_MEMORY_KEY, JSON.stringify(store)); } catch {
    // Browser storage full: keep only the newest half and try once more.
    const newest = Object.entries(store).sort((a, b) => b[1].at - a[1].at).slice(0, Math.ceil(Object.keys(store).length / 2));
    try { storage.setItem(DAT_MEMORY_KEY, JSON.stringify(Object.fromEntries(newest))); } catch { /* skip */ }
  }
}
