// Two TMS sessions on one account each save the whole load list (app_data landstar_customerOrdersMap), and the
// last save used to win. 12/17: Daniel booked RXO 25021572 at 8:01 AM in one session; the other session still
// held its older copy (an OFFER), marked it "off the Landstar board" and saved it over the booking at 8:12.
//
// Now every load saved to the cloud carries two stamps:
//   syncAt    when this version was saved (the save that changed it)
//   syncBase  the syncAt of the version it was made from
// A version made from an older version than the one this session has (syncBase < our syncAt) was made without
// seeing our change: the two are put together field by field instead of one replacing the other. A version
// made from ours (syncBase >= our syncAt) is newer and is taken as it is (a real un-book stays un-booked).
//
// Everything works on the list's pieces (ordersJson.js: per account { name, json, ids, jsons }), so only loads
// whose text differs are ever read.
import { partsOf, partsFromText, partsFromEntries, rememberParts } from './ordersJson.js';

const STAMPS = ['syncAt', 'syncBase'];

function parse(json) {
  if (typeof json !== 'string') return null;
  try {
    const value = JSON.parse(json);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function stripped(load) {
  if (!load) return load;
  const copy = { ...load };
  STAMPS.forEach(key => { delete copy[key]; });
  return copy;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sameLoad = (a, b) => same(stripped(a), stripped(b));

// The pieces of a list text, or null when it is not a list of accounts.
export function entriesOf(text) {
  if (typeof text !== 'string') return null;
  const parts = partsOf(text) || partsFromText(text);
  return parts ? parts.entries : null;
}

// account name -> Map(load id -> load text) for the accounts that are lists.
function byId(entries) {
  const map = new Map();
  (entries || []).forEach(entry => {
    if (!entry.jsons) return;
    const loads = new Map();
    entry.jsons.forEach((json, index) => {
      const id = entry.ids[index];
      if (id !== null && id !== undefined) loads.set(id, json);
    });
    map.set(entry.name, loads);
  });
  return map;
}

function toEntries(accounts) {
  return accounts.map(({ name, json, loads }) => {
    if (!loads) return { name, json, ids: null, jsons: null };
    const jsons = loads.map(load => load.json);
    return { name, json: `[${jsons.join(',')}]`, ids: loads.map(load => load.id), jsons };
  });
}

function textOf(entries) {
  return rememberParts(partsFromEntries(entries)).text;
}

// The text to upload: loads changed since `baseText` (the cloud's copy) get syncAt = now and syncBase = the
// cloud version's syncAt; unchanged loads keep the cloud version's stamps. null when either text is not a list.
export function stampOrders(baseText, localText, now = Date.now()) {
  const local = entriesOf(localText);
  if (!local) return null;
  const base = byId(entriesOf(baseText));
  const accounts = local.map(entry => {
    if (!entry.jsons) return { name: entry.name, json: entry.json, loads: null };
    const before = base.get(entry.name) || new Map();
    const loads = entry.jsons.map((json, index) => {
      const id = entry.ids[index];
      const was = id === null || id === undefined ? undefined : before.get(id);
      if (id === null || id === undefined || json === was) return { id, json };
      const load = parse(json);
      if (!load) return { id, json };
      const old = parse(was);
      const next = stripped(load);
      if (old && sameLoad(load, old)) {
        STAMPS.forEach(key => { if (old[key] !== undefined) next[key] = old[key]; });
      } else {
        next.syncAt = now;
        next.syncBase = Number(old?.syncAt) || 0;
      }
      return { id, json: JSON.stringify(next) };
    });
    return { name: entry.name, json: null, loads };
  });
  return textOf(toEntries(accounts));
}

// Field by field: start from `into`, put back each field where `to` differs from `from`
// (only where `into` still has `from`'s value when onlyUnseen is set).
function applyChanges(into, from, to, onlyUnseen) {
  const keys = new Set([...Object.keys(from || {}), ...Object.keys(to || {})]);
  keys.forEach(key => {
    if (STAMPS.includes(key)) return;
    const before = from ? from[key] : undefined;
    const after = to ? to[key] : undefined;
    if (same(before, after)) return;
    if (onlyUnseen && !same(into[key], before)) return;
    if (after === undefined) delete into[key];
    else into[key] = after;
  });
}

// The version of a load that had this syncAt, from the older cloud copies this session saw (newest first).
function versionAt(history, name, id, syncAt) {
  for (const accounts of history) {
    const json = accounts.get(name)?.get(id);
    const load = parse(json);
    if (load && Number(load.syncAt) === syncAt) return load;
  }
  return null;
}

// Another session's save (`remoteText`) put together with this session's list.
//   baseText     the cloud's copy as this session last knew it (stamped)
//   localText    this session's list (its unsaved edits included), or baseText when nothing waits to upload
//   historyTexts older cloud copies this session saw, newest first (to find the version the other session started from)
// -> { text, kept } : text = the list to show and, when it differs from remoteText, to upload;
//    kept = how many loads kept something of this session's that the other save did not have.
// null when a text is not a list (the caller then takes the remote text as before).
export function mergeOrders({ baseText, localText, remoteText, historyTexts = [] }) {
  const remote = entriesOf(remoteText);
  const local = entriesOf(localText);
  const baseEntries = entriesOf(baseText);
  if (!remote || !local || !baseEntries) return null;
  const base = byId(baseEntries);
  const localById = byId(local);
  const history = historyTexts.map(text => byId(entriesOf(text)));
  const localChanged = localText !== baseText;
  let kept = 0;

  const mergeLoad = (name, id, rJson) => {
    const bJson = base.get(name)?.get(id);
    const lJson = localById.get(name)?.get(id);
    if (rJson === bJson && lJson === bJson) return rJson;
    const r = parse(rJson);
    const b = parse(bJson);
    const l = parse(lJson);
    const mineChanged = localChanged && (lJson !== bJson) && !(l && b && sameLoad(l, b));
    if (!r) return mineChanged && lJson !== undefined ? lJson : rJson;
    if (!b) return mineChanged && l ? JSON.stringify(Object.assign({ ...r }, stripped(l))) : rJson;
    const result = { ...r };
    let changed = false;
    // Made from an older version than ours: our fields the other session never saw come back.
    const concurrent = (Number(r.syncBase) || 0) < (Number(b.syncAt) || 0) && !sameLoad(r, b);
    if (concurrent) {
      const started = versionAt(history, name, id, Number(r.syncBase) || 0);
      const before = JSON.stringify(result);
      if (started) applyChanges(result, started, b, true);
      else Object.keys(b).forEach(key => { if (!STAMPS.includes(key) && result[key] === undefined) result[key] = b[key]; });
      if (JSON.stringify(result) !== before) changed = true;
    }
    // This session's edits not uploaded yet win.
    if (mineChanged) {
      if (!l) return undefined;
      const before = JSON.stringify(result);
      applyChanges(result, b, l, false);
      if (JSON.stringify(result) !== before) changed = true;
    }
    if (!changed) return rJson;
    kept += 1;
    return JSON.stringify(result);
  };

  const accounts = [];
  const seen = new Set();
  remote.forEach(entry => {
    seen.add(entry.name);
    if (!entry.jsons) {
      const mine = local.find(item => item.name === entry.name);
      accounts.push({ name: entry.name, json: localChanged && mine && !mine.jsons ? mine.json : entry.json, loads: null });
      return;
    }
    const loads = [];
    const ids = new Set();
    entry.jsons.forEach((json, index) => {
      const id = entry.ids[index];
      if (id === null || id === undefined) { loads.push({ id, json }); return; }
      ids.add(id);
      const merged = mergeLoad(entry.name, id, json);
      if (merged !== undefined) loads.push({ id, json: merged });
    });
    // Loads only this session has: new here (not in the cloud copy) or edited here after the other session deleted them.
    const mine = local.find(item => item.name === entry.name);
    (mine?.jsons || []).forEach((json, index) => {
      const id = mine.ids[index];
      if (id === null || id === undefined || ids.has(id)) return;
      const bJson = base.get(entry.name)?.get(id);
      if (bJson === undefined || (localChanged && json !== bJson && !sameLoad(parse(json), parse(bJson)))) { loads.push({ id, json }); kept += 1; }
    });
    accounts.push({ name: entry.name, json: null, loads });
  });
  // Accounts only this session has (made here and not uploaded yet).
  local.forEach(entry => {
    if (seen.has(entry.name) || !localChanged) return;
    if (base.has(entry.name) || baseEntries.some(item => item.name === entry.name)) return;
    accounts.push(entry.jsons
      ? { name: entry.name, json: null, loads: entry.jsons.map((json, index) => ({ id: entry.ids[index], json })) }
      : { name: entry.name, json: entry.json, loads: null });
    kept += 1;
  });
  const entries = toEntries(accounts);
  const unchanged = entries.length === remote.length && entries.every((entry, index) => entry.name === remote[index].name && entry.json === remote[index].json);
  return { text: unchanged ? remoteText : textOf(entries), kept };
}
