// Import checks (Daniel 2026-12-05: Para load #2294588 came in from a picture as 225 lbs, and it was
// only noticed when Assign Capacity failed). What a load would be refused for at export, or what
// looks misread, is shown the moment a list comes in: a CHECK badge on the load, a line on the open
// load, and a note after the import. The rules follow the export (App.jsx exportToLandstar), so a
// load these checks pass is not refused for these reasons there:
//   - a delivery at the very same time as the pickup is fine (the export moves it later), only a
//     delivery that starts BEFORE the pickup is refused;
//   - UPS loads always post at 42,000 lbs, so their weight is not checked;
//   - CH 593772 may post without miles.
// Covered (ENT) loads are not checked.
import { splitScheduleRange, normalizeCustomerName } from './trackingEmails.js';
import { toExcelDateTime } from '../app/dates.js';
import { parseWeightPounds, normalizeMilesValue } from '../app/screenshotParsers.js';
import { getLandstarEquipmentCode } from '../app/equipment.js';
import { isUpsAccount } from '../app/upsRules.js';
import { isCh593772Customer } from '../app/customers.js';

export const LOW_WEIGHT_POUNDS = 1000;

const hasPostalCode = value => {
  const text = String(value ?? '').trim().toUpperCase();
  return /^\d{5}(?:-\d{4})?$/.test(text) || /^[A-Z]\d[A-Z] ?\d[A-Z]\d$/.test(text);
};

function placeProblems(city, state, zip, label) {
  if (hasPostalCode(zip)) return [];
  if (!String(city ?? '').trim()) return [`${label} city missing`];
  if (!String(state ?? '').trim()) return [`${label} state missing`];
  return [];
}

function findProblems(load, customer) {
  const problems = [];
  const ups = isUpsAccount(normalizeCustomerName(customer));
  if (!ups) {
    const pounds = parseWeightPounds(load.weight);
    if (!pounds) problems.push('weight missing');
    else if (pounds < LOW_WEIGHT_POUNDS) problems.push(`weight ${pounds.toLocaleString('en-US')} lbs looks too low`);
  }
  const pickup = splitScheduleRange(load.pickupTime);
  const delivery = splitScheduleRange(load.deliveryTime);
  const pickupFrom = toExcelDateTime(pickup[0]);
  const deliveryFrom = toExcelDateTime(delivery[0]);
  if (pickupFrom === null) problems.push('pickup date/time can\'t be read');
  if (deliveryFrom === null) problems.push('delivery date/time can\'t be read');
  if (!ups && pickupFrom !== null && deliveryFrom !== null && deliveryFrom < pickupFrom) problems.push('delivery starts before pickup');
  problems.push(...placeProblems(load.origCity, load.origSt, load.origZip, 'pickup'));
  problems.push(...placeProblems(load.destCity, load.destSt, load.destZip, 'delivery'));
  if (!isCh593772Customer(customer) && !(Number(normalizeMilesValue(load.miles)) > 0)) problems.push('miles missing');
  if (!getLandstarEquipmentCode(load.eCode)) problems.push('equipment not recognized');
  return problems;
}

// Loads are replaced, never changed in place, so each load's answer is kept until it changes
// (the load cards ask on every redraw).
const cache = new WeakMap();

// The problems with one load, in plain words; [] when it looks fine.
export function getLoadProblems(load, customer = '') {
  if (!load || typeof load !== 'object') return [];
  if (String(load.status || '').toUpperCase() === 'ENT') return [];
  const cached = cache.get(load);
  if (cached && cached.customer === customer) return cached.problems;
  const problems = findProblems(load, customer);
  cache.set(load, { customer, problems });
  return problems;
}

// The note after an import: the loads that need a check, at most `limit` listed by name.
export function describeImportProblems(customer, loads, limit = 5) {
  const flagged = (loads || [])
    .map(load => ({ load, problems: getLoadProblems(load, customer) }))
    .filter(item => item.problems.length);
  if (!flagged.length) return '';
  const lines = flagged.slice(0, limit).map(({ load, problems }) => {
    const lane = [load.origCity, load.destCity].filter(Boolean).join(' → ');
    return `• #${load.id}${lane ? ` ${lane}` : ''}: ${problems.join(', ')}`;
  });
  const more = flagged.length > limit ? `\n…and ${flagged.length - limit} more (each has a ⚠ CHECK badge)` : '';
  return `⚠ ${flagged.length} imported load${flagged.length === 1 ? '' : 's'} in ${customer} need${flagged.length === 1 ? 's' : ''} a check before export:\n${lines.join('\n')}${more}`;
}
