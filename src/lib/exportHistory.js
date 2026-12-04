// The export history (landstar_exportedLoads: which load ids and lane/pickup days went to Landstar,
// per account) only ever grew: 1.6M characters on 2026-12-04, 1.2M of it for accounts that no
// longer exist (R X O 2429200 - ATZ, ATZ R, ATZ V), when the browser's storage was full (Daniel:
// "do all three steps"). Kept: accounts still in the TMS, ids of loads still in their lists, and
// lane/pickup days from today on. Tested in exportHistory.test.js.

const customerKeyOf = name => String(name || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
const idKey = value => String(value ?? '').trim().toUpperCase();
const baseId = value => String(value ?? '').trim().replace(/-ALT[A-Z]+$/i, '');

const localDay = now => {
  const date = new Date(now);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

// A lane-day key is JSON like ["GREENRIVER","WY","BAYTOWN","TX","2026-12-07"]: its last part is the day.
const dayOfLaneDay = laneDay => {
  try {
    const parts = JSON.parse(laneDay);
    const last = Array.isArray(parts) ? String(parts[parts.length - 1] || '') : '';
    return /^\d{4}-\d{2}-\d{2}$/.test(last) ? last : '';
  } catch {
    return '';
  }
};

// registry: { accountName: { ids: [], laneDays: [] } }; orders: the TMS's accounts and loads.
// -> the trimmed registry, or the same object when nothing changed. With no loads at all (the TMS
// still loading) nothing is trimmed.
export function pruneExportedRegistry(registry, orders, now = Date.now(), normalizeName = name => name) {
  if (!registry || typeof registry !== 'object' || !orders || !Object.keys(orders).length) return registry;
  const accounts = new Map();
  for (const [name, loads] of Object.entries(orders)) {
    const ids = new Set();
    for (const load of Array.isArray(loads) ? loads : []) {
      if (load?.id == null) continue;
      ids.add(idKey(load.id));
      ids.add(idKey(baseId(load.id)));
    }
    const key = customerKeyOf(normalizeName(name));
    accounts.set(key, new Set([...(accounts.get(key) || []), ...ids]));
  }
  const today = localDay(now);
  let changed = false;
  const next = {};
  for (const [name, value] of Object.entries(registry)) {
    const ids = accounts.get(customerKeyOf(normalizeName(name)));
    if (!ids) { changed = true; continue; }
    const oldIds = Array.isArray(value?.ids) ? value.ids : [];
    const oldDays = Array.isArray(value?.laneDays) ? value.laneDays : [];
    const keptIds = oldIds.filter(id => ids.has(idKey(id)) || ids.has(idKey(baseId(id))));
    const keptDays = oldDays.filter(day => { const d = dayOfLaneDay(day); return !d || d >= today; });
    if (keptIds.length !== oldIds.length || keptDays.length !== oldDays.length) changed = true;
    next[name] = { ...value, ids: keptIds, laneDays: keptDays };
  }
  return changed ? next : registry;
}
