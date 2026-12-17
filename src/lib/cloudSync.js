import { supabase } from './supabase.js';
import { partsOf, rememberParts, partsFromText, partsFromEntries, sameEntries } from './ordersJson.js';
import { readSharedCache, writeSharedCache, changesSince, mergeSharedRows, toCacheRows, newestUpdate } from './sharedLoadsCache.js';
import { stampOrders, mergeOrders as mergeOrderSaves } from './ordersMerge.js';

// Personal workspace keys, stored per user in app_data.
export const syncedKeys = [
  'landstar_brokers',
  'landstar_customerOrdersMap',
  'landstar_laneRates',
  'landstar_rateHistory',
  'landstar_exportedLoads',
  'landstar_dailyCheckins',
  'landstar_bookingLog',
  'landstar_hotLanes',
  'landstar_profile',
  'landstar_dataVersion'
];

const brokersKey = 'landstar_brokers';
const ordersKey = 'landstar_customerOrdersMap';
const ratesKey = 'landstar_laneRates';
const mergedKeys = [brokersKey, ordersKey, ratesKey];
export const dataChangedEvent = 'landstar-data-changed';

const pushDelayMs = 800;
// The load list is several MB; rewriting it on every edit (hundreds of times an hour)
// used up the database's disk speed on 11/23 and stalled sign-in. Big values save at
// most once a minute; small ones still save right away, and a hidden or closed tab or a
// sign-out saves everything at once.
const bigValueChars = 256 * 1024;
const bigFlushIntervalMs = 60 * 1000;
// Per key (12/17: one shared clock let the rate history and exported-loads list, both over 256 KB and changed every
// minute, take the minute in turn; the load list, the biggest and saved last, waited and was not saved from 10:10).
const lastBigFlushAt = {};
const pageSize = 1000;
// The browser's own setItem, even when an earlier copy of this module already patched it.
const nativeSetItem = Storage.prototype.setItem.__native || Storage.prototype.setItem;
const nativeGetItem = Storage.prototype.getItem.__native || Storage.prototype.getItem;
const nativeRemoveItem = Storage.prototype.removeItem.__native || Storage.prototype.removeItem;

// Phones let a website keep only about 5 MB, and a big workspace (long load lists) doesn't fit.
// A value that doesn't fit is kept in memory instead: the app reads it as usual and it still
// saves to the cloud, so after a reload it comes back from there. The old copy in the browser
// is left alone (never deleted).
const memoryOverlay = window.__landstarStorageOverlay || (window.__landstarStorageOverlay = new Map());
const isQuotaError = error => Boolean(error) && (error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED'
  || error.code === 22 || error.code === 1014 || /quota/i.test(String(error.message || '')));

// Shared customers (Ivan's SNB, 1,600+ loads) stay out of the browser's copy of the load list
// (Daniel 2026-12-05, browser storage step 3): they come from the shared tables every time the
// TMS starts, so the browser copy was only taking room. The full list, shared ones included,
// stays in memory: { full, slim, names } per key, slim being what the browser holds.
const slimCopies = window.__landstarSlimCopies || (window.__landstarSlimCopies = new Map());

