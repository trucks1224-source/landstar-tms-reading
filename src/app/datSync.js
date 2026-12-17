// 📡 What a DAT check changes in a customer's list (Daniel 2026-12-09). Pure: App.jsx applies it.
//
// The first version sent every DAT load through the import every 15 minutes, which set loads back to
// OPEN and wrote DAT's 0800-1600 over times typed by hand. Now:
//   - only loads on a lane and pickup day the account does not have yet are imported (fresh);
//   - loads the customer's own lists brought in (a real order number) are never touched;
//   - a DAT load that left DAT comes off after it was missing on two checks at least 10 minutes
//     apart (gone), never a load with a driver, truck, offer or booking, and only when DAT's answer
//     was complete; more than half of the DAT loads at once wait (heldBack) until they have been
//     missing on every check for 45 minutes;
//   - equipment DAT was not asked for (answered; RXO: only hazmat is read from DAT) is left alone:
//     the answer says nothing about those loads;
//   - a DAT load whose lane and day a customer list now has is dropped for the list's load
//     (superseded); one that comes back on DAT is live again (restore);
//   - loads imported any other way are never touched (12/10; adopt stays empty).
// Tested in datSync.test.js.
import { createLaneDayKey } from './importRules.js';
import { bigListShare } from '../lib/bigListSplit.js';

export const DAT_GONE_WAIT_MS = 10 * 60 * 1000;
// More than half of a section gone at once is unusual (a bad answer from DAT?), so those loads wait.
// Until 12/10 they waited for ever: after a day of cut-off answers 27 of RXO's 48 hazmat loads had left
// DAT, 26 of them still posted on Landstar, and every check kept all 27. Now they come off once they
// have been missing on every complete check for 45 minutes (Daniel 2026-12-10: "anything from DAT can
// be removed when DAT removes it").
export const DAT_HELD_BACK_MS = 45 * 60 * 1000;
const GENERATED_ID = /^(IMG|IMP|DAT)-/i;
const statusOf = load => String(load?.status || '').toUpperCase();

export function isDatLoadWorked(load) {
  return ['BOOKED', 'OFFER'].includes(statusOf(load)) || Boolean(load?.offer) || Boolean(load?.manualEntry)
    || Boolean(String(load?.needsCapacity || '').trim()) || Boolean(load?.landstarAssignment)
    || ['driver', 'truck', 'carrier', 'carrierMc'].some(field => String(load?.[field] || '').trim());
}

