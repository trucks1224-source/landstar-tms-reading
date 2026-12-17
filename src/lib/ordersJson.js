// ⚡ The load list as JSON text without writing every load again (Daniel 2026-12-14: "Speed first"; his speed
// log showed 6,431 saves that day, each one turning all ~15,000 loads into 21 MB of text, reading that text
// back to split it for the cloud and turning the shared loads into text a second time: about 190 ms of frozen
// screen per save, and about 470 ms each time a teammate changed a shared load).
//
// encodeOrders(map, skipSlim, slimLoad) gives EXACTLY the text of JSON.stringify(slimOrders(map, skipSlim)),
// plus its pieces (each account's text, each load's text and id), so the cloud sync (cloudSync.js) and the
// reload (App.jsx) work from the pieces instead of reading the whole text again.
//
// A load's text is kept from the last time and used again only after the load is checked, value by value, to
// be what it was then. So a load changed in place (the import steps fill miles and rates that way) is always
// written again: nothing here trusts that an object "was not touched". Tested in ordersJson.test.js against
// JSON.stringify itself, on random lists.

// --- What a value looked like when its text was made -----------------------------------------------------
// A snapshot is the value itself for text, numbers, true/false, null and undefined; { a: [snapshots] } for a
// list; { k: [keys], v: [snapshots] } for an object. Lists of keys are shared between loads (they mostly have
// the same fields), so a snapshot costs little memory.
const keyLists = new Map();
function sharedKeys(keys) {
  const id = keys.join('\u0001');
  const known = keyLists.get(id);
  if (known) return known;
  // Thousands of different shapes would mean something unusual: start over rather than grow for ever.
  if (keyLists.size > 5000) keyLists.clear();
  keyLists.set(id, keys);
  return keys;
}

// A plain { } object of this page or any other (its prototype is an Object.prototype, or none).
function isPlainObject(value) {
  const proto = Object.getPrototypeOf(value);
  return proto === null || Object.getPrototypeOf(proto) === null;
}

// -> the snapshot, or EXOTIC when the value holds something whose text is not just its own fields (a Date, a
// class instance, anything with toJSON, a function): such a load is simply written again every time.
// snapshotLossy is set when the value holds something JSON does not write back as it is (a field that is
// undefined, NaN, an infinity, minus zero): read back from its text, such a load would not be quite the same.
const EXOTIC = Symbol('exotic');
let snapshotLossy = false;
function snapshotOf(value) {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') return EXOTIC;
    if (value === undefined || (typeof value === 'number' && (!Number.isFinite(value) || Object.is(value, -0)))) snapshotLossy = true;
    return value;
  }
  if (Array.isArray(value)) {
    const items = new Array(value.length);
    for (let index = 0; index < value.length; index += 1) {
      const item = snapshotOf(value[index]);
      if (item === EXOTIC) return EXOTIC;
      items[index] = item;
    }
    return { a: items };
  }
  if (!isPlainObject(value) || typeof value.toJSON === 'function') return EXOTIC;
  const keys = Object.keys(value);
  const values = new Array(keys.length);
  for (let index = 0; index < keys.length; index += 1) {
    const item = snapshotOf(value[keys[index]]);
    if (item === EXOTIC) return EXOTIC;
    values[index] = item;
  }
  return { k: sharedKeys(keys), v: values };
}

// Is the value, field by field, what the snapshot says?
function matchesSnapshot(value, snapshot) {
  if (value === null || typeof value !== 'object') return value === snapshot || (value !== value && snapshot !== snapshot);
  if (snapshot === null || typeof snapshot !== 'object') return false;
  if (Array.isArray(value)) {
    const items = snapshot.a;
    if (!items || items.length !== value.length) return false;
    for (let index = 0; index < value.length; index += 1) {
      if (!matchesSnapshot(value[index], items[index])) return false;
    }
    return true;
  }
  const keys = snapshot.k;
  if (!keys) return false;
  const values = snapshot.v;
  let count = 0;
  // The fields in JSON's own order. (A plain object has no inherited fields; were there one, the count or a
  // name would not match and the load is written again, which is always right.)
  for (const key in value) {
    if (count >= keys.length || key !== keys[count] || !matchesSnapshot(value[key], values[count])) return false;
    count += 1;
  }
  return count === keys.length;
}