// The list without the shared customers, or the same text when there is nothing to leave out.
function withoutShared(key, text) {
  if (key !== 'landstar_customerOrdersMap') return { slim: text, names: [] };
  // The save's own pieces (ordersJson.js): the shared accounts are left out without reading the text.
  const parts = fastOrders ? partsOf(text) : null;
  if (parts && parts.exact) {
    const mine = parts.entries.filter(entry => !isSharedName(entry.name));
    if (mine.length === parts.entries.length) return { slim: text, names: [] };
    return { slim: partsFromEntries(mine).text, names: parts.entries.filter(entry => isSharedName(entry.name)).map(entry => entry.name) };
  }
  const names = Object.keys(shared || {}).filter(name => text.includes(JSON.stringify(name)));
  if (!names.length) return { slim: text, names: [] };
  let parsed;
  try { parsed = JSON.parse(text); } catch { return { slim: text, names: [] }; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { slim: text, names: [] };
  names.forEach(name => delete parsed[name]);
  return { slim: JSON.stringify(parsed), names };
}

// Another tab saved its own (slim) copy: take it, with this tab's shared customers put back.
function putSharedBack(native, entry) {
  try {
    const parsed = JSON.parse(native);
    const full = JSON.parse(entry.full);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return entry.full;
    entry.names.forEach(name => { if (name in full) parsed[name] = full[name]; });
    return JSON.stringify(parsed);
  } catch {
    return entry.full;
  }
}

// How long a value was when the browser last refused it (storage full). A value at least that long is
// kept in memory straight away (Daniel 2026-12-10, "make my TMS faster"): trying again cost a full copy
// of the load list and a refused write on every save. A clearly shorter value is tried again.
const refusedLength = window.__landstarRefusedLength || (window.__landstarRefusedLength = new Map());

function safeSetItem(storage, key, value) {
  if (storage !== window.localStorage) {
    nativeSetItem.call(storage, key, value);
    return;
  }
  const text = String(value);
  if (memoryOverlay.has(key) && text.length >= (refusedLength.get(key) || Infinity) * 0.9) {
    memoryOverlay.set(key, text);
    slimCopies.delete(key);
    return;
  }
  const { slim, names } = withoutShared(key, text);
  try {
    nativeSetItem.call(storage, key, slim);
    memoryOverlay.delete(key);
    if (slim === text) slimCopies.delete(key);
    else slimCopies.set(key, { full: text, slim, names });
  } catch (error) {
    if (!isQuotaError(error)) throw error;
    if (!memoryOverlay.has(key)) console.warn(`Browser storage is full: "${key}" is kept in memory and saved to the cloud only.`);
    slimCopies.delete(key);
    memoryOverlay.set(key, text);
    refusedLength.set(key, text.length);
  }
}

// __slimAware: a hook installed by an older copy of this module (before slim copies) is replaced.
if (!Storage.prototype.getItem.__slimAware) {
  const getItem = function getItem(key) {
    if (this === window.localStorage && memoryOverlay.has(key)) return memoryOverlay.get(key);
    const native = nativeGetItem.call(this, key);
    const slimCopy = this === window.localStorage && window.__landstarSlimCopies?.get(key);
    if (!slimCopy) return native;
    if (native === null) {
      window.__landstarSlimCopies.delete(key);
      return null;
    }
    if (native === slimCopy.slim) return slimCopy.full;
    const full = putSharedBack(native, slimCopy);
    window.__landstarSlimCopies.set(key, { ...slimCopy, full, slim: native });
    return full;
  };
  getItem.__overlay = true;
  getItem.__slimAware = true;
  getItem.__native = nativeGetItem;
  Storage.prototype.getItem = getItem;
  const removeItem = function removeItem(key) {
    if (this === window.localStorage) {
      memoryOverlay.delete(key);
      window.__landstarSlimCopies?.delete(key);
    }
    return nativeRemoveItem.call(this, key);
  };
  removeItem.__native = nativeRemoveItem;
  Storage.prototype.removeItem = removeItem;
}
// Shared by every copy of this module, so the localStorage patch always reaches the live one.
const mirrorOwner = window.__landstarCloudMirror || (window.__landstarCloudMirror = {});

// Personal values as last saved in app_data, and personal values waiting to upload.
const lastSynced = {};
const pending = {};
// Values this browser recently uploaded, per key, to recognize realtime echoes of them.
const ownPushes = {};
const ownPushLimit = 3;
// Older cloud copies of the load list this browser saw, newest first (ordersMerge.js finds in them the version
// another session started from). 12/17: a second session's older copy overwrote a booking.
let ordersHistory = [];
function rememberOrdersCopy(text) {
  if (typeof text !== 'string' || ordersHistory[0] === text) return;
  ordersHistory = [text, ...ordersHistory].slice(0, 4);
}
// Shared customers as last saved in the database, keyed by customer name:
// { ownerId, memberIds, loadOrder: [loadId], loads: { loadId: json }, rates: { rateKey: rate } }
let shared = {};
// ⚡ Work from the pieces of the load list (ordersJson.js; Daniel 2026-12-14, "Speed first") instead of
// reading the whole 21 MB text on every save and every teammate change. Off = the long way, as before
// (App.jsx turns it off with My Settings' fastSaves: false; tests compare the two ways).
let fastOrders = true;
export const fastOrdersOn = () => fastOrders;
export function setFastOrders(on) {
  if (fastOrders === Boolean(on)) return;
  fastOrders = Boolean(on);
  personalParts = null;
  localParts = null;
  builtParts = null;
  rowTexts = new Map();
  lastMerged = new Map();
}
// The personal list text last split or read, with its pieces: { text, entries, exact }.
let personalParts = null;
// The pieces of the list text now in the browser's storage (written by the TMS's save or by this module),
// and of the text this module built last. Two long texts of the same length can only be told apart by
// reading both to the end, so the pieces are kept by hand instead of being looked up by the text.
let localParts = null;
let builtParts = null;
function localPartsOf(text) {
  if (typeof text !== 'string') return null;
  if (localParts && localParts.text.length === text.length && localParts.text === text) return localParts;
  return partsOf(text) || partsFromText(text);
}
// Each shared row's text as JSON.stringify writes it, by account: Map(name -> Map(id -> { raw, json, loadId })).
let rowTexts = new Map();
// Each shared account's list as last put together: Map(name -> { name, json, ids, jsons }).
let lastMerged = new Map();
// Shared changes waiting to upload. A null value means delete.
const pendingLoads = new Map();
const pendingRates = new Map();
const pendingOrder = new Map();

let pushTimer = null;
let refreshTimer = null;
let mirrorActive = false;
let currentUserId = null;
let chain = Promise.resolve();
let status = 'idle';
const statusListeners = new Set();
const sharedListeners = new Set();

function setStatus(next) {
  status = next;
  statusListeners.forEach(listener => listener(status));
}

export function onSyncStatus(listener) {
  statusListeners.add(listener);
  listener(status);
  return () => statusListeners.delete(listener);
}

function parseJson(value, fallback) {
  if (value === null || value === undefined) return fallback;
  try {
    return JSON.parse(value) ?? fallback;
  } catch {
    return fallback;
  }
}

const isPlainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const sharedNames = () => Object.keys(shared);
const isSharedName = name => Boolean(shared) && Object.prototype.hasOwnProperty.call(shared, name);
const opKey = (name, id) => `${name}\n${id}`;

function rateCustomer(rateKey) {
  const parts = parseJson(rateKey, null);
  return Array.isArray(parts) ? parts[0] : null;
}

function writeLocal(key, value) {
  // The list this module just built goes into the browser's storage: its pieces are the storage's pieces.
  if (key === ordersKey) localParts = value !== null && builtParts && builtParts.text === value ? builtParts : null;
  if (value === null) window.localStorage.removeItem(key);
  else safeSetItem(window.localStorage, key, value);
}

function notifyData() {
  window.dispatchEvent(new Event(dataChangedEvent));
}

export function getSharedCustomers() {
  return Object.fromEntries(Object.entries(shared).map(([name, customer]) => [name, {
    ownerId: customer.ownerId,
    memberIds: [...customer.memberIds],
    isOwner: customer.ownerId === currentUserId
  }]));
}

function notifyShared() {
  const snapshot = getSharedCustomers();
  sharedListeners.forEach(listener => listener(snapshot));
}

export function onSharedCustomersChange(listener) {
  sharedListeners.add(listener);
  listener(getSharedCustomers());
  return () => sharedListeners.delete(listener);
}

// Runs database work one step at a time so saves and refreshes never race.
function enqueue(task) {
  const run = chain.then(task, task);
  chain = run.catch(() => {});
  return run;
}

function hasPending() {
  return Boolean(Object.keys(pending).length || pendingLoads.size || pendingRates.size || pendingOrder.size);
}
// Changes not in the cloud yet: the TMS never reloads itself for an update while this is true
// (src/lib/appUpdate.js; Daniel's values live in memory until they are uploaded).
export function hasUnsavedChanges() {
  return hasPending() || status === 'saving';
}
if (typeof window !== 'undefined') window.__tmsUnsaved = hasUnsavedChanges;

function scheduleFlush() {
  setStatus('saving');
  window.clearTimeout(pushTimer);
  pushTimer = window.setTimeout(() => enqueue(doFlush), pushDelayMs);
}

function queuePush(key, value) {
  if (lastSynced[key] === value) {
    // The same letters: from now on the cloud's copy is known by this text itself, so the next comparison
    // with it is instant instead of letter by letter.
    lastSynced[key] = value;
    delete pending[key];
  } else pending[key] = value;
  if (hasPending()) scheduleFlush();
}

function setPendingOp(map, key, op) {
  if (op) map.set(key, op);
  else map.delete(key);
}

// Builds what this browser shows: the personal workspace plus shared customers,
// including shared edits that are still uploading.
function mergedValue(key, localValue) {
  const personal = key in pending ? pending[key] : (lastSynced[key] ?? null);
  const names = sharedNames();
  if (!mergedKeys.includes(key) || !names.length) return personal;

  if (key === brokersKey) {
    const list = parseJson(personal, null);
    const personalNames = Array.isArray(list) ? list.filter(name => !names.includes(name)) : [];
    const wanted = new Set([...personalNames, ...names]);
    const hint = parseJson(localValue, []);
    const ordered = (Array.isArray(hint) ? hint : []).filter(name => wanted.has(name));
    return JSON.stringify(Array.from(new Set([...ordered, ...personalNames, ...names])));
  }

  if (key === ordersKey && fastOrders) return mergeOrders(personal, localValue).text;
  if (key === ordersKey) {
    const personalMap = parseJson(personal, null);
    const hint = parseJson(localValue, {});
    const result = isPlainObject(personalMap) ? { ...personalMap } : {};
    names.forEach(name => {
      const customer = shared[name];
      // A teammate's private loads under the same customer name join the shared list.
      const byId = new Map((Array.isArray(result[name]) ? result[name] : [])
        .filter(load => load && load.id != null)
        .map(load => [String(load.id), load]));
      Object.entries(customer.loads).forEach(([id, data]) => {
        const load = parseJson(data, null);
        if (load) byId.set(id, load);
      });
      pendingLoads.forEach(op => {
        if (op.name !== name) return;
        if (op.data === null) byId.delete(op.id);
        else byId.set(op.id, parseJson(op.data, null));
      });
      const order = pendingOrder.has(name) ? parseJson(pendingOrder.get(name), []) : customer.loadOrder;
      const hintIds = Array.isArray(hint?.[name]) ? hint[name].map(load => String(load?.id)) : [];
      const loads = [];
      new Set([...order, ...hintIds, ...byId.keys()]).forEach(id => {
        if (byId.get(id)) loads.push(byId.get(id));
      });
      result[name] = loads;
    });
    return JSON.stringify(result);
  }

  const personalRates = parseJson(personal, null);
  const result = isPlainObject(personalRates) ? { ...personalRates } : {};
  names.forEach(name => Object.assign(result, shared[name].rates));
  pendingRates.forEach(op => {
    if (op.rate === null) delete result[op.key];
    else result[op.key] = op.rate;
  });
  return JSON.stringify(result);
}

// The pieces of a personal list text (the accounts with each load's text). One is kept: the personal list
// changes only when this TMS saves it or another of the user's browsers does.
function personalEntriesOf(text) {
  if (typeof text !== 'string') return [];
  if (personalParts && personalParts.text.length === text.length && personalParts.text === text) return personalParts.entries;
  const parts = partsFromText(text);
  personalParts = { text, entries: parts ? parts.entries : [], exact: false };
  return personalParts.entries;
}

// A shared row's text as JSON.stringify writes it (a row edited straight in the database is spaced
// differently) and the load's own id; json null when the row is not a load. Kept per row until its text changes.
function canonRow(known, raw) {
  if (known && known.raw === raw) return known;
  let json = null;
  let loadId = null;
  if (typeof raw === 'string') {
    try {
      const value = JSON.parse(raw) ?? null;
      if (value) {
        json = JSON.stringify(value);
        if (json === raw) json = raw;
        loadId = value && typeof value === 'object' && !Array.isArray(value) && value.id != null ? String(value.id) : null;
      }
    } catch {
      json = null;
    }
  }
  return { raw, json, loadId };
}

// What mergedValue builds for the load list (the personal accounts plus every shared account's loads, edits
// still uploading included), put together from texts already at hand: only a load whose text changed is read.
// -> { text, same }: same = it is the list the browser has now (text is then that very text), known from the
// pieces without reading either text.
function mergeOrders(personal, localValue) {
  const names = sharedNames();
  const personalEntries = personalEntriesOf(personal);
  const personalByName = new Map(personalEntries.map(entry => [entry.name, entry]));
  const hintParts = localPartsOf(localValue);
  const localByName = hintParts ? new Map(hintParts.entries.map(entry => [entry.name, entry])) : null;
  const merged = new Map();
  const nextRows = new Map();
  names.forEach(name => {
    const customer = shared[name];
    const knownRows = rowTexts.get(name);
    const rows = new Map();
    // A teammate's private loads under the same customer name join the shared list.
    const byId = new Map();
    const mine = personalByName.get(name);
    if (mine && mine.jsons) {
      for (let index = 0; index < mine.jsons.length; index += 1) {
        if (mine.ids[index] !== null) byId.set(mine.ids[index], { json: mine.jsons[index], loadId: mine.ids[index] });
      }
    }
    Object.keys(customer.loads).forEach(id => {
      const row = canonRow(knownRows && knownRows.get(id), customer.loads[id]);
      rows.set(id, row);
      if (row.json) byId.set(id, row);
    });
    pendingLoads.forEach(op => {
      if (op.name !== name) return;
      if (op.data === null) byId.delete(op.id);
      else byId.set(op.id, canonRow(null, op.data));
    });
    nextRows.set(name, rows);
    const order = pendingOrder.has(name) ? parseJson(pendingOrder.get(name), []) : customer.loadOrder;
    const hint = localByName && localByName.get(name);
    const hintIds = hint && hint.ids ? hint.ids.map(id => (id === null ? 'undefined' : id)) : [];
    const jsons = [];
    const ids = [];
    new Set([...order, ...hintIds, ...byId.keys()]).forEach(id => {
      const row = byId.get(id);
      if (row && row.json) { jsons.push(row.json); ids.push(row.loadId); }
    });
    // The same loads in the same order as the browser's list, or as last time: that account's very text.
    const sameAs = entry => Boolean(entry) && Boolean(entry.jsons) && entry.jsons.length === jsons.length && jsons.every((json, index) => json === entry.jsons[index]);
    const before = lastMerged.get(name);
    merged.set(name, sameAs(hint) ? hint : sameAs(before) ? before : { name, json: `[${jsons.join(',')}]`, ids, jsons });
  });
  rowTexts = nextRows;
  lastMerged = merged;
  // The accounts in the order { ...personal, shared ones } gives them.
  const order = {};
  personalEntries.forEach(entry => { order[entry.name] = true; });
  names.forEach(name => { order[name] = true; });
  const entries = Object.keys(order).map(name => merged.get(name) || personalByName.get(name));
  if (hintParts && hintParts.exact && sameEntries(entries, hintParts.entries)) return { text: localValue, same: true };
  builtParts = rememberParts(partsFromEntries(entries));
  // The browser's text is spaced differently from its pieces (it was not written by this TMS): compared whole.
  return { text: builtParts.text, same: Boolean(hintParts) && !hintParts.exact && builtParts.text === localValue };
}

function queueSharedLoads(name, loads) {
  const customer = shared[name];
  if (!customer || !Array.isArray(loads)) return;
  const local = new Map();
  loads.forEach(load => {
    if (load && load.id != null) local.set(String(load.id), JSON.stringify(load));
  });
  queueSharedLocal(name, customer, local);
}

// The same from the save's pieces (each load's id and text), with no load read or written again.
function queueSharedPieces(name, ids, jsons) {
  const customer = shared[name];
  if (!customer) return;
  const local = new Map();
  for (let index = 0; index < jsons.length; index += 1) {
    if (ids[index] !== null) local.set(ids[index], jsons[index]);
  }
  queueSharedLocal(name, customer, local);
}

// local: Map(load id -> the load's text) of what this browser has for a shared customer.
function queueSharedLocal(name, customer, local) {
  local.forEach((data, id) => {
    setPendingOp(pendingLoads, opKey(name, id), customer.loads[id] === data ? null : { name, id, data });
  });
  Object.keys(customer.loads).forEach(id => {
    if (!local.has(id)) pendingLoads.set(opKey(name, id), { name, id, data: null });
  });
  pendingLoads.forEach((op, key) => {
    if (op.name === name && !local.has(op.id) && !(op.id in customer.loads)) pendingLoads.delete(key);
  });
  const order = JSON.stringify([...local.keys()]);
  if (order === JSON.stringify(customer.loadOrder)) pendingOrder.delete(name);
  else pendingOrder.set(name, order);
}

function queueSharedRates(name, rates) {
  const customer = shared[name];
  if (!customer) return;
  Object.entries(rates).forEach(([key, rate]) => {
    const value = String(rate);
    setPendingOp(pendingRates, opKey(name, key), customer.rates[key] === value ? null : { name, key, rate: value });
  });
  Object.keys(customer.rates).forEach(key => {
    if (!(key in rates)) pendingRates.set(opKey(name, key), { name, key, rate: null });
  });
}

// Splits every save into the personal workspace and the shared customers it touches.
function handleLocalWrite(key, value) {
  if (!mirrorActive) return;
  const names = sharedNames();
  if (!names.length || !mergedKeys.includes(key)) {
    queuePush(key, value);
    return;
  }
  if (key === brokersKey) {
    const list = parseJson(value, null);
    queuePush(key, Array.isArray(list) ? JSON.stringify(list.filter(name => !names.includes(name))) : value);
    return;
  }
  // The save's own pieces (ordersJson.js): shared loads are compared text to text and the personal list is
  // put together from the accounts' texts, with nothing read back or written again.
  const parts = fastOrders && key === ordersKey ? partsOf(value) : null;
  if (key === ordersKey) localParts = parts && parts.exact ? parts : null;
  if (parts && parts.exact) {
    const mine = [];
    parts.entries.forEach(entry => {
      if (!isSharedName(entry.name)) mine.push(entry);
      else if (entry.jsons) queueSharedPieces(entry.name, entry.ids, entry.jsons);
    });
    if (!(personalParts && personalParts.exact && sameEntries(personalParts.entries, mine))) {
      personalParts = { text: partsFromEntries(mine).text, entries: mine, exact: true };
    }
    queuePush(key, personalParts.text);
    return;
  }
  const parsed = parseJson(value, null);
  if (!isPlainObject(parsed)) {
    queuePush(key, value);
    return;
  }
  const personal = {};
  if (key === ordersKey) {
    Object.entries(parsed).forEach(([name, loads]) => {
      if (names.includes(name)) queueSharedLoads(name, loads);
      else personal[name] = loads;
    });
  } else {
    const sharedRates = Object.fromEntries(names.map(name => [name, {}]));
    Object.entries(parsed).forEach(([rateKey, rate]) => {
      const name = rateCustomer(rateKey);
      if (name in sharedRates) sharedRates[name][rateKey] = rate;
      else personal[rateKey] = rate;
    });
    Object.entries(sharedRates).forEach(([name, rates]) => queueSharedRates(name, rates));
  }
  queuePush(key, JSON.stringify(personal));
}

// The app saves through localStorage in several places, so mirroring there covers
// every save path (loads, rates, exported history, backup restore) without changing them.
// The patch calls whichever copy of this module installed it last: when the module is
// reloaded in place (a code update in the dev server), the new copy takes over saving
// instead of the old, stopped copy silently swallowing every save.
function installMirror() {
  mirrorOwner.handleLocalWrite = handleLocalWrite;
  if (Storage.prototype.setItem.__cloudMirror) return;
  const patched = function setItem(key, value) {
    safeSetItem(this, key, value);
    if (this === window.localStorage && syncedKeys.includes(key)) mirrorOwner.handleLocalWrite?.(key, String(value));
  };
  patched.__cloudMirror = true;
  patched.__native = nativeSetItem;
  Storage.prototype.setItem = patched;
}

function chunk(items, size = 500) {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) chunks.push(items.slice(index, index + size));
  return chunks;
}