// allDatKeys: lane-days the company has on DAT in any equipment (a load of another account's
// equipment is not gone). groups: the equipment this account takes (null = all).
// A load's lane-day keys: by city names (the TMS's usual key) and by ZIP codes, because DAT spells the
// same city two ways ("PLEASANT PR" / "PLEASANT PRAIRIE", "N BRUNSWICK" / "NORTH BRUNSWICK", 12/09).
const zip5 = value => String(value || '').replace(/\D/g, '').slice(0, 5);
// Worked out once per load object (2026-12-14 speed fix: the 15-minute DAT check took about 2 seconds of
// frozen screen for Nolan VAN's 1,150 loads, mostly building these keys again and again). Load objects
// are never changed in place, so a cached answer is never stale.
const keysCache = new WeakMap();
const dayCache = new WeakMap();
export function laneDayKeys(load) {
  if (!load || typeof load !== 'object') return computeLaneDayKeys(load);
  let keys = keysCache.get(load);
  if (!keys) { keys = computeLaneDayKeys(load); keysCache.set(load, keys); }
  return keys;
}
function computeLaneDayKeys(load) {
  const city = createLaneDayKey(load);
  if (!city) return [];
  const date = JSON.parse(city)[4];
  const from = zip5(load?.origZip);
  const to = zip5(load?.destZip);
  return from.length === 5 && to.length === 5 ? [city, `zip|${from}|${to}|${date}`] : [city];
}
// The equipment group of a load (DAT loads saved before 12/09 have no datGroup: from its equipment).
export function datGroupOfLoad(load) {
  if (load?.datGroup) return load.datGroup;
  const code = String(load?.eCode || '').trim().toUpperCase();
  if (String(load?.hazmat || '').toLowerCase() === 'true' || ['VZ', 'RZ', 'FV'].includes(code)) return 'hazmat';
  if (['R', 'RE'].includes(code)) return 'reefer';
  if (['F', 'FT', 'FD', 'FH', 'SD', 'FLCS', 'F,SD'].includes(code)) return 'flatbed';
  if (['V', 'VE', 'VR', 'V,R', 'VF', 'VM', 'VT'].includes(code)) return 'van';
  return '';
}
// The same lane and day with DAT's city spellings (12/09: "PLEASANT PR" vs "PLEASANT PRAIRIE" with different
// ZIPs): same states and pickup day, and city names equal once short forms are spelled out, or one the
// start of the other.
const WORDS = { N: 'NORTH', S: 'SOUTH', E: 'EAST', W: 'WEST', FT: 'FORT', ST: 'SAINT', STE: 'SAINTE', MT: 'MOUNT', CH: 'COURTHOUSE', VLG: 'VILLAGE', HTS: 'HEIGHTS', SPGS: 'SPRINGS', CTR: 'CENTER', JCT: 'JUNCTION' };
const cityWord = value => String(value || '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(Boolean)
  .map(word => WORDS[word] || word).join('');
const sameCity = (a, b) => {
  const x = cityWord(a);
  const y = cityWord(b);
  if (!x || !y) return false;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short === long || (short.length >= 6 && long.startsWith(short));
};
const dayKey = load => {
  if (load && typeof load === 'object' && dayCache.has(load)) return dayCache.get(load);
  const key = createLaneDayKey(load);
  const day = key ? (parts => `${parts[1]}|${parts[3]}|${parts[4]}`)(JSON.parse(key)) : '';
  if (load && typeof load === 'object') dayCache.set(load, day);
  return day;
};
export function sameLaneDay(a, b) {
  const day = dayKey(a);
  return Boolean(day) && day === dayKey(b) && sameCity(a?.origCity, b?.origCity) && sameCity(a?.destCity, b?.destCity);
}
// loads -> (load) => the loads on the same lane and day.
export function laneDayFinder(loads) {
  const byDay = new Map();
  (loads || []).forEach(load => {
    const day = dayKey(load);
    if (!day) return;
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(load);
  });
  return load => {
    const mine = laneDayKeys(load);
    return (byDay.get(dayKey(load)) || []).filter(other => other !== load && (laneDayKeys(other).some(key => mine.includes(key)) || sameLaneDay(other, load)));
  };
}
const keySet = loads => new Set((loads || []).flatMap(laneDayKeys));

// A load that came from DAT in equipment DAT is no longer asked for (answered = what is asked; RXO
// 12/10: only hazmat). DAT's answer says nothing about it, and it does not stand in for a load DAT
// has now: 8 of RXO's 61 hazmat loads were kept out of the Haz section by an old DAT van load on the
// same lane and day.
export function isUnreadDatLoad(load, answered) {
  if (!load?.fromDat || !Array.isArray(answered)) return false;
  const group = datGroupOfLoad(load);
  return Boolean(group) && !answered.includes(group);
}

// allDatKeys: lane-days the company has on DAT in any equipment (a load of another account's
// equipment is not gone). groups: the equipment this account takes (null = all).
// answered: the equipment DAT was asked for (null = all of it).
export function planDatSync({ existing = [], datLoads = [], allDatLoads = null, groups = null, answered = null, complete = false, missingSince = {}, now = Date.now(), waitMs = DAT_GONE_WAIT_MS, heldBackMs = DAT_HELD_BACK_MS }) {
  const datKeys = keySet(datLoads);
  const anyDatKeys = allDatLoads ? keySet(allDatLoads) : datKeys;
  const misfiled = [];
  const misfiledPosted = [];
  const byKey = new Map();
  existing.forEach(load => laneDayKeys(load).forEach(key => {
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(load);
  }));
  const findHere = laneDayFinder(existing);
  const fresh = [];
  const freshKeys = new Set();
  const freshByDay = new Map();
  datLoads.forEach(load => {
    const keys = laneDayKeys(load);
    if (!keys.length || keys.some(key => byKey.has(key)) || findHere(load).length) return;
    if (keys.some(key => freshKeys.has(key)) || (freshByDay.get(dayKey(load)) || []).some(other => sameLaneDay(other, load))) return;
    fresh.push(load);
    keys.forEach(key => freshKeys.add(key));
    const day = dayKey(load);
    if (day) { if (!freshByDay.has(day)) freshByDay.set(day, []); freshByDay.get(day).push(load); }
  });
  const restore = [];
  const adopt = [];
  const superseded = [];
  const missing = [];
  const posted = load => Boolean(load.landstarPosting || load.landstarExportedAt);
  for (const load of existing) {
    const keys = laneDayKeys(load);
    if (!keys.length) continue;
    const id = String(load.id);
    const onDat = keys.some(key => datKeys.has(key));
    const onAnyDat = keys.some(key => anyDatKeys.has(key));
    if (load.datGoneAt) {
      // Back on DAT: it opens again. Never a load that was booked or worked after DAT dropped it
      // (Daniel 2026-12-11: Coolmore's Blytheville -> Arlington was dropped by DAT, he booked it with
      // Carlos at 11:06, and when Coolmore put the lane back on DAT at 2:40 PM this check set the booked
      // load back to OPEN and it was posted on Landstar again, #194191996, with the driver still on it).
      if (onDat && !isDatLoadWorked(load)) restore.push(id);
      continue;
    }
    const ent = statusOf(load) === 'ENT';
    // A load imported another way (list, screenshot, by hand) is never DAT's: DAT never takes it over and
    // never takes it off (Daniel 2026-12-10: "When I import from DAT to any account it should not remove
    // any load that I import in a different way"). Until then a screenshot load (IMG-) also on DAT was
    // taken over, and came off when DAT dropped it.
    if (!load.fromDat) continue;
    if (ent || isDatLoadWorked(load)) continue;
    const group = datGroupOfLoad(load);
    // Equipment DAT was not asked for: its answer does not say whether this load is still there.
    if (isUnreadDatLoad(load, answered)) continue;
    // Another account's equipment (the account's DAT pick changed): never-posted loads go, posted ones stay
    // while still on DAT (off DAT they come off like any DAT load).
    if (groups && group && !groups.includes(group) && onAnyDat) {
      if (posted(load)) misfiledPosted.push(id); else misfiled.push(id);
      continue;
    }
    const twins = [...new Set([...keys.flatMap(key => byKey.get(key) || []), ...findHere(load)])].filter(other => other !== load);
    const listTwin = twins.some(other => !other.fromDat && !GENERATED_ID.test(String(other.id)) && statusOf(other) !== 'ENT');
    // The same lane and day twice from DAT (two city spellings): the never-posted copy goes.
    const datTwin = !posted(load) && twins.some(other => other.fromDat && statusOf(other) !== 'ENT' && (posted(other) || existing.indexOf(other) < existing.indexOf(load)));
    if (listTwin || datTwin) {
      superseded.push(id);
      continue;
    }
    if (complete && !onAnyDat) missing.push(id);
  }
  const nextMissing = Object.fromEntries(missing.map(id => [id, Number(missingSince[id]) || now]));
  let gone = missing.filter(id => now - nextMissing[id] >= waitMs);
  const managed = existing.filter(load => load.fromDat && !load.datGoneAt && statusOf(load) !== 'ENT').length;
  let heldBack = 0;
  if (gone.length > 10 && gone.length > managed / 2) {
    const sure = gone.filter(id => now - nextMissing[id] >= heldBackMs);
    heldBack = gone.length - sure.length;
    gone = sure;
  }
  // DAT's reference ID is the load number (Daniel 2026-12-09): a load already here takes it, unless it is
  // posted or worked (the Landstar link stays on its number; the reference goes in its notes).
  const findDat = laneDayFinder(datLoads);
  const datByKey = new Map();
  datLoads.forEach(item => { if (item.datReference) laneDayKeys(item).forEach(key => { if (!datByKey.has(key)) datByKey.set(key, item); }); });
  const firstByKey = load => {
    // The first DAT load (in DAT's order) sharing a key, as the old datLoads.find did.
    const hits = laneDayKeys(load).map(key => datByKey.get(key)).filter(Boolean);
    return hits.length ? hits.reduce((a, b) => (datLoads.indexOf(a) <= datLoads.indexOf(b) ? a : b)) : undefined;
  };
  const used = new Set(existing.map(load => String(load.id).toUpperCase()));
  const renames = [];
  for (const load of existing) {
    if (!load.fromDat || statusOf(load) === 'ENT' || load.datGoneAt) continue;
    const match = firstByKey(load) || findDat(load).find(item => item.datReference);
    const reference = match?.datReference;
    if (!reference || String(load.id).toUpperCase() === reference || load.datReference === reference) continue;
    const keep = posted(load) || isDatLoadWorked(load) || used.has(reference);
    renames.push({ id: String(load.id), to: keep ? '' : reference, reference });
    if (!keep) used.add(reference);
  }
  return { fresh, restore, adopt, superseded, gone, heldBack, misfiled, misfiledPosted, renames, missingSince: nextMissing };
}

const POSTED_FIELDS = ['landstarRemoval', 'landstarExportedAt', 'landstarPosting', 'landstarConfirmedAt', 'landstarLoadId', 'landstarOffBoardAt', 'landstarError'];

// The customer's loads after the plan. -> { loads, unpost: [{ loadId, posting, landstarLoadId }], covered, deleted, restored, adopted }
// A gone load that is posted comes off Landstar and stays as covered (ENT); one never posted is deleted.
export function applyDatSync(loads, plan, { now = Date.now() } = {}) {
  const off = new Set([...(plan?.gone || []), ...(plan?.superseded || []), ...(plan?.misfiled || [])]);
  const restore = new Set(plan?.restore || []);
  const adopt = new Set(plan?.adopt || []);
  const renames = new Map((plan?.renames || []).map(item => [item.id, item]));
  let renamed = 0;
  // old load number -> the changed load, or null when it came off (App.jsx applies it to the latest list).
  const changed = new Map();
  const put = (id, next) => { changed.set(id, next); if (next) out.push(next); };
  const at = new Date(now).toISOString();
  const unpost = [];
  const out = [];
  let covered = 0;
  let deleted = 0;
  let restored = 0;
  let adopted = 0;
  for (const load of loads || []) {
    const id = String(load?.id);
    if (off.has(id) && load.fromDat && !load.datGoneAt && !isDatLoadWorked(load)) {
      if (load.landstarPosting && !load.landstarRemoval) {
        unpost.push({ loadId: id, posting: load.landstarPosting, landstarLoadId: String(load.landstarLoadId || '') });
        put(id, { ...load, landstarRemoval: { state: 'queued', at, reason: 'covered' }, status: 'ENT', tag: 'ENT', coveredAt: at, datGoneAt: at });
        covered += 1;
      } else {
        put(id, null);
        deleted += 1;
      }
      continue;
    }
    if (restore.has(id) && load.datGoneAt && !isDatLoadWorked(load)) {
      const rest = { ...load };
      [...POSTED_FIELDS, 'coveredAt', 'datGoneAt'].forEach(field => { delete rest[field]; });
      put(id, { ...rest, status: 'OPEN', tag: 'OPEN' });
      restored += 1;
      continue;
    }
    if (renames.has(id)) {
      const { to, reference } = renames.get(id);
      put(id, to ? { ...load, id: to, sourceLoadId: to, datReference: reference }
        : { ...load, datReference: reference, notes: [load.notes, `DAT reference ID ${reference}`].filter(Boolean).join(' · ') });
      renamed += 1;
      continue;
    }
    if (adopt.has(id) && !load.fromDat) {
      put(id, { ...load, fromDat: true });
      adopted += 1;
      continue;
    }
    out.push(load);
  }
  return { loads: out, unpost, covered, deleted, restored, adopted, renamed, changed };
}

// 📡 Which DAT loads an account takes (Daniel 2026-12-09: "a separate equipment for each customer just
// like our RXO"). ⚙ Rules "What this account takes from DAT" wins; otherwise the account's name says it
// ("Nolan 965974 - VAN" vans, "Para 1522166 - HAZ" hazmat, "... - Reefer", "... - Flat"); an account
// whose name says nothing takes what the other accounts with the same DAT company don't, so every load
// goes to one account only.
export const DAT_GROUPS = ['van', 'reefer', 'flatbed', 'hazmat'];
export function datGroupsFromName(name) {
  const text = String(name || '').toUpperCase();
  if (/\bHAZ(MAT)?\b/.test(text)) return ['hazmat'];
  if (/\b(REEFER|REEF|REFR)\b/.test(text)) return ['reefer'];
  if (/\b(FLAT|FLATBED|FB)\b/.test(text)) return ['flatbed'];
  if (/\b(VAN|VANS)\b/.test(text)) return ['van'];
  return [];
}
const companyKey = value => String(value || '').trim().toLowerCase();
// RXO (Daniel 2026-12-10: "The only loads I want ... into the RXO account are the hazmat loads from DAT
// the other ones I don't need them anymore I get the list and it's a huge list"): RXO's own lists bring
// its vans, reefers and flatbeds, so from DAT only hazmat comes in, whatever the account's name or
// its Rules say. The other sections keep their company name on DAT, so no new section is made.
// Later the same day: "RXO should be bringing every account not just hazmat" - every RXO section takes
// its equipment from DAT again. Only DAT loads with a reference ID are exported (App.jsx).
export const datGroupAllowed = () => true;
// customers: [{ name, datCompany, datLoads }] -> the groups `name` takes ([] = none).
export function datGroupsFor(name, customers = []) {
  const own = customers.find(item => item.name === name);
  if (!own?.datCompany) return [];
  const claimed = item => (item.datLoads?.length ? item.datLoads : datGroupsFromName(item.name));
  const mine = claimed(own);
  if (mine.length) return DAT_GROUPS.filter(group => mine.includes(group) && datGroupAllowed(name, group));
  const taken = new Set(customers.filter(item => item.name !== name && companyKey(item.datCompany) === companyKey(own.datCompany)).flatMap(claimed));
  return DAT_GROUPS.filter(group => !taken.has(group) && datGroupAllowed(name, group));
}
// Everything the sections of one DAT company take together: what the TMS server asks DAT for.
export function datGroupsOfCompany(company, customers = []) {
  const key = companyKey(company);
  return DAT_GROUPS.filter(group => customers.some(item => companyKey(item.datCompany) === key && datGroupsFor(item.name, customers).includes(group)));
}

// Nolan 965974 (every account; Daniel 2026-12-09): "we cannot go over the posted rate on DAT even if
// other agents have it posted higher". The load takes Nolan's lowest posted rate and is locked so no
// bot raises it.
export const isNolanAccount = name => /^NOLAN965974/.test(String(name || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
export function applyDatRateRule(load, customer) {
  if (!isNolanAccount(customer) || !(load.datRates || []).length) return load;
  return { ...load, rateInput: String(Math.round(load.datRates[0])), rateSource: 'dat-screenshot', rateLocked: true };
}

// RXO from DAT (Daniel 2026-12-09: "when it imports from DAT it splits the load to SNB and AHP"): the
// big list's rule (src/lib/bigListSplit.js): Texas in or out and over 900 miles stay here, 450-900 go
// to SNB's shared list, 0-450 stay here until AHP starts. Only when this TMS has SNB's list.
// A load from DAT whose poster gave no reference ID (its number is one the TMS made, DAT-xxxx).
// RXO (Daniel 2026-12-10: "export the RXO loads but I only want the ones that have a reference ID"):
// such loads are never exported. A reference ID is RXO's own order number.
export const isDatLoadWithoutReference = load => Boolean(load?.fromDat) && !String(load?.datReference || '').trim() && /^(DAT|IMG)-/i.test(String(load?.id || ''));
// RXO's DAT loads come into the TMS only with RXO's load number as their reference ID (Daniel 2026-12-14: "any
// loads that are being brought from DAT for RXO, if they don't have a load number in their reference ID, do not
// bring it into my TMS; any other customer doesn't matter"). A load number = 5 or more digits.
export const hasDatLoadNumber = load => /\d{5,}/.test(String(load?.datReference || '')) || (/^\d{5,}$/.test(String(load?.id || '').replace(/-ALT[A-Z]+$/i, '')));
export const keepRxoDatLoads = (customer, loads) => (isRxoAccount(customer) ? (loads || []).filter(hasDatLoadNumber) : loads);
// RXO DAT loads without a load number that are already in a list (they came in before the 12/14 rule, and the
// lists kept them because DAT still shows their lanes; Daniel 12/14 evening: "make sure RXO loads are not being
// imported if they don't have a reference ID number", 673 were still there). Only loads nobody touched:
// from DAT, never posted, no truck, driver or offer, not booked. -> the ids to take out.
export function rxoLoadsWithoutNumber(customer, loads) {
  if (!isRxoAccount(customer)) return [];
  return (loads || []).filter(load => load && load.fromDat && !hasDatLoadNumber(load) && !isDatLoadWorked(load)
    && !['BOOKED', 'OFFER', 'ON HOLD'].includes(String(load.status || '').toUpperCase())
    && !load.landstarPosting && !load.landstarLoadId && !load.landstarExportedAt && !load.offer
    && !String(load.truck || '').trim() && !String(load.driver || '').trim()).map(load => String(load.id));
}
export const isRxoAccount = name => /^RXO2429200/.test(String(name || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
// AHP (12/11): 0-450 miles go to AHP's list once this TMS has it (hasAhp).
// Daniel 2026-12-14: the agents get loads only from the big list ("this is only on the big list"), so RXO
// loads from DAT all stay with Daniel. The split below is kept for SPLIT_RXO_DAT_TO_AGENTS = true.
export const SPLIT_RXO_DAT_TO_AGENTS = false;
export function splitRxoDatLoads(customer, loads, { snbAccount = '', hasSnb = false, ahpAccount = '', hasAhp = false } = {}) {
  const agent = [snbAccount, ahpAccount].includes(customer);
  const toSnb = SPLIT_RXO_DAT_TO_AGENTS && hasSnb && Boolean(snbAccount);
  const toAhp = SPLIT_RXO_DAT_TO_AGENTS && hasAhp && Boolean(ahpAccount);
  if (!isRxoAccount(customer) || agent || (!toSnb && !toAhp)) return { mine: loads, snb: [], ahp: [], forSnb: false, forAhp: false };
  const parts = { mine: [], snb: [], ahp: [] };
  (loads || []).forEach(load => {
    const share = bigListShare(load, { ahp: toAhp });
    parts[share === 'snb' && !toSnb ? 'mine' : share].push(load);
  });
  return { ...parts, forSnb: toSnb, forAhp: toAhp };
}

// Daniel 2026-12-09: "each customer should have a flatbed or step deck, van, reefer, hazmat [account]; when
// those get imported from DAT it should go to its section". A DAT company that already has an account named
// for one equipment (Nolan 965974 - VAN) gets the missing ones: "<name> - VAN / FLAT / REEFER / HAZ", with the
// same ⚙ Rules. A company whose only account has no equipment in its name (COOLM) keeps that one account.
export const DAT_ACCOUNT_SUFFIX = { van: 'VAN', flatbed: 'FLAT', reefer: 'REEFER', hazmat: 'HAZ' };
const SUFFIX_PATTERN = /\s*-\s*(HAZ(MAT)?|VANS?|REEFER|REEF|REFR|FLAT(BED)?|FB)\s*$/i;
// accounts: [{ name, datCompany, datLoads }]; existing: every customer name. -> [{ name, from, group }]
export function missingDatAccounts(accounts = [], existing = []) {
  const byCompany = new Map();
  accounts.filter(item => item.datCompany).forEach(item => {
    const key = companyKey(item.datCompany);
    if (!byCompany.has(key)) byCompany.set(key, []);
    byCompany.get(key).push(item);
  });
  const names = new Set(existing.map(name => String(name).toUpperCase()));
  const out = [];
  for (const list of byCompany.values()) {
    // Split: an account named for one equipment, or one with its own ⚙ Rules picks (COOLM 2698845: flatbeds).
    const named = list.filter(item => (datGroupsFromName(item.name).length && SUFFIX_PATTERN.test(item.name)) || (item.datLoads || []).length);
    if (!named.length) continue;
    // A plain account of the company (no equipment in its name, no picks) already takes the rest.
    if (list.some(item => !datGroupsFromName(item.name).length && !(item.datLoads || []).length)) continue;
    const taken = new Set(list.flatMap(item => (item.datLoads?.length ? item.datLoads : datGroupsFromName(item.name))));
    const base = named[0].name.replace(SUFFIX_PATTERN, '').trim();
    DAT_GROUPS.filter(group => !taken.has(group)).forEach(group => {
      const name = `${base} - ${DAT_ACCOUNT_SUFFIX[group]}`;
      out.push({ name, from: named[0].name, group, exists: names.has(name.toUpperCase()) });
    });
  }
  return out;
}
// Sections of one customer (Daniel 2026-12-10, RXO on DAT): every account with the same customer number
// ("R X O 2429200 - VAN", "- Panels", "- SNB"), so a load already on one of its lists is not added again
// from DAT to another.
export const customerNumberKey = name => (String(name || '').toUpperCase().replace(/[^A-Z0-9]/g, '').match(/^[A-Z]*\d{4,}/) || [''])[0];
export function sisterAccounts(customer, names = []) {
  const key = customerNumberKey(customer);
  return key ? names.filter(name => name !== customer && customerNumberKey(name) === key) : [];
}
