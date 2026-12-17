// Moved out of App.jsx (Daniel 2026-11-27: splitting the TMS's main file). App.jsx imports
// everything here, so it is used exactly as before.
import { accountKey } from '../lib/accountAliases.js';
import { rxoCustomerName, normalizeCustomerName } from '../lib/trackingEmails.js';
import { getLandstarEquipmentCode } from './equipment.js';
import { getFixedLaneRate } from './laneRates.js';
import { isRxoCustomer, holdsRedScreenshotLoads, isCh593772Customer } from './customers.js';
import { stateCodes } from './screenshotParsers.js';

const exportedLoadRetentionMs = 30 * 24 * 60 * 60 * 1000;
// Daniel's RXO lists change every day: a covered (ENT) load stays 3 days, not 30 (Daniel 2026-12-04:
// the browser's storage was full; 1,356 covered loads, mostly RXO). Ivan's SNB keeps 30 days.
const rxoExportedLoadRetentionMs = 3 * 24 * 60 * 60 * 1000;
function exportedRetentionMsFor(customer) {
  const key = accountKey(normalizeCustomerName(customer));
  return key.startsWith('RXO2429200') && key !== 'RXO2429200SNB' ? rxoExportedLoadRetentionMs : exportedLoadRetentionMs;
}

// Para 1522166 - HAZ / N HAZ (any spelling).
const isParaAccount = customer => /^PARA1522166/.test(accountKey(normalizeCustomerName(customer)));

// 📋 On the customer's own list, and on DAT too (Daniel 2026-12-11: "When I import into P ... it's not
// removing the old loads"). #2296654 came in on Para's morning picture, DAT showed it as well, and from
// then on only DAT could take it off: Para's afternoon picture no longer had it and it stayed posted.
// Para: a load that was on Para's own list goes when a full list no longer has it, whatever DAT shows.
// A load only DAT ever brought (never on a list) still follows DAT (12/10 rule).
// onCustomerList is set by every list import (mergeImportedLoads); loads from before it are told by
// their comment (the DAT search writes "Imported from DAT search ...", a list writes its own).
const DAT_SEARCH_COMMENT = /^Imported from DAT search/i;
const wasOnCustomerList = load => load?.onCustomerList === true
  || (load?.onCustomerList === undefined && Boolean(load?.fromDat)
    && Boolean(String(load?.planningComment || '').trim()) && !DAT_SEARCH_COMMENT.test(String(load.planningComment)));
const followsDatOnly = (customer, load) => Boolean(load?.fromDat) && !(isParaAccount(customer) && wasOnCustomerList(load));
// A covered load that DAT may still show stays as a covered card this long, so the DAT search does not
// bring it straight back as a new load.
const DAT_TWIN_SHIELD_MS = 24 * 60 * 60 * 1000;
// Not on Landstar: never got a Landstar #, or its removal went through.
const isOffLandstar = load => !load.landstarLoadId || ['gone', 'removed'].includes(load.landstarRemoval?.state);

// A load someone is actively working: a truck or driver on it, an offer out, a Landstar
// truck assignment, or tracking under way. Imports never delete these and never take their
// postings off Landstar, even when the customer's new list no longer shows them (safety
// net, 2026-11-13: a load dispatched in Landstar but not yet BOOKED here must not vanish).
function isLoadBeingWorked(load) {
  return Boolean(String(load.truck || '').trim() || String(load.driver || '').trim()
    || load.status === 'OFFER' || load.landstarAssignment
    || load.paramountTracking?.freightBill
    || ['At Pickup', 'Loaded', 'In Transit', 'At Delivery', 'Delivered'].includes(load.trackingStage));
}

// Loads that were posted to Landstar and are missing from a customer's new list. This
// includes Nolan: any posted Nolan load not in the new screenshots is removed too.
function findDroppedPostings(customer, importedLoads, existingLoads, equipmentScope = null) {
  const importedIds = new Set(importedLoads.map(load => normalizeLoadId(getBaseLoadId(load))).filter(Boolean));
  if (!importedIds.size) return [];
  // Loads added by hand are never taken off Landstar for being missing from the list.
  // With an equipment scope (RXO's separate van/flatbed/reefer/hazmat lists), only postings in
  // the uploaded categories are candidates; the other lists' postings stay up.
  // Loads the DAT search brought in (fromDat) follow DAT, never a customer's list (2026-12-09);
  // except a Para load that was on Para's own list (followsDatOnly, 12/11).
  return existingLoads.filter(load => load.landstarPosting && !load.manualEntry && !followsDatOnly(customer, load)
    && !String(load.needsCapacity || '').trim() && load.status !== 'BOOKED'
    && !isLoadBeingWorked(load)
    && (!equipmentScope || equipmentScope.has(getRxoEquipmentListCategory(load)))
    && !importedIds.has(normalizeLoadId(getBaseLoadId(load))));
}