function clearIfUnchanged(map, key, op) {
  if (map.get(key) === op) map.delete(key);
}

async function flushShared(map, table, idColumn, valueColumn, idField, valueField, cacheField) {
  const ops = [...map.entries()].filter(([key, op]) => {
    if (shared[op.name]) return true;
    map.delete(key);
    return false;
  });
  const upserts = ops.filter(([, op]) => op[valueField] !== null);
  for (const part of chunk(upserts)) {
    const rows = part.map(([, op]) => ({
      customer_name: op.name,
      [idColumn]: op[idField],
      [valueColumn]: op[valueField],
      updated_at: new Date().toISOString(),
      updated_by: currentUserId
    }));
    const { error } = await supabase.from(table).upsert(rows, { onConflict: `customer_name,${idColumn}` });
    if (error) throw error;
    part.forEach(([key, op]) => {
      if (shared[op.name]) shared[op.name][cacheField][op[idField]] = op[valueField];
      clearIfUnchanged(map, key, op);
    });
  }
  const deletesByName = new Map();
  ops.filter(([, op]) => op[valueField] === null).forEach(entry => {
    const list = deletesByName.get(entry[1].name) || [];
    list.push(entry);
    deletesByName.set(entry[1].name, list);
  });
  for (const [name, entries] of deletesByName) {
    for (const part of chunk(entries, 200)) {
      const { error } = await supabase.from(table).delete()
        .eq('customer_name', name).in(idColumn, part.map(([, op]) => op[idField]));
      if (error) throw error;
      part.forEach(([key, op]) => {
        if (shared[name]) delete shared[name][cacheField][op[idField]];
        clearIfUnchanged(map, key, op);
      });
    }
  }
}

