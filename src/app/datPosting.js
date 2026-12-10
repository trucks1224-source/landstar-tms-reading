// Moved out of App.jsx (Daniel 2026-11-27: splitting the TMS's main file). App.jsx imports
// everything here, so it is used exactly as before.
import { splitScheduleRange } from '../lib/trackingEmails.js';
import { isTeamLoad, getLandstarEquipmentCode } from './equipment.js';
import { isAmeriCustomer } from './laneRates.js';
import { parseWeightPounds } from './screenshotParsers.js';
import { isHazmatLoad } from './importRules.js';
import { toExcelDateTime } from './dates.js';
import { getRxoAtzDatVanDiscount } from './loadCards.js';
import { rateNumber } from '../lib/rateText.js';
import { restoreZipZero } from '../lib/usZip.js';

// ==========================================
// DAT LOAD BOARD POSTING
// ==========================================
// The local TMS server posts to DAT and reposts every load every 5 minutes (new posting,
// then the old one deleted, so its age starts over)
// (api/_lib/datPosting.js). Pickup times on the list are the shipper's local time; the
// state picks the time zone (most of a state's area; Eastern when not listed).
const datStateTimezones = {
  AL: 'America/Chicago', AR: 'America/Chicago', IA: 'America/Chicago', IL: 'America/Chicago', KS: 'America/Chicago',
  LA: 'America/Chicago', MN: 'America/Chicago', MO: 'America/Chicago', MS: 'America/Chicago', ND: 'America/Chicago',
  NE: 'America/Chicago', OK: 'America/Chicago', SD: 'America/Chicago', TN: 'America/Chicago', TX: 'America/Chicago',
  WI: 'America/Chicago', MB: 'America/Winnipeg',
  CO: 'America/Denver', MT: 'America/Denver', NM: 'America/Denver', UT: 'America/Denver', WY: 'America/Denver',
  ID: 'America/Boise', AB: 'America/Edmonton', AZ: 'America/Phoenix',
  CA: 'America/Los_Angeles', NV: 'America/Los_Angeles', OR: 'America/Los_Angeles', WA: 'America/Los_Angeles',
  BC: 'America/Vancouver'
};

// Excel serial date (wall-clock time) in an IANA time zone -> ISO instant.
function excelSerialToZonedIso(serial, timeZone) {
  const wall = Math.round(serial * 86400000) + Date.UTC(1899, 11, 30);
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
    }).formatToParts(new Date(wall)).map(part => [part.type, part.value]));
    const shown = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute));
    return new Date(wall - (shown - wall)).toISOString();
  } catch {
    return new Date(wall).toISOString();
  }
}