// --- One load's text ------------------------------------------------------------------------------------
// What JSON.stringify puts for a list item: undefined, a function or a symbol becomes null.
const itemJson = value => {
  const json = JSON.stringify(value);
  return json === undefined ? 'null' : json;
};

// The id a load has once it is JSON, as text (what cloudSync keys shared loads by); null when it has none.
// A number JSON cannot write (NaN, Infinity) is saved as null: no id.
function savedId(load) {
  const id = load.id;
  if (typeof id === 'string') return id;
  if (id === null || id === undefined) return null;
  if (typeof id === 'number') return Number.isFinite(id) ? String(id) : null;
  if (typeof id === 'boolean') return String(id);
  const json = JSON.stringify(id);
  if (json === undefined) return null;
  const back = JSON.parse(json);
  return back === null || back === undefined ? null : String(back);
}
// The same for a load that was read from JSON text.
const parsedId = load => (load && typeof load === 'object' && !Array.isArray(load) && load.id != null ? String(load.id) : null);

// load -> { mode, asIs, json, id, snapshot }
//   mode  which way of saving the text is for: 'raw' (the load as it is: shared accounts), 'slim' (slimmed:
//         personal accounts) or 'both' (slimming changes nothing in this load, so it is the same text)
//   asIs  the text is the whole load: nothing was slimmed off and reading the text gives the load back exactly
const loadTexts = new WeakMap();
let reused = 0;
let written = 0;

function loadText(load, slim, slimLoad) {
  const known = loadTexts.get(load);
  if (known && matchesSnapshot(load, known.snapshot)) {
    if (known.mode === 'both' || known.mode === (slim ? 'slim' : 'raw')) {
      reused += 1;
      return known;
    }
    // Made for the other way of saving: the same text serves when slimming changes nothing in the load.
    if (slimLoad(load) === load) {
      known.mode = 'both';
      reused += 1;
      return known;
    }
  }
  written += 1;
  const slimmed = slimLoad(load);
  const saved = slim ? slimmed : load;
  const entry = {
    mode: slimmed === load ? 'both' : slim ? 'slim' : 'raw',
    asIs: saved === load,
    json: itemJson(saved),
    id: saved && typeof saved === 'object' && !Array.isArray(saved) ? savedId(saved) : null,
    snapshot: null
  };
  // The snapshot is of the load itself (before slimming): any change to it writes it again.
  snapshotLossy = false;
  const snapshot = snapshotOf(load);
  if (snapshot === EXOTIC) loadTexts.delete(load);
  else {
    if (snapshotLossy) entry.asIs = false;
    entry.snapshot = snapshot;
    loadTexts.set(load, entry);
  }
  return entry;
}

// A load just read from `json` and kept exactly as read: its text is known without writing it.
function primeLoadText(load, json, id) {
  const snapshot = snapshotOf(load);
  if (snapshot !== EXOTIC) loadTexts.set(load, { mode: 'raw', asIs: true, json, id, snapshot });
}

// --- The whole list ---------------------------------------------------------------------------------------
// One text made of the accounts' texts. Built by adding the pieces on (the browser keeps such a text as its
// pieces until somebody really reads all of it), so 21 MB is not copied on every save.
function joinEntries(entries) {
  let text = '{';
  for (let index = 0; index < entries.length; index += 1) {
    text += `${index ? ',' : ''}${JSON.stringify(entries[index].name)}:`;
    text += entries[index].json;
  }
  return `${text}}`;
}

// The pieces of the last text made or read, by account name: { loads (the list they belong to), jsons, ids,
// json, index (text -> load, made when asked for) }, and the last result as a whole. A kept list is only ever a
// start: its texts are compared one by one with the loads' own before any of it is used again.
let lastLists = new Map();
let lastParts = null;