async function doFlush(force = false) {
  window.clearTimeout(pushTimer);
  pushTimer = null;
  if (!currentUserId || !hasPending()) return;
  setStatus('saving');
  let deferredBig = false;
  try {
    // One request per key, smallest first: a slow save of the big load list (it can time
    // out) must not take the customer list, booking log or settings down with it.
    const keys = Object.keys(pending).sort((a, b) => String(pending[a]).length - String(pending[b]).length);
    let firstError = null;
    for (const key of keys) {
      const big = String(pending[key]).length > bigValueChars;
      if (big && !force && Date.now() - (lastBigFlushAt[key] || 0) < bigFlushIntervalMs) {
        deferredBig = true;
        continue;
      }
      if (big) lastBigFlushAt[key] = Date.now();
      const waiting = pending[key];
      // The load list goes up with each changed load stamped (ordersMerge.js), so another session can tell
      // a newer version from an older copy.
      const value = key === ordersKey ? (stampOrders(lastSynced[key], waiting, window.__tmsSyncClock ? window.__tmsSyncClock() : Date.now()) ?? waiting) : waiting;
      if (value === lastSynced[key]) {
        if (pending[key] === waiting) delete pending[key];
        continue;
      }
      const row = { user_id: currentUserId, key, value, updated_at: new Date().toISOString() };
      const { error } = await supabase.from('app_data').upsert([row], { onConflict: 'user_id,key' });
      if (error) {
        firstError = firstError || error;
        continue;
      }
      ownPushes[row.key] = [...(ownPushes[row.key] || []), row.value].slice(-ownPushLimit);
      if (key === ordersKey) rememberOrdersCopy(lastSynced[key]);
      lastSynced[row.key] = row.value;
      if (pending[row.key] === waiting) delete pending[row.key];
    }
    if (firstError) throw firstError;
    await flushShared(pendingLoads, 'shared_loads', 'load_id', 'data', 'id', 'data', 'loads');
    await flushShared(pendingRates, 'shared_lane_rates', 'rate_key', 'rate', 'key', 'rate', 'rates');
    for (const [name, order] of [...pendingOrder.entries()]) {
      if (shared[name]) {
        const { error } = await supabase.from('shared_customers').update({ load_order: order }).eq('name', name);
        if (error) throw error;
        shared[name].loadOrder = parseJson(order, []);
      }
      if (pendingOrder.get(name) === order) pendingOrder.delete(name);
    }
  } catch (error) {
    console.error('Could not save to the cloud database:', error);
    setStatus('error');
    // A customer may have stopped being shared; refreshing drops its waiting changes.
    scheduleRefresh(0);
    pushTimer = window.setTimeout(() => enqueue(doFlush), 5000);
    return;
  }
  setStatus(hasPending() ? 'saving' : 'synced');
  if (!hasPending()) return;
  if (deferredBig) {
    // Only the big load list is waiting: save it when its minute is up.
    const due = Object.keys(pending).map(key => (lastBigFlushAt[key] || 0) + bigFlushIntervalMs);
    const wait = Math.max(pushDelayMs, Math.min(...due, Date.now() + bigFlushIntervalMs) - Date.now());
    pushTimer = window.setTimeout(() => enqueue(doFlush), wait);
  } else {
    scheduleFlush();
  }
}

