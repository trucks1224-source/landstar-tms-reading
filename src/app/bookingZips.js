// Book Load needs the load's ZIPs to send its truck to the bot (botQueues.jsx buildAssignRequest). Loads from CH Offers
// (Navisphere) come in with city names only (Daniel 2026-12-16: #CH-PerhamMNVanBurenTownship was booked in the TMS but the
// driver was never put on it on Landstar). The missing ZIPs are filled from the city and state with the export's own lookup.
import { makeCityStateLookup } from './cityZipLookup.js';

const missing = load => !String(load?.origZip || '').trim() || !String(load?.destZip || '').trim();

// -> the load with its ZIPs (unchanged when nothing was missing or nothing was found).
export function withZipsFromCities(load, zipData) {
  if (!missing(load) || !zipData) return load;
  const lookup = makeCityStateLookup(zipData);
  const next = { ...load };
  if (!String(next.origZip || '').trim() && next.origCity && next.origSt) next.origZip = lookup(next.origCity, next.origSt)?.zip || '';
  if (!String(next.destZip || '').trim() && next.destCity && next.destSt) next.destZip = lookup(next.destCity, next.destSt)?.zip || '';
  return next;
}

export async function fillBookingZips(load) {
  if (!missing(load)) return load;
  try {
    const module = await import('../lib/zipcodesLite.js');
    return withZipsFromCities(load, module.default || module);
  } catch {
    return load;
  }
}

// A booking the TMS could not send for want of ZIPs (its note says so), booked in the last 3 days: sent again once the
// ZIPs are found (the load already booked before this fix included).
export const MISSING_POSTING_NOTE = 'Landstar: not assigned automatically - Saved posting details are missing';
export function needsBookingRetry(load, now = Date.now()) {
  const at = Date.parse(load?.bookedAt || '');
  return String(load?.status || '').toUpperCase() === 'BOOKED' && Number.isFinite(at) && now - at < 3 * 24 * 60 * 60 * 1000
    && String(load?.notes || '').includes(MISSING_POSTING_NOTE);
}