// -> { text, entries: [{ name, json, ids, jsons }], exact: true }. ids and jsons are null for an account whose
// value is not a list. skipSlim(name): accounts saved exactly as they are (shared ones); the others go through
// slimLoad. null when the map is not a plain object of accounts (the caller writes it the long way).
// The very same result object comes back when nothing changed since the last call.
export function encodeOrders(map, skipSlim = () => false, slimLoad = load => load) {
  if (!map || typeof map !== 'object' || Array.isArray(map)) return null;
  const entries = [];
  const lists = new Map();
  const before = lastParts ? lastParts.entries : null;
  let unchanged = Boolean(before);
  for (const name of Object.keys(map)) {
    const value = map[name];
    // JSON leaves such a field out altogether.
    if (value === undefined || typeof value === 'function' || typeof value === 'symbol') continue;
    const at = entries.length;
    if (!Array.isArray(value)) {
      const json = JSON.stringify(value);
      entries.push({ name, json, ids: null, jsons: null });
      if (unchanged && !(before[at] && before[at].name === name && before[at].jsons === null && before[at].json === json)) unchanged = false;
      continue;
    }
    const slim = !skipSlim(name);
    const prior = lastLists.get(name);
    const jsons = new Array(value.length);
    const ids = new Array(value.length);
    let same = Boolean(prior) && prior.jsons.length === value.length;
    for (let index = 0; index < value.length; index += 1) {
      const load = value[index];
      if (load === null || typeof load !== 'object') {
        jsons[index] = itemJson(load);
        ids[index] = null;
      } else {
        const entry = loadText(load, slim, slimLoad);
        jsons[index] = entry.json;
        ids[index] = entry.id;
      }
      if (same && jsons[index] !== prior.jsons[index]) same = false;
    }
    let list;
    if (same) {
      // Nothing in this account changed: its text and pieces from last time are used as they are.
      list = prior;
      if (list.loads !== value) { list.loads = value; list.index = null; }
    } else {
      list = { loads: value, jsons, ids, json: `[${jsons.join(',')}]`, index: null };
    }
    lists.set(name, list);
    entries.push({ name, json: list.json, ids: list.ids, jsons: list.jsons });
    if (unchanged && !(same && before[at] && before[at].name === name && before[at].jsons === list.jsons)) unchanged = false;
  }
  lastLists = lists;
  if (unchanged && before.length === entries.length) return lastParts;
  lastParts = { text: joinEntries(entries), entries, exact: true };
  return lastParts;
}

// How many loads the calls since the last count took from memory and how many they wrote again.
export function encodeCounts() {
  const counts = { reused, written };
  reused = 0;
  written = 0;
  return counts;
}

// Forget every kept text (tests; and the TMS, should a kept text ever be found wrong).
export function forgetOrderTexts() {
  lastLists = new Map();
  lastParts = null;
  keyLists.clear();
  kept.length = 0;
  reused = 0;
  written = 0;
}

// --- The pieces of a text, for whoever gets the text later ------------------------------------------------
// The save hands its text to the browser's storage, where cloudSync picks it up; a list rebuilt from the
// cloud goes the other way to the TMS. The pieces travel beside the text: kept for the last few texts and
// found again by the text itself.
const KEPT = 3;
const kept = [];
export function rememberParts(parts) {
  if (!parts || typeof parts.text !== 'string') return parts;
  const at = kept.indexOf(parts);
  if (at >= 0) kept.splice(at, 1);
  kept.push(parts);
  while (kept.length > KEPT) kept.shift();
  return parts;
}
// The pieces of exactly this text, or null (then the text is read the long way).
export function partsOf(text) {
  if (typeof text !== 'string') return null;
  for (let index = kept.length - 1; index >= 0; index -= 1) {
    if (kept[index].text.length === text.length && kept[index].text === text) return kept[index];
  }
  return null;
}

// A text made from pieces: { text, entries, exact: true }.
export function partsFromEntries(entries) {
  return { text: joinEntries(entries), entries, exact: true };
}

// The pieces of a text read the long way (a list that came from the cloud or another tab). The pieces are
// written the way JSON.stringify writes them, so `exact` says whether they add up to the text letter for
// letter. null when the text is not a list of accounts.
export function partsFromText(text) {
  let parsed;
  try { parsed = JSON.parse(text); } catch { return null; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const entries = [];
  for (const name of Object.keys(parsed)) {
    const value = parsed[name];
    if (!Array.isArray(value)) {
      entries.push({ name, json: JSON.stringify(value), ids: null, jsons: null });
      continue;
    }
    const jsons = new Array(value.length);
    const ids = new Array(value.length);
    for (let index = 0; index < value.length; index += 1) {
      jsons[index] = JSON.stringify(value[index]);
      ids[index] = parsedId(value[index]);
    }
    entries.push({ name, json: `[${jsons.join(',')}]`, ids, jsons });
  }
  return { text, entries, exact: false };
}

// Do two sets of pieces say the same thing, account by account?
export function sameEntries(a, b) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index].name !== b[index].name || a[index].json !== b[index].json) return false;
  }
  return true;
}