// Every row of a shared table. Daniel 2026-12-10 ("make my TMS faster"): the 8,300 shared loads were
// read one 1,000-row page after another (1.6 s); now the pages are read at the same time (0.6 s).
// The order includes the table's whole key: ordered by customer alone, rows of one customer could
// swap places between two pages and one be read twice while another was missed.
// filter (optional): narrows the rows (the shared loads changed since a time).
async function selectAll(table, columns, orderColumns = ['customer_name'], filter = query => query) {
  const ordered = query => orderColumns.reduce((builder, column) => builder.order(column), filter(query));
  const readFrom = async (from, rows) => {
    for (; ; from += pageSize) {
      const { data, error } = await ordered(supabase.from(table).select(columns)).range(from, from + pageSize - 1);
      if (error) throw error;
      rows.push(...(data || []));
      if (!data || data.length < pageSize) return rows;
    }
  };
  let count = null;
  try {
    const { count: counted, error } = await filter(supabase.from(table).select(orderColumns[0], { count: 'exact', head: true }));
    if (!error && Number.isInteger(counted)) count = counted;
  } catch { /* read page by page */ }
  if (count === null) return readFrom(0, []);
  const pages = Math.max(1, Math.ceil(count / pageSize));
  const results = await Promise.all(Array.from({ length: pages }, (_, index) =>
    ordered(supabase.from(table).select(columns)).range(index * pageSize, index * pageSize + pageSize - 1)));
  const rows = [];
  for (const { data, error } of results) {
    if (error) throw error;
    rows.push(...(data || []));
  }
  // Rows added since the count: the last page came back full, so read on from there.
  return rows.length >= pages * pageSize ? readFrom(pages * pageSize, rows) : rows;
}