// Loads you posted (exported) that are missing from a customer's new list: covered. Same
// exceptions as findDroppedPostings (hand-added, needs capacity, booked, being worked).
function findCoveredLoads(customer, importedLoads, existingLoads, equipmentScope = null) {
  const importedIds = new Set(importedLoads.map(load => normalizeLoadId(getBaseLoadId(load))).filter(Boolean));
  if (!importedIds.size) return [];
  return existingLoads.filter(load => (load.landstarPosting || load.landstarExportedAt) && !load.manualEntry && !followsDatOnly(customer, load)
    && !String(load.needsCapacity || '').trim() && load.status !== 'BOOKED' && !load.coveredAt
    && !isLoadBeingWorked(load)
    && (!equipmentScope || equipmentScope.has(getRxoEquipmentListCategory(load)))
    && !importedIds.has(normalizeLoadId(getBaseLoadId(load))));
}

// Team vans (VM/VT) are shown as a plain V; the Team flag carries the team part.
// Equipment we don't haul: oversized/specialized trailers, and intermodal ("INT" in the
// equipment box). These loads are never imported or exported, for every customer.
function isSkippableEquipment(value) {
  return /OVER\s*DIMENSIONAL|OVER\s*SIZE|OVERSIZE|REMOVABLE\s*GOOSE\s*NECK|GOOSE\s*NECK|\bRGN\b|LOW\s*BOY|DOUBLE\s*DROP|\bINT\b|INTER\s*MODAL/i.test(String(value || ''));
}

// Equipment bucket for scoping RXO list imports: the van, flatbed and reefer lists are
// uploaded separately, so an import only replaces existing loads in the buckets it contains.
function getEquipmentListCategory(eCode) {
  const code = getLandstarEquipmentCode(eCode);
  if (code === 'REFR') return 'reefer';
  if (['FLAT', 'FH', 'STEP', 'FLCS'].includes(code)) return 'flatbed';
  if (code === 'VAN' || /^\d{2}VN$/.test(code)) return 'van';
  return 'other';
}

// RXO imports default blank equipment to VAN:VAN, so scope lookups do the same.
// Hazmat is its own list: a hazmat upload never replaces van/reefer/flatbed loads,
// and a van upload never replaces hazmat loads (VZ/RZ would otherwise count as van/reefer).
function getRxoEquipmentListCategory(load) {
  if (isHazmatLoad(load)) return 'hazmat';
  const eCode = String(load?.eCode || '').trim();
  return getEquipmentListCategory(eCode || 'VAN:VAN');
}

function getLandstarCommodity(value) {
  const equipmentCode = String(value || '').trim().toUpperCase().split(':')[0];
  // FH (flatbed hotshot) is not hazmat by itself; hazmat loads carry hazmat: 'true'.
  // FV (flatbed/stepdeck hazmat) is hazmat by itself, like VZ/RZ.
  if (['VZ', 'RZ', 'FV'].includes(equipmentCode)) {
    return 'HAZMAT';
  }
  if (equipmentCode === 'VE' || equipmentCode === 'RE') {
    return 'CHEM';
  }
  return 'CGAPP';
}

function isHazmatLoad(load) {
  if (['CGAPP', 'HAZMAT', 'CHEM'].includes(load?.commodity)) return load.commodity === 'HAZMAT';
  return getLandstarCommodity(load?.eCode) === 'HAZMAT'
    || String(load?.eCode || '').trim().toUpperCase() === 'FV'
    || String(load?.hazmat || '').toLowerCase() === 'true'
    || /\bhazmat\b/i.test(String(load?.planningComment || ''));
}

// Hazmat never posts from these places (Daniel 2026-12-15, Landstar's ESM agency: "We cannot post New Philadelphia
// hazmat loads. Please make sure no agent is posting loads out at this location"). The bots' copy, which also takes
// such rows out of every export file, is bot/blocked-origins.js. customer: a Haz list counts as hazmat too.
const BLOCKED_HAZMAT_ORIGINS = [{ city: 'NEWPHILADELPHIA', state: 'OH', zips: ['44663'] }];
function isBlockedHazmatOrigin(load, customer = '') {
  const hazmat = isHazmatLoad(load) || /\bHAZ\b/i.test(String(customer || ''));
  if (!hazmat) return false;
  const city = String(load?.origCity || '').toUpperCase().replace(/\bNEW\s*PHILA\b\.?/, 'NEW PHILADELPHIA').replace(/[^A-Z]/g, '');
  const state = String(load?.origSt || '').trim().toUpperCase();
  const zip = String(load?.origZip || '').trim().slice(0, 5);
  return BLOCKED_HAZMAT_ORIGINS.some(place => place.zips.includes(zip) || (city === place.city && (!state || state === place.state)));
}