// a === b for two list texts, without reading both in full when their pieces are known.
export function sameOrdersText(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return a === b;
  if (a.length !== b.length) return false;
  const partsA = partsOf(a);
  const partsB = partsOf(b);
  if (partsA && partsB && partsA.exact && partsB.exact) return sameEntries(partsA.entries, partsB.entries);
  return a === b;
}

// --- Reading a list back, keeping the loads the TMS already has -------------------------------------------
// decodeOrders(parts, rules) does what normalizeCustomerOrders(JSON.parse(text)) does (App.jsx), but a load
// whose text is the text the TMS last saved for it is not read again: the very load the TMS has is used. A
// teammate changing 3 shared loads then costs 3 loads, not 15,000, and everything on screen that did not
// change stays the same object (so nothing redraws or is written again for it).
//   rules.normalizeName(name)        the account name as the TMS keeps it
//   rules.normalizeLoad(load)        the load as the TMS keeps it (null: not a load, leave it out)
//   rules.isNormalized(load)         is this load already in that form?
// A load whose saved text left something out (slimLoads.js) is read again too, so what the TMS holds after
// a reload is what the long way would give. A load read here that needs no change is kept as read, and its
// text (and each account's text) is remembered as the text of what the TMS now holds: the save that follows
// has nothing to write and nothing to compare letter by letter.
// -> { orders, kept, read }
export function decodeOrders(parts, { normalizeName, normalizeLoad, isNormalized }) {
  const orders = {};
  const fresh = new Map();
  let keptCount = 0;
  let read = 0;
  for (const entry of parts.entries) {
    if (!entry.jsons) continue; // not a list: left out
    const name = normalizeName(entry.name);
    const first = !Object.prototype.hasOwnProperty.call(orders, name);
    const merged = new Map((orders[name] || []).map(load => [load.id, load]));
    const source = lastLists.get(entry.name) || lastLists.get(name) || null;
    if (source && !source.index) {
      source.index = new Map();
      for (let index = 0; index < source.jsons.length; index += 1) {
        const load = source.loads[index];
        if (load === null || typeof load !== 'object') continue;
        const made = loadTexts.get(load);
        if (made && made.asIs && made.json === source.jsons[index]) source.index.set(made.json, load);
      }
    }
    // Does every piece of this account give one load, in order? Then the pieces are the list's pieces.
    let direct = first && name === entry.name;
    for (let index = 0; index < entry.jsons.length; index += 1) {
      // No id (or not a load at all): never part of the list.
      if (entry.ids[index] === null) { direct = false; continue; }
      const json = entry.jsons[index];
      let load = source ? source.index.get(json) : undefined;
      if (load !== undefined && isNormalized(load)) {
        keptCount += 1;
        // From now on this load's text is the very text that came in (the same letters).
        const made = loadTexts.get(load);
        if (made && made.asIs) made.json = json;
      } else {
        const parsed = JSON.parse(json);
        if (isNormalized(parsed)) {
          load = parsed;
          primeLoadText(parsed, json, entry.ids[index]);
        } else {
          load = normalizeLoad(parsed);
        }
        read += 1;
      }
      if (!load) { direct = false; continue; }
      if (merged.has(load.id)) direct = false;
      merged.set(load.id, load);
    }
    let list = Array.from(merged.values());
    // The same loads in the same order as the list the TMS has: that very list.
    const current = (lastLists.get(name) || source || {}).loads;
    if (current && current.length === list.length && list.every((load, index) => load === current[index])) list = current;
    orders[name] = list;
    if (direct && list.length === entry.jsons.length) fresh.set(name, { loads: list, jsons: entry.jsons, ids: entry.ids, json: entry.json, index: null });
    else fresh.delete(name);
  }
  fresh.forEach((record, name) => lastLists.set(name, record));
  return { orders, kept: keptCount, read };
}