// The shared loads. quick (at opening): from this browser's copy plus the rows changed since it was saved
// (src/lib/sharedLoadsCache.js); anything off, or not quick: every row, as before. Either way the copy is saved
// again for the next opening.
let lastSharedRead = { quick: false, changed: 0, total: 0 };
async function fetchSharedLoads(quick) {
  const all = () => selectAll('shared_loads', 'customer_name, load_id, data, updated_at', ['customer_name', 'load_id']);
  let rows = null;
  let changedCount = -1;
  if (quick && currentUserId) {
    try {
      const cache = await readSharedCache(currentUserId);
      const since = changesSince(cache);
      if (since) {
        const [ids, changed] = await Promise.all([
          selectAll('shared_loads', 'customer_name, load_id', ['customer_name', 'load_id']),
          selectAll('shared_loads', 'customer_name, load_id, data, updated_at', ['customer_name', 'load_id'], query => query.gte('updated_at', since))
        ]);
        rows = mergeSharedRows(cache.rows, ids, changed);
        changedCount = changed.length;
      }
    } catch {
      rows = null;
    }
  }
  const quickRead = Boolean(rows);
  if (!rows) rows = await all();
  lastSharedRead = { quick: quickRead, changed: quickRead ? changedCount : rows.length, total: rows.length };
  const syncedAt = newestUpdate(rows);
  if (currentUserId && syncedAt) void writeSharedCache(currentUserId, toCacheRows(rows), syncedAt);
  return rows;
}
export const getLastSharedRead = () => lastSharedRead;

async function fetchShared({ quick = false } = {}) {
  const { data: customers, error } = await supabase.from('shared_customers').select('name, owner_id, load_order');
  if (error) throw error;
  const [members, loads, rates] = await Promise.all([
    selectAll('shared_customer_members', 'customer_name, user_id', ['customer_name', 'user_id']),
    fetchSharedLoads(quick),
    selectAll('shared_lane_rates', 'customer_name, rate_key, rate', ['customer_name', 'rate_key'])
  ]);
  const next = {};
  (customers || []).forEach(row => {
    const order = parseJson(row.load_order, []);
    next[row.name] = {
      ownerId: row.owner_id,
      memberIds: [],
      loadOrder: Array.isArray(order) ? order.map(String) : [],
      loads: {},
      rates: {}
    };
  });
  members.forEach(row => next[row.customer_name]?.memberIds.push(row.user_id));
  loads.forEach(row => { if (next[row.customer_name]) next[row.customer_name].loads[row.load_id] = row.data; });
  rates.forEach(row => { if (next[row.customer_name]) next[row.customer_name].rates[row.rate_key] = row.rate; });
  return next;
}

// Rewrites this browser's copy from the personal and shared data. Returns true when it changed.
function applyMerged() {
  let changed = false;
  mergedKeys.forEach(key => {
    const local = window.localStorage.getItem(key);
    if (key === ordersKey && fastOrders && sharedNames().length) {
      // Whether the list changed is known from its pieces: the two 21 MB texts are not compared.
      const result = mergeOrders(key in pending ? pending[key] : (lastSynced[key] ?? null), local);
      if (!result.same) {
        writeLocal(key, result.text);
        changed = true;
      }
      return;
    }
    const merged = mergedValue(key, local);
    if (merged !== local) {
      writeLocal(key, merged);
      changed = true;
    }
  });
  return changed;
}

async function doRefresh() {
  if (!currentUserId) return;
  let next;
  try {
    next = await fetchShared();
  } catch (error) {
    console.error('Could not load shared customers:', error);
    return;
  }
  [pendingLoads, pendingRates].forEach(map => map.forEach((op, key) => { if (!next[op.name]) map.delete(key); }));
  pendingOrder.forEach((_order, name) => { if (!next[name]) pendingOrder.delete(name); });
  shared = next;
  const changed = applyMerged();
  notifyShared();
  if (changed) notifyData();
}

function scheduleRefresh(delay = 300) {
  window.clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(() => enqueue(doRefresh), delay);
}