function isTankerLoad(load) {
  return String(load?.tanker || '').toLowerCase() === 'true' || /tanker/i.test(String(load?.planningComment || ''));
}

// R X O 2429200 - ATZ only (not ATZ P): van freight picking up in these states is
// skipped on import and never exported. Reefer and other equipment, and hazmat or tanker
// loads, are unaffected. Empty since 2026-11-25 (Daniel: "Remove the skip"; it was WI, IN,
// OH, MI, MN, SD, ND, UT and ID from 11/04), so every RXO van load imports and posts.
const rxoSkippedVanOriginStates = new Set([]);

const vanEquipmentCodes = new Set(['VAN', '24VN', '28VN', '48VN', '53VN']);

function isRxoSkippedVanLoad(customer, load) {
  if (normalizeCustomerName(customer) !== rxoCustomerName) return false;
  // Hazmat and tanker freight is always kept, whatever the pickup state.
  if (isHazmatLoad(load) || isTankerLoad(load)) return false;
  const originState = String(load?.origSt || '').trim().toUpperCase();
  if (!rxoSkippedVanOriginStates.has(originState)) return false;
  // getLandstarEquipmentCode maps V, VZ, VT and Van-or-Reefer (VR) to VAN.
  return vanEquipmentCodes.has(getLandstarEquipmentCode(load?.eCode));
}

// Loads picking up in or delivering to Mexico are never imported or exported, for every
// customer. Customer lists mark Mexico with a MX/MEX country code or a Mexican state code
// (EM, JA, GJ, BJ, NX, CH, CU, ...): any two-letter region that is not a US state or a
// Canadian province counts.
function isMexicoPlace(state, country) {
  const countryCode = String(country || '').trim().toUpperCase();
  if (countryCode === 'MX' || countryCode === 'MEX' || countryCode === 'MEXICO') return true;
  const region = String(state || '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(region) && !stateCodes.has(region);
}

function isMexicoLoad(load) {
  return isMexicoPlace(load?.origSt, load?.origCountry) || isMexicoPlace(load?.destSt, load?.destCountry);
}

// Accounts whose imports are the customer's full list: a re-import replaces the list, so
// loads that dropped off it are deleted (and their Landstar postings taken down).
const importStatusPreservationCustomers = new Set([
  'PARA1522166ATZ',
  'PARA1522166ATZH',
  'RXO2429200ATZ',
  'RXO2429200ATZP',
  // The RXO lists by equipment (VAN, REEFER, Flat, Haz; Daniel 2026-11-30: "why isn't it removing
  // my old loads and just leaving the new loads that came in the new list"): each new list replaces
  // the old one, for the equipment in that file only. Ivan's SNB stays merged (several lists).
  'RXO2429200ATZV',
  'RXO2429200ATZR',
  'RXO2429200ATZF',
  'RXO2429200ATZH',
  'RXO2429200ATZU',
  'NOLAN965974ATZ',
  'NOLAN965974ATZH',
  // Para's equipment sections (made 2026-12-09; Daniel 2026-12-10: "When I import it into PARA it's not
  // removing the loads that are not on the list"): only HAZ had the full-list rule (its old name ATZ H).
  'PARA1522166VAN',
  'PARA1522166FLAT',
  'PARA1522166REEFER'
]);

function preservesImportedLoadStatus(name) {
  const normalized = accountKey(normalizeCustomerName(name));
  return importStatusPreservationCustomers.has(normalized);
}

function normalizeLoadId(value) {
  const text = String(value || '').trim().replace(/-ALT[A-Z]+$/i, '');
  // AMERI's made-up numbers (pickup day + 3 letters of the destination + a count, "1210LOV1") keep
  // their letters: digits only made 1210LOV1 and 1210OTT1 both "12101", so an imported Ranchester ->
  // Lovell load was merged into Colony -> Ottawa and took its Landstar posting (Daniel 2026-12-09).
  if (/^\d{4}[A-Z]{3}\d{1,3}$/i.test(text)) return text.toUpperCase();
  // Loads from the DAT search ("DAT-1NNC20G") keep their whole number too: digits only made
  // DAT-R7PEI3 and DAT-7X3AB the same load ("73") (2026-12-09).
  if (/^DAT-[0-9A-Z]+$/i.test(text)) return text.toUpperCase();
  const digits = text.replace(/\D/g, '');
  return digits || text.toUpperCase();
}

function createLaneDayKey(order) {
  const normalize = value => String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const origin = normalize(order.origCity);
  const destination = normalize(order.destCity);
  const originState = normalize(order.origSt);
  const destinationState = normalize(order.destSt);
  const dateText = String(order.pickupTime || order.puDate || '');
  const usDate = dateText.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\b/);
  const isoDate = dateText.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (!origin || !destination || !usDate && !isoDate) return '';

  const pickupDate = usDate
    ? `${usDate[3].length === 2 ? `20${usDate[3]}` : usDate[3]}-${usDate[1].padStart(2, '0')}-${usDate[2].padStart(2, '0')}`
    : `${isoDate[1]}-${isoDate[2].padStart(2, '0')}-${isoDate[3].padStart(2, '0')}`;
  return JSON.stringify([origin, originState, destination, destinationState, pickupDate]);
}