// TMS equipment -> DAT equipment type and trailer length. Straight trucks and other
// equipment DAT has no plain type for are not posted.
// DAT shows only the pickup DATE, read in Pacific time, and pastes freight.pickupHours /
// dropOffHours (70 characters) on the load as they are (DAT support, 2026-12-08). So the TMS sends
// each date at 20:00 UTC (noon or 1 PM Pacific: the same calendar day) and the times as text.
const ZONE_LABELS = {
  'America/New_York': 'ET', 'America/Chicago': 'CT', 'America/Winnipeg': 'CT', 'America/Denver': 'MT', 'America/Boise': 'MT',
  'America/Edmonton': 'MT', 'America/Phoenix': 'MT', 'America/Los_Angeles': 'PT', 'America/Vancouver': 'PT'
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Excel serial (wall time, no zone) -> { date: 'YYYY-MM-DD', month, day, minutes }.
function serialParts(serial) {
  const wall = new Date(Math.round(serial * 1440) * 60000 + Date.UTC(1899, 11, 30));
  return {
    date: wall.toISOString().slice(0, 10), month: wall.getUTCMonth(), day: wall.getUTCDate(),
    minutes: wall.getUTCHours() * 60 + wall.getUTCMinutes()
  };
}
const clock = minutes => {
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  return `${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, '0')}` : ''}${hour < 12 ? 'am' : 'pm'}`;
};

// "Dec 9 @ 12pm MT", "Dec 12 @ 8am-12pm MT", "Dec 9 @ any time", "Dec 9 8am - Dec 10 4pm CT".
function datHoursText(fromSerial, thruSerial, timeZone) {
  const from = serialParts(fromSerial);
  const thru = serialParts(Math.max(thruSerial, fromSerial));
  const zone = ZONE_LABELS[timeZone] ? ` ${ZONE_LABELS[timeZone]}` : '';
  const day = parts => `${MONTHS[parts.month]} ${parts.day}`;
  let text;
  if (from.date !== thru.date) text = `${day(from)} ${clock(from.minutes)} - ${day(thru)} ${clock(thru.minutes)}${zone}`;
  else if (from.minutes === 0 && thru.minutes >= 23 * 60 + 59) text = `${day(from)} @ any time`;
  else if (from.minutes === thru.minutes) text = `${day(from)} @ ${clock(from.minutes)}${zone}`;
  else text = `${day(from)} @ ${clock(from.minutes)}-${clock(thru.minutes)}${zone}`;
  return text.slice(0, 70);
}
const datDate = serial => `${serialParts(serial).date}T20:00:00.000Z`;

// The reference DAT shows carriers (8 letters/digits). Loads added by hand have ids like "1", "85"
// or "MANUAL-1796666401805-…" (Daniel 2026-12-08: those showed on DAT as 1, 85, MANUAL17): they get
// the AMERI style instead, pickup day + origin + destination, e.g. "1208VANL" (Vancouver -> Lovell).
function datReferenceFor(ord, fromSerial) {
  const raw = String(ord.id || '').replace(/[^A-Za-z0-9]/g, '');
  const odd = ord.manualEntry || /^MANUAL/i.test(String(ord.id || '')) || /^\d{1,4}$/.test(raw);
  if (!odd && raw) return raw.slice(0, 8);
  const day = serialParts(fromSerial).date.slice(5).replace('-', '');
  const letters = value => String(value || '').toUpperCase().replace(/[^A-Z]/g, '');
  return `${day}${letters(ord.origCity).slice(0, 3)}${letters(ord.destCity).slice(0, 1)}`.slice(0, 8);
}

function getDatEquipment(eCode) {
  const raw = String(eCode || '').trim().toUpperCase().replace(/\s/g, '');
  if (raw === 'VR' || raw === 'V,R') return { equipmentType: 'VR', lengthFeet: 53 };
  // DAT's own codes (Daniel 2026-12-09): van or flatbed, flatbed with tarps, flatbed or step deck.
  if (raw === 'VF') return { equipmentType: 'VF', lengthFeet: 53 };
  if (raw === 'FT' || raw === 'FD') return { equipmentType: raw, lengthFeet: 48 };
  const code = getLandstarEquipmentCode(eCode);
  const length = Number(code.match(/^(\d{2})/)?.[1]) || 0;
  if (['VAN', '24VN', '28VN', '48VN', '53VN'].includes(code)) return { equipmentType: 'V', lengthFeet: length || 53 };
  if (code === 'REFR') return { equipmentType: 'R', lengthFeet: 53 };
  if (['FLAT', '48FL', '53FL', 'FH', 'FLCS'].includes(code)) return { equipmentType: 'F', lengthFeet: length || 48 };
  if (['STEP', '53SD', 'SD'].includes(code)) return { equipmentType: 'SD', lengthFeet: length || 48 };
  return null;
}

// Builds what the local server sends to DAT for one load: { posting } or { error }.
// The posted rate is the load's rate (like the Landstar Carrier Amt); AMERI 18347- ATZ
// posts with no rate, the same as its $0 Carrier Amt.
// AMERI loads picking up in York, PA are not brokerable: Landstar only, never DAT
// (Daniel 2026-12-08: "leave those just for Landstar").
const isLandstarOnlyLoad = (customer, ord) => isAmeriCustomer(customer)
  && String(ord?.origCity || '').trim().toUpperCase() === 'YORK' && String(ord?.origSt || '').trim().toUpperCase() === 'PA';

function buildDatPosting(customer, ord) {
  if (isLandstarOnlyLoad(customer, ord)) return { error: 'York, PA AMERI loads are not brokerable: they stay on Landstar only, not DAT' };
  const equipment = getDatEquipment(ord.eCode);
  if (!equipment) return { error: `DAT posting needs van, reefer, flatbed or step deck equipment (this load is "${ord.eCode || 'blank'}")` };
  const puParts = splitScheduleRange(ord.pickupTime);
  const from = toExcelDateTime(puParts[0]);
  const thru = toExcelDateTime(puParts[1] || puParts[0], puParts[0]);
  if (from === null || thru === null) return { error: 'pickup date/time' };
  const timeZone = datStateTimezones[String(ord.origSt || '').trim().toUpperCase()] || 'America/New_York';
  const quotedRate = rateNumber(ord.rateInput);
  const rate = quotedRate - getRxoAtzDatVanDiscount(customer, ord, quotedRate);
  const flags = [isHazmatLoad(ord) && 'HAZMAT', isTeamLoad(ord) && 'TEAM REQUIRED'].filter(Boolean);
  // The DAT Comment typed on the load card (Daniel 2026-12-08: "a comment box so I can put comments on DAT").
  const datComment = String(ord.datComment || '').replace(/\s+/g, ' ').trim().slice(0, 70);
  const comments = [flags.join(' - '), datComment].filter(Boolean);
  return { posting: {
    customer: String(customer || ''),
    referenceId: String(ord.id || ''),
    datReferenceId: datReferenceFor(ord, from),
    origin: { city: ord.origCity, state: ord.origSt, zip: restoreZipZero(ord.origZip, ord.origSt) },
    destination: { city: ord.destCity, state: ord.destSt, zip: restoreZipZero(ord.destZip, ord.destSt) },
    ...equipment,
    weightPounds: parseWeightPounds(ord.weight) || 0,
    earliestAvailabilityWhen: excelSerialToZonedIso(from, timeZone),
    latestAvailabilityWhen: excelSerialToZonedIso(Math.max(thru, from), timeZone),
    // What DAT shows: the pickup dates (as Pacific reads them) and the hours as text.
    datEarliestWhen: datDate(from),
    datLatestWhen: datDate(Math.max(thru, from)),
    pickupHours: datHoursText(from, thru, timeZone),
    ...(() => {
      const dlParts = splitScheduleRange(ord.deliveryTime);
      const dlFrom = toExcelDateTime(dlParts[0]);
      const dlThru = toExcelDateTime(dlParts[1] || dlParts[0], dlParts[0]);
      if (dlFrom === null || dlThru === null) return {};
      const dlZone = datStateTimezones[String(ord.destSt || '').trim().toUpperCase()] || 'America/New_York';
      return { dropOffHours: datHoursText(dlFrom, dlThru, dlZone) };
    })(),
    rateUsd: isAmeriCustomer(customer) || !(rate > 0) ? 0 : Math.round(rate),
    comments
  } };
}

export {
  isLandstarOnlyLoad,
  datReferenceFor,
  datHoursText,
  datStateTimezones,
  excelSerialToZonedIso,
  getDatEquipment,
  buildDatPosting
};