// Shared changes as they come in (Daniel 2026-12-10, "make my TMS faster"): every change to any shared
// load made every open TMS read all 8,300 shared loads again and rebuild the whole list - 66 times in
// 3 hours that day, this TMS's own saves included. Now a changed load, rate or load order is put in
// place by itself, a short moment after the last change of a burst, and the list is rebuilt only when
// something really changed (this TMS's own saves come back unchanged: nothing to do). Anything else
// (a customer shared or unshared, members) still reads everything, and so does a full check every
// FULL_REFRESH_MS in case a change message was missed.
const remoteBatch = [];
let remoteTimer = null;
const REMOTE_BATCH_MS = 800;
const FULL_REFRESH_MS = 20 * 60 * 1000;

function queueSharedChange(table, payload) {
  remoteBatch.push({ table, payload });
  window.clearTimeout(remoteTimer);
  remoteTimer = window.setTimeout(() => enqueue(applySharedChanges), REMOTE_BATCH_MS);
}

// The batch applied to the shared copy. -> 'full' (read everything), true (changed) or false.
export function applySharedBatch(batch, target = shared) {
  let changed = false;
  for (const { table, payload } of batch) {
    const event = String(payload?.eventType || payload?.type || '').toUpperCase();
    const row = event === 'DELETE' ? payload?.old : payload?.new;
    const name = row?.customer_name ?? row?.name;
    if (table === 'shared_loads' || table === 'shared_lane_rates') {
      const idField = table === 'shared_loads' ? 'load_id' : 'rate_key';
      const valueField = table === 'shared_loads' ? 'data' : 'rate';
      const cacheField = table === 'shared_loads' ? 'loads' : 'rates';
      const id = row?.[idField];
      const customer = name ? target[name] : null;
      // A customer this TMS doesn't have yet, or a message without its key: read everything.
      if (!customer || id === undefined || id === null) return 'full';
      if (event === 'DELETE') {
        if (String(id) in customer[cacheField]) { delete customer[cacheField][String(id)]; changed = true; }
        continue;
      }
      const value = row[valueField];
      if (typeof value !== 'string') return 'full';
      if (customer[cacheField][String(id)] !== value) { customer[cacheField][String(id)] = value; changed = true; }
      continue;
    }
    if (table === 'shared_customers' && event === 'UPDATE' && name && target[name] && row && 'load_order' in row) {
      const order = parseJson(row.load_order, []);
      const next = Array.isArray(order) ? order.map(String) : [];
      if (JSON.stringify(next) !== JSON.stringify(target[name].loadOrder)) { target[name].loadOrder = next; changed = true; }
      if (row.owner_id && row.owner_id !== target[name].ownerId) return 'full';
      continue;
    }
    return 'full';
  }
  return changed;
}

async function applySharedChanges() {
  const batch = remoteBatch.splice(0, remoteBatch.length);
  if (!batch.length || !currentUserId) return;
  const result = applySharedBatch(batch);
  if (result === 'full') {
    await doRefresh();
    return;
  }
  if (!result) return;
  if (applyMerged()) notifyData();
}

// Loads the signed-in user's workspace and shared customers before the app starts.
// Keys the user has never saved are cleared so a previous user's data on this
// browser never leaks into, or gets uploaded to, another workspace.
export async function startCloudSync(userId) {
  // The personal data and the shared loads are read at the same time (12/15: one after the other before).
  currentUserId = userId;
  const [{ data, error }, sharedNow] = await Promise.all([
    supabase.from('app_data').select('key, value').eq('user_id', userId),
    fetchShared({ quick: true })
  ]);
  if (error) throw error;
  shared = sharedNow;

  const remote = Object.fromEntries((data || []).map(row => [row.key, row.value]));
  // ⚡ My Settings' fastSaves: false turns the work-from-pieces off for this user (the long way, as before).
  setFastOrders(parseJson(remote.landstar_profile, null)?.fastSaves !== false);
  syncedKeys.forEach(key => {
    if (key in remote) lastSynced[key] = remote[key];
    else delete lastSynced[key];
    writeLocal(key, mergedValue(key, null));
  });

  installMirror();
  mirrorActive = true;
  setStatus('synced');
  notifyShared();
}

// Removes the signed-in user's workspace from this browser (used at sign-out).
export function clearLocalWorkspace() {
  syncedKeys.forEach(key => window.localStorage.removeItem(key));
  Object.keys(window.localStorage)
    .filter(key => key.startsWith('tms_premerge_'))
    .forEach(key => window.localStorage.removeItem(key));
}

// Applies a value saved by another browser. Echoes of this browser's own saves are
// skipped: they can arrive after a newer local save and would roll it back.
export function applyRemoteValue(key, value) {
  if (typeof value !== 'string') return false;
  if ((ownPushes[key] || []).includes(value)) return false;
  // The load list: put together load by load with this browser's list (12/17: a second session's older copy
  // of RXO 25021572 overwrote its booking). What this browser has that the other save lacks is uploaded again.
  if (key === ordersKey && typeof lastSynced[key] === 'string' && lastSynced[key] !== value) {
    const merged = mergeOrderSaves({ baseText: lastSynced[key], localText: key in pending ? pending[key] : lastSynced[key], remoteText: value, historyTexts: ordersHistory });
    if (merged) {
      rememberOrdersCopy(lastSynced[key]);
      lastSynced[key] = value;
      if (merged.text === value) delete pending[key];
      else {
        pending[key] = merged.text;
        scheduleFlush();
      }
      const shownNow = window.localStorage.getItem(key);
      const shown = fastOrders && sharedNames().length ? mergeOrders(pending[key] ?? value, shownNow).text : mergedValue(key, shownNow);
      if (shown === shownNow) return false;
      writeLocal(key, shown);
      notifyData();
      return true;
    }
  }
  // Local edits waiting to upload win; they will overwrite the remote value shortly.
  if (key in pending) return false;
  lastSynced[key] = value;
  const local = window.localStorage.getItem(key);
  if (key === ordersKey && fastOrders && sharedNames().length) {
    const result = mergeOrders(value, local);
    if (result.same) return false;
    writeLocal(key, result.text);
    notifyData();
    return true;
  }
  const merged = mergedValue(key, local);
  if (merged === local) return false;
  writeLocal(key, merged);
  notifyData();
  return true;
}