function getImportedLoadKey(load) {
  const baseId = getBaseLoadId(load);
  const key = normalizeLoadId(baseId);
  if (!key || /^(?:IMG|IMP|NTG|DAT)-\d+-\d+$/i.test(baseId)) {
    throw new Error('An imported load has no readable load number. Use a list with load numbers. Existing loads were not deleted.');
  }
  return key;
}

function replaceImportedCustomerLoads(customer, importedLoads, existingLoads, {
  additive = !preservesImportedLoadStatus(customer), allowGeneratedIds = additive, now = Date.now(), keepManualEnt = false,
  // false for partial lists (DAT rate screenshots, screenshots with unreadable rows)
  reportDroppedPostings = true,
  // A DAT import (📡, Daniel 2026-12-10): every load that did not come from DAT stays, whatever the
  // other clean-up rules say; only DAT loads are DAT's to change.
  keepOtherLoads = false,
  // Load numbers read off rows that were skipped for another reason (e.g. equipment unreadable):
  // still on the list, so an existing load with one of these numbers is kept as it is.
  keepLoadIds = []
} = {}) {
  if (!importedLoads.length) {
    throw new Error('The imported load list is empty. Existing loads were not deleted.');
  }
  // RXO ATZ van loads picking up in skipped states are not imported (see isRxoSkippedVanLoad).
  const skippedRxoVanCount = importedLoads.filter(load => isRxoSkippedVanLoad(customer, load)).length;
  importedLoads = importedLoads.filter(load => !isRxoSkippedVanLoad(customer, load));
  // Loads to or from Mexico are never imported.
  const skippedMexicoCount = importedLoads.filter(isMexicoLoad).length;
  importedLoads = importedLoads.filter(load => !isMexicoLoad(load));
  // Intermodal ("INT") and oversized equipment is never imported, from any source.
  const skippedEquipmentCount = importedLoads.filter(load => isSkippableEquipment(load.eCode)).length;
  importedLoads = importedLoads.filter(load => !isSkippableEquipment(load.eCode));
  if (!importedLoads.length) {
    throw new Error('Every load in this list goes to or from Mexico or uses equipment we skip (INT/oversized), so nothing was imported. Existing loads were not deleted.');
  }
  // RXO's van, flatbed, reefer and hazmat lists are uploaded separately: a full-list import only
  // replaces existing loads in the equipment categories the file contains. Loads of other
  // equipment stay, and their Landstar postings are never dropped.
  const equipmentScope = !additive && isRxoCustomer(customer)
    ? new Set(importedLoads.map(load => getRxoEquipmentListCategory(load)))
    : null;
  const loadKey = load => normalizeLoadId(getBaseLoadId(load));
  const importedById = new Map();
  let duplicateCount = 0;
  importedLoads.forEach(load => {
    const id = allowGeneratedIds ? getBaseLoadId(load) : getImportedLoadKey(load);
    if (!id) throw new Error('An imported load has no readable load number. Existing loads were not deleted.');
    const key = JSON.stringify([id, createLaneDayKey(load)]);
    if (importedById.has(key)) {
      duplicateCount += 1;
      return;
    }
    importedById.set(key, { ...load, id, sourceLoadId: id });
  });
  // The customer's own order number on a picture row (AMERI: "AMERI order 2555594"). Two rows on the
  // same lane and pickup day with different order numbers are two loads (Daniel 2026-12-14: AMERI's
  // list had two Colony -> Holiday City on 12/14, two York -> Fort Pierce on 12/17 and two York ->
  // Smyrna on 12/18; the second of each was skipped as a duplicate).
  const customerOrderOf = load => (String(load?.planningComment || '').match(/AMERI order\s*(\d{6,8})/i) || [])[1] || '';
  const laneDayOrders = new Map();
  const importedLaneDays = new Set();
  const matchedIds = new Set();
  const mergedLoads = [];
  let laneDayDuplicateCount = 0;
  for (const load of importedById.values()) {
    const laneDay = createLaneDayKey(load);
    const order = customerOrderOf(load);
    const seenOrders = laneDay ? laneDayOrders.get(laneDay) : null;
    const anotherOrder = Boolean(order) && Boolean(seenOrders) && !seenOrders.has(order) && !seenOrders.has('');
    if (laneDay) {
      if (!laneDayOrders.has(laneDay)) laneDayOrders.set(laneDay, new Set());
      laneDayOrders.get(laneDay).add(order);
    }
    if (laneDay && importedLaneDays.has(laneDay) && !anotherOrder) {
      laneDayDuplicateCount += 1;
      console.warn(`[import] skipped same-lane/pickup-day duplicate #${getBaseLoadId(load)}: ${load.origCity}, ${load.origSt} → ${load.destCity}, ${load.destSt} pickup ${load.pickupTime || load.puDate || ''}`);
      continue;
    }
    if (laneDay) importedLaneDays.add(laneDay);
    // By lane and day only a load not already taken by another row of this import (two loads on one
    // lane and day each keep their own, 12/14).
    const existing = existingLoads.find(order => loadKey(order) === loadKey(load) && !isNewDayForExistingLoad(order, load))
      || (allowGeneratedIds && existingLoads.find(order => laneDay && createLaneDayKey(order) === laneDay && !matchedIds.has(String(order.id))))
      || existingLoads.find(order => loadKey(order) === loadKey(load));
    // DAT import: a load imported another way with the same number or lane and day stays exactly as it is.
    if (keepOtherLoads && existing && !existing.fromDat) continue;
    const populatedFields = Object.fromEntries(Object.entries(load).filter(([, value]) =>
      value !== undefined && value !== null && String(value).trim() !== ''
    ));
    const merged = { ...existing, ...populatedFields, status: 'OPEN', tag: 'OPEN' };
    // On the customer's own list (not a DAT search): the list decides when it goes (wasOnCustomerList).
    if (!keepOtherLoads && !load.fromDat) merged.onCustomerList = true;
    // Back on the customer's list after it was taken off Landstar only because it dropped off an
    // earlier list (Daniel 2026-11-30: 142 RXO loads stayed off the board while still on the
    // lists): it is a live load again, so it posts again. A load marked Covered stays removed.
    const postedFields = ['landstarRemoval', 'landstarExportedAt', 'landstarPosting', 'landstarConfirmedAt', 'landstarLoadId', 'landstarOffBoardAt', 'landstarError'];
    if (existing?.landstarRemoval && !existing.landstarRemoval.reason) {
      postedFields.forEach(field => { delete merged[field]; });
    }
    // Covered earlier (dropped off a list) and back on it now (review 2026-11-30): it is a live load
    // again. Keeping coveredAt hid it from the next covered check, so when it dropped off again it
    // was deleted while its new posting stayed on Landstar. Its old posting was taken down: post again.
    if (existing?.coveredAt) {
      delete merged.coveredAt;
      if (!existing.landstarRemoval?.reason) postedFields.forEach(field => { delete merged[field]; });
    }
    // The same load number on a new pickup day while the old load stays as its own load (booked or
    // added by hand; review 2026-11-30): the new one must not take the old load's driver, truck,
    // offer, tracking or Landstar posting. (An old load the new day replaces hands them on, as before.)
    const oldLoadStays = existing && (existing.status === 'BOOKED' || existing.manualEntry);
    if (oldLoadStays && isNewDayForExistingLoad(existing, load)) {
      [...postedFields, 'driver', 'driverPhone', 'truck', 'trailer', 'carrier', 'carrierMc', 'pickupEta', 'pickupEtaAt', 'emptyLocation', 'offer',
        'landstarAssignment', 'landstarFreightBill', 'paramountTracking', 'driverEmails', 'trackingStage', 'trackingStartedAt', 'checkCalls',
        'bookedAt', 'coveredAt', 'needsCapacity', 'landstarComment', 'paperworkReceivedAt', 'paperworkDone', 'paperworkFiles', 'paperworkSince', 'paperworkSentAt', 'paperworkSaidSentAt']
        .forEach(field => { if (!(field in populatedFields)) delete merged[field]; });
    }
    if (existing && !isNewDayForExistingLoad(existing, load)) {
      ['rateInput', 'rateSource', 'carrier', 'driver', 'driverPhone', 'truck', 'trailer', 'pickupEta', 'pickupEtaAt', 'emptyLocation', 'notes', 'landstarComment', 'needsCapacity', 'commodity'].forEach(field => {
        if (String(existing[field] || '').trim()) merged[field] = existing[field];
      });
      // The load still carries a DAT rate but you have typed a rate for this lane since: use yours.
      if (load.rateSource === 'user-entered' && Number(load.rateInput) > 0 && isDatRateSource(existing.rateSource)) {
        merged.rateInput = load.rateInput;
        merged.rateSource = 'user-entered';
      }
      if (allowGeneratedIds && load.rateSource === 'dat-screenshot' && existing.rateSource !== 'user-entered'
        && Number(load.rateInput) > 0) {
        merged.rateInput = load.rateInput;
        merged.rateSource = load.rateSource;
      }
      merged.id = existing.id;
      merged.sourceLoadId = existing.sourceLoadId || getBaseLoadId(existing);
      matchedIds.add(String(existing.id));
    }
    const fixedLaneRate = getFixedLaneRate(customer, merged);
    if (fixedLaneRate && (!existing || existing.rateSource !== 'user-entered')) {
      merged.rateInput = fixedLaneRate;
      merged.rateSource = 'user-entered';
    }
    if (isCh593772Customer(customer) && load.rateSource === 'customer-bin') {
      merged.rateInput = load.rateInput;
      merged.rateSource = load.rateSource;
    }
    // Still on the list (same pickup day): it stays posted and OPEN (Daniel 2026-11-27); a new
    // load or a new pickup day starts unposted.
    if (!existing || isNewDayForExistingLoad(existing, load)) delete merged.landstarExportedAt;
    if (holdsRedScreenshotLoads(customer) && load.screenshotStatus === 'ON HOLD') {
      merged.status = 'ON HOLD';
      merged.tag = 'HOLD';
    }
    delete merged.screenshotStatus;
    // Pickup date already passed: the load goes (or stays) on ENT, new or re-imported.
    if (hasPastPickupDate(merged)) {
      merged.status = 'ENT';
      merged.tag = 'ENT';
    }
    if (existing?.status === 'OFFER' && !isNewDayForExistingLoad(existing, load)) {
      merged.status = 'OFFER';
      merged.tag = 'OFFER';
    }
    // A booked load stays booked when the customer's list is imported again.
    if (existing?.status === 'BOOKED' && !isNewDayForExistingLoad(existing, load)) {
      merged.status = 'BOOKED';
      merged.tag = 'BOOKED';
      merged.bookedAt = existing.bookedAt;
    }
    // Loads that stay whatever the list says (booked, being worked, hand-added) keep their id: a new
    // pickup day of the same load number gets its own id (-ALTA) instead of a second load with the
    // same id (review 2026-11-30).
    const reservedLoads = existingLoads.filter(order => additive || order.status === 'BOOKED' || order.manualEntry
      || (order.status === 'ENT'
      && Number.isFinite(Date.parse(order.landstarExportedAt))
      && now - Date.parse(order.landstarExportedAt) < exportedRetentionMsFor(customer)));
    mergedLoads.push(assignImportedLoadIdentity(merged, reservedLoads, mergedLoads));
  }
  const rawImportedIds = new Set(importedLoads.map(load => normalizeLoadId(getBaseLoadId(load))).filter(Boolean));
  const stillListedIds = new Set(keepLoadIds.map(id => normalizeLoadId(id)).filter(Boolean));
  const retained = existingLoads.filter(load => {
    if (matchedIds.has(String(load.id))) return false;
    if (keepOtherLoads && !load.fromDat) return true;
    if (stillListedIds.has(normalizeLoadId(getBaseLoadId(load)))) return true;
    // Booked loads are covered; keep them even when the customer drops them from the list.
    if (load.status === 'BOOKED') return true;
    // A load being worked (truck, driver, offer, assignment or tracking) that is genuinely
    // missing from the new list is kept too: it may be dispatched in Landstar before anyone
    // marks it BOOKED here. Same-lane duplicates of imported rows still consolidate.
    if (isLoadBeingWorked(load) && !rawImportedIds.has(normalizeLoadId(getBaseLoadId(load)))) return true;
    // Loads added by hand stay until you delete them.
    if (load.manualEntry || String(load.needsCapacity || '').trim()) return true;
    // Loads from the DAT search stay until DAT drops them (the DAT check takes them off).
    if (followsDatOnly(customer, load)) return true;
    // Loads from before the RXO van state rule was added are cleared out on the next import.
    if (isRxoSkippedVanLoad(customer, load)) return false;
    // Same for loads to or from Mexico imported before that rule.
    if (isMexicoLoad(load)) return false;
    if (isSkippableEquipment(load.eCode)) return false;
    // RXO separate lists: equipment categories not in this file are left alone.
    if (equipmentScope && !equipmentScope.has(getRxoEquipmentListCategory(load))) return true;
    const exportedAt = Date.parse(load.landstarExportedAt);
    // A full customer list is the truth: anything not on it is deleted (exported ENT loads
    // too; their rates stay in the rate history). Booked and hand-added loads stay (above),
    // and screenshot imports keep loads you moved to ENT by hand (never exported).
    // Covered loads (posted, then missing from a list) stay on ENT for 30 days, then go.
    const coveredAt = Date.parse(load.coveredAt);
    // Para (Daniel 2026-12-01: "take my old loads away from PARA"): a covered load leaves the
    // account at the next list once it is off Landstar (never posted, or its removal went through).
    if (load.status === 'ENT' && Number.isFinite(coveredAt) && isParaAccount(customer)) {
      return !isOffLandstar(load) || (Boolean(load.fromDat) && now - coveredAt < DAT_TWIN_SHIELD_MS);
    }
    if (load.status === 'ENT' && Number.isFinite(coveredAt)) return now - coveredAt < exportedRetentionMsFor(customer);
    if (!additive) return load.status === 'ENT' && !Number.isFinite(exportedAt) && keepManualEnt;
    // Screenshot imports also keep loads moved to ENT by hand (no export date).
    const retainedArchive = load.status === 'ENT' && (Number.isFinite(exportedAt)
      ? now - exportedAt < exportedRetentionMsFor(customer)
      : keepManualEnt);
    if (retainedArchive) return true;
    if (importedLaneDays.has(createLaneDayKey(load))) return false;
    return retainedArchive || (additive && !(load.status === 'ENT' && Number.isFinite(exportedAt)
      && now - exportedAt >= exportedRetentionMsFor(customer)));
  });
  // Posted loads missing from this (full) list: the upload bot removes their Landstar
  // postings. Each is handed over once, so its saved posting details are cleared here.
  // New rule (Daniel 2026-11-27): exported loads stay OPEN; a posted load that is missing from
  // the new list is covered, so it moves to ENT (instead of being deleted) and comes off
  // Landstar. R X O 2429200 - SNB gets two separate lists and Ivan's own postings: left alone.
  const coversLoads = reportDroppedPostings && accountKey(customer) !== 'RXO2429200SNB';
  const covered = coversLoads ? findCoveredLoads(customer, importedLoads, existingLoads, equipmentScope) : [];
  const coveredIds = new Set(covered.map(load => String(load.id)));
  const dropped = covered.filter(load => load.landstarPosting);
  const droppedPostings = dropped.map(load => ({ customer, loadId: String(load.id), posting: load.landstarPosting }));
  const coveredAt = new Date(now).toISOString();
  const loads = [
    ...mergedLoads,
    ...retained.filter(load => !coveredIds.has(String(load.id))),
    ...covered.map(load => {
      const { landstarPosting, ...rest } = load;
      return { ...rest, status: 'ENT', tag: 'ENT', coveredAt, landstarExportedAt: rest.landstarExportedAt || coveredAt };
    })
  ];
  return {
    loads, additive, processedLoads: mergedLoads, droppedPostings, coveredCount: covered.length, skippedRxoVanCount, skippedMexicoCount, skippedEquipmentCount,
    laneDayDuplicateCount, equipmentScope,
    usesScreenshotStatus: holdsRedScreenshotLoads(customer)
      && importedLoads.some(load => ['ON HOLD', 'OPEN'].includes(load.screenshotStatus)),
    duplicateCount,
    removedCount: existingLoads.filter(load => !matchedIds.has(String(load.id)) && !retained.includes(load)).length
  };
}

