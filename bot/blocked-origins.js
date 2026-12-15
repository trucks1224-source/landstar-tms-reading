// Places hazmat loads must never be posted from (Daniel 2026-12-15, after Landstar's ESM agency wrote about an
// SNB posting New Philadelphia, OH -> Macon, GA: "We cannot post New Philadelphia hazmat loads. Please make sure
// no agent is posting loads out at this location"). Every agent's export goes through the rate check, which
// takes such rows out of the file (bot/rate-check.js); the TMS leaves them out of the export too
// (src/app/importRules.js isBlockedHazmatOrigin, the same list).
const BLOCKED_HAZMAT_ORIGINS = [{ city: 'NEW PHILADELPHIA', state: 'OH', zips: ['44663'] }];

const cityKey = value => String(value || '').toUpperCase().replace(/\bNEW\s*PHILA\b\.?/, 'NEW PHILADELPHIA').replace(/[^A-Z]/g, '');

// A row of an export file (rate-check.js readLoads) or a load: { originCity, originState, originZip, hazmat }.
function isBlockedHazmatOrigin({ originCity, originState, originZip, hazmat }) {
  if (!hazmat) return false;
  const zip = String(originZip || '').trim().slice(0, 5);
  return BLOCKED_HAZMAT_ORIGINS.some(place => place.zips.includes(zip)
    || (cityKey(originCity) === cityKey(place.city) && (!originState || String(originState).trim().toUpperCase() === place.state)));
}

module.exports = { BLOCKED_HAZMAT_ORIGINS, isBlockedHazmatOrigin };