// Keeps this browser up to date with the user's other browsers and with teammates
// editing shared customers.
export function subscribeToRemoteChanges(userId) {
  const personal = supabase
    .channel(`app-data-sync-${userId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'app_data', filter: `user_id=eq.${userId}` }, payload => {
      const row = payload.new;
      if (!row?.key || row.user_id !== userId || !syncedKeys.includes(row.key)) return;
      // Realtime leaves large values (a full load list) out of the message. Read the
      // saved value instead of treating the missing value as an empty list.
      if (typeof row.value !== 'string') {
        enqueue(async () => {
          const { data, error } = await supabase.from('app_data').select('value')
            .eq('user_id', userId).eq('key', row.key).maybeSingle();
          if (error) {
            console.error('Could not read a synced change:', error);
            return;
          }
          if (currentUserId === userId) applyRemoteValue(row.key, data?.value);
        });
        return;
      }
      applyRemoteValue(row.key, row.value);
    })
    .subscribe();
  const team = supabase.channel(`shared-customers-sync-${userId}`);
  ['shared_customers', 'shared_customer_members', 'shared_loads', 'shared_lane_rates'].forEach(table => {
    team.on('postgres_changes', { event: '*', schema: 'public', table }, payload => queueSharedChange(table, payload));
  });
  // After the connection drops and comes back, changes made meanwhile were never announced: read
  // everything once. (The first connection needs nothing: the TMS has just read everything.)
  let connectedBefore = false;
  team.subscribe(state => {
    if (state !== 'SUBSCRIBED') return;
    if (connectedBefore) scheduleRefresh();
    connectedBefore = true;
  });
  const fullCheck = window.setInterval ? window.setInterval(() => scheduleRefresh(), FULL_REFRESH_MS) : null;
  return () => {
    if (fullCheck && window.clearInterval) window.clearInterval(fullCheck);
    supabase.removeChannel(personal);
    supabase.removeChannel(team);
  };
}

export function flushCloudSyncNow() {
  return enqueue(() => doFlush(true));
}

export function stopCloudSync() {
  mirrorActive = false;
  currentUserId = null;
  shared = {};
  personalParts = null;
  localParts = null;
  builtParts = null;
  rowTexts = new Map();
  lastMerged = new Map();
  Object.keys(pending).forEach(key => delete pending[key]);
  Object.keys(ownPushes).forEach(key => delete ownPushes[key]);
  pendingLoads.clear();
  pendingRates.clear();
  pendingOrder.clear();
  window.clearTimeout(pushTimer);
  window.clearTimeout(refreshTimer);
  setStatus('idle');
  notifyShared();
}

function friendlyError(error, fallback) {
  if (error?.code === '23505') return new Error('This customer is already shared by a teammate. Ask them to add you.');
  return new Error(error?.message || fallback);
}

// Everyone signed in to this app, for picking who to share with.
export async function listTeammates() {
  const { data, error } = await supabase.rpc('team_directory');
  if (error) throw friendlyError(error, 'Could not load the teammate list.');
  return (data || []).filter(person => person.id !== currentUserId);
}

function resplitLocal() {
  mergedKeys.forEach(key => {
    const value = window.localStorage.getItem(key);
    if (value !== null) handleLocalWrite(key, value);
  });
}

// Shares one of your customers (its loads and lane rates) with the chosen teammates.
export function shareCustomer(name, memberIds) {
  return enqueue(async () => {
    await doFlush();
    const { error } = await supabase.from('shared_customers').insert({ name, owner_id: currentUserId, load_order: '[]' });
    if (error) throw friendlyError(error, 'Could not share this customer.');
    shared[name] = { ownerId: currentUserId, memberIds: [], loadOrder: [], loads: {}, rates: {} };
    if (memberIds.length) {
      const { error: memberError } = await supabase.from('shared_customer_members')
        .insert(memberIds.map(userId => ({ customer_name: name, user_id: userId })));
      if (memberError) throw friendlyError(memberError, 'Could not add the teammates.');
      shared[name].memberIds = [...memberIds];
    }
    resplitLocal();
    await doFlush();
    notifyShared();
  });
}

export function addSharedMembers(name, memberIds) {
  return enqueue(async () => {
    const { error } = await supabase.from('shared_customer_members')
      .insert(memberIds.map(userId => ({ customer_name: name, user_id: userId })));
    if (error) throw friendlyError(error, 'Could not add the teammates.');
    if (shared[name]) shared[name].memberIds = Array.from(new Set([...shared[name].memberIds, ...memberIds]));
    notifyShared();
  });
}

export function removeSharedMember(name, userId) {
  return enqueue(async () => {
    const { error } = await supabase.from('shared_customer_members')
      .delete().eq('customer_name', name).eq('user_id', userId);
    if (error) throw friendlyError(error, 'Could not remove the teammate.');
    if (shared[name]) shared[name].memberIds = shared[name].memberIds.filter(id => id !== userId);
    notifyShared();
  });
}

// Owner only: the customer goes back to the owner's own workspace with all its loads.
export function stopSharingCustomer(name) {
  return enqueue(async () => {
    await doFlush();
    const { error } = await supabase.from('shared_customers').delete().eq('name', name);
    if (error) throw friendlyError(error, 'Could not stop sharing this customer.');
    delete shared[name];
    [pendingLoads, pendingRates].forEach(map => map.forEach((op, key) => { if (op.name === name) map.delete(key); }));
    pendingOrder.delete(name);
    resplitLocal();
    await doFlush();
    notifyShared();
  });
}

// Teammates only: removes the shared customer from your list.
export function leaveSharedCustomer(name) {
  return enqueue(async () => {
    await doFlush();
    const { error } = await supabase.from('shared_customer_members')
      .delete().eq('customer_name', name).eq('user_id', currentUserId);
    if (error) throw friendlyError(error, 'Could not leave this customer.');
    await doRefresh();
  });
}