function isNewDayForExistingLoad(existingLoad, importedLoad) {
  const existingKey = createLaneDayKey(existingLoad);
  const importedKey = createLaneDayKey(importedLoad);
  return Boolean(existingKey && importedKey && existingKey !== importedKey);
}

function toAlphabeticalSuffix(index) {
  let value = Number(index);
  let suffix = '';
  while (value >= 0) {
    suffix = String.fromCharCode(65 + (value % 26)) + suffix;
    value = Math.floor(value / 26) - 1;
  }
  return suffix;
}

function getBaseLoadId(order) {
  return String(order?.sourceLoadId || order?.id || '').trim().replace(/-ALT[A-Z]+$/i, '');
}

// Returns true when the load's pickup date is before today (past-dated imports become ENT).
// A pickup window over several days counts by its last day, so it stays open until then.
function hasPastPickupDate(load) {
  const text = String(load?.pickupTime || load?.puDate || '');
  const match = [...text.matchAll(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/g)].pop();
  if (!match) return false;
  const year = match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]);
  const pickup = new Date(year, Number(match[1]) - 1, Number(match[2]));
  if (Number.isNaN(pickup.getTime())) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return pickup < today;
}

function assignImportedLoadIdentity(importedLoad, existingLoads, stagedLoads) {
  const fallbackId = String(importedLoad?.id || '').trim();
  const baseId = getBaseLoadId(importedLoad) || fallbackId;
  if (!baseId) return importedLoad;

  const normalizedLoad = {
    ...importedLoad,
    sourceLoadId: baseId
  };
  const relatedLoads = [...existingLoads, ...stagedLoads].filter(load => getBaseLoadId(load) === baseId);
  const sameLaneDayLoad = relatedLoads.find(load => !isNewDayForExistingLoad(load, normalizedLoad));
  if (sameLaneDayLoad) {
    return { ...normalizedLoad, id: String(sameLaneDayLoad.id) };
  }

  const usedIds = new Set([...existingLoads, ...stagedLoads].map(load => String(load.id)));
  if (!usedIds.has(baseId)) return { ...normalizedLoad, id: baseId };

  let variantIndex = 0;
  let variantId = `${baseId}-ALT${toAlphabeticalSuffix(variantIndex)}`;
  while (usedIds.has(variantId)) {
    variantIndex += 1;
    variantId = `${baseId}-ALT${toAlphabeticalSuffix(variantIndex)}`;
  }
  return { ...normalizedLoad, id: variantId };
}

