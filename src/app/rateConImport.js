// 📄 Load from a rate confirmation (Daniel 2026-12-17: "AMERI already sent me the tender, I'm pre-booked but I've
// got to find the capacity"). The PDF (or a picture of it) goes to the AI reader (api/_lib/readScreenshot.js) with
// the words below; the one load it reads becomes a TMS load marked Needs capacity, at the rate on the
// confirmation (the customer's contract rate), added to the account without removing anything. He checks it and
// exports it himself. Tested in rateConImport.test.js.
import { aiRowToLoad } from '../lib/aiScreenshot.js';

export const RATE_CON_INSTRUCTIONS = [
  "This is ONE load's rate confirmation (load/tender confirmation) from the customer, not a list.",
  'Return exactly one load.',
  'loadId: the customer\'s order / load number (for Ameri-Co: "Order", the number at the top right), not the BOL or a PO.',
  'Origin: the first pickup stop (PU). Destination: the last delivery stop (SO / consignee). Copy city, state or',
  'province code and ZIP or postal code exactly (a Canadian postal code like N3P 0A1 stays as written).',
  'Pickup and delivery: the stop dates and times; when only one time is shown, use it for both From and To.',
  'equipment: the trailer type as written. weight: pounds. miles: as written.',
  'rate: the total carrier pay in dollars (all-in, with fuel).',
  'notes: commodity, BOL, pickup and delivery company names, and every reference number (BM, CR, PO, TN...), short.'
].join(' ');

export const RATE_CON_FILE_TYPES = 'application/pdf,image/*';
export const isRateConFile = file => /^application\/pdf$|^image\//.test(String(file?.type || '')) || /\.pdf$/i.test(String(file?.name || ''));

// The trailer as the TMS codes it (AMERI vans are V, reefers R, flatbeds F).
export function rateConEquipment(text) {
  const value = String(text || '').toUpperCase();
  if (/REEF|\bR\b|TEMP/.test(value)) return 'R';
  if (/FLAT|STEP|\bF\b|\bFD\b|CONEST/.test(value)) return 'F';
  if (/VAN|DRY|\bV\b/.test(value)) return 'V';
  return 'V';
}

// AI reader answer -> { load } or { error }. One load only: a confirmation is one tender.
export function rateConToLoad(result, { now = Date.now() } = {}) {
  const rows = Array.isArray(result?.loads) ? result.loads : [];
  if (!rows.length) return { error: 'The AI found no load on the rate confirmation. Nothing was added.' };
  const row = rows[0];
  const load = aiRowToLoad(row, { now, holdsOnHold: false });
  if (/^IMG-/.test(load.id)) return { error: 'The rate confirmation has no readable order number. Nothing was added; add it with ＋ Add Load.' };
  const note = String(load.planningComment || '').trim();
  // One time for the stop ("12/28/2026 0700"), as the other AMERI loads have it, not "0700 - same 0700".
  const single = (from, to) => (String(from || '').trim() && String(from).trim() === String(to || '').trim() ? String(from).trim() : '');
  const pickupOne = single(row.pickupFrom, row.pickupTo);
  const deliveryOne = single(row.deliveryFrom, row.deliveryTo);
  return {
    load: {
      ...load,
      ...(pickupOne ? { pickupTime: pickupOne } : {}),
      ...(deliveryOne ? { deliveryTime: deliveryOne } : {}),
      eCode: rateConEquipment(row.equipment),
      status: 'OPEN',
      tag: 'OPEN',
      // Pre-booked with the customer; a truck is still needed (kept through the 7 PM reset, refreshed on the board).
      needsCapacity: 'true',
      // Like a load typed by hand: a later list import for this account never takes it off.
      manualEntry: true,
      rateConAt: new Date(now).toISOString(),
      planningComment: `From rate confirmation (pre-booked)${note ? `; ${note}` : ''}`,
      ...(rows.length > 1 ? { notes: `${load.notes ? `${load.notes} ` : ''}The confirmation showed ${rows.length} loads; only the first was added.`.trim() } : {})
    }
  };
}