const isDatRateSource = source => /^dat/i.test(String(source || ''));

// An import takes a minute or two (DAT rates, Google miles) and merges with the loads as they were
// when it started. Anything typed on a load meanwhile (Daniel 2026-11-30: "when I put an offer
// it's deleting the driver's information") is put back: driver details and the offer, and an
// OFFER or BOOKED status the import would turn back to OPEN.
const WORKED_FIELDS = ['driver', 'driverPhone', 'truck', 'trailer', 'pickupEta', 'pickupEtaAt', 'emptyLocation', 'offer', 'carrierName', 'carrierMc', 'capacityType'];
function keepNewerDriverInfo(finalLoads, currentLoads) {
  const current = new Map((currentLoads || []).map(load => [String(load?.id), load]));
  return (finalLoads || []).map(load => {
    const now = current.get(String(load?.id));
    if (!now || now === load) return load;
    let next = load;
    for (const field of WORKED_FIELDS) {
      const value = now[field];
      const filled = value && (typeof value === 'object' || String(value).trim());
      if (filled && JSON.stringify(value) !== JSON.stringify(load[field])) next = { ...next, [field]: value };
    }
    // Written by the bots while the import ran (review 2026-11-30): tracking-email marks and the
    // freight bill always; a removal mark when the load is covered (ENT), so it is not posted again.
    // Posting links are relinked by the board check (boardPostings.js).
    for (const field of ['paramountTracking', 'driverEmails', 'landstarFreightBill']) {
      if (now[field] && !next[field]) next = { ...next, [field]: now[field] };
    }
    if (now.landstarRemoval && !next.landstarRemoval && String(next.status || '').toUpperCase() === 'ENT') next = { ...next, landstarRemoval: now.landstarRemoval };
    const status = String(now.status || '').toUpperCase();
    if (['OFFER', 'BOOKED'].includes(status) && String(next.status || '').toUpperCase() !== status) {
      next = { ...next, status: now.status, tag: now.tag || now.status, ...(now.bookedAt ? { bookedAt: now.bookedAt } : {}) };
    }
    return next;
  });
}

export {
  keepNewerDriverInfo,
  exportedLoadRetentionMs,
  exportedRetentionMsFor,
  isLoadBeingWorked,
  findDroppedPostings,
  isSkippableEquipment,
  getEquipmentListCategory,
  getRxoEquipmentListCategory,
  getLandstarCommodity,
  isHazmatLoad,
  isBlockedHazmatOrigin,
  isTankerLoad,
  rxoSkippedVanOriginStates,
  vanEquipmentCodes,
  isRxoSkippedVanLoad,
  isMexicoPlace,
  isMexicoLoad,
  importStatusPreservationCustomers,
  preservesImportedLoadStatus,
  normalizeLoadId,
  createLaneDayKey,
  getImportedLoadKey,
  replaceImportedCustomerLoads,
  isNewDayForExistingLoad,
  toAlphabeticalSuffix,
  getBaseLoadId,
  hasPastPickupDate,
  assignImportedLoadIdentity,
  isDatRateSource
};
