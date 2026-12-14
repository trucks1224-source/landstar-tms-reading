// 🚨 Tracking problems (Daniel 2026-12-11: "We need to get better at in the tracking section" -> "All").
// Every booked load is checked for what keeps its tracking from working, and the problem loads are
// listed at the top of Booked Loads, worst first, each with the one thing to do about it.
// Tested in trackingBoard.test.js.
import { trackingGapReason } from './trackingGaps.js';
import { isTeammateList } from '../lib/teamAdmin.js';
import { getTrackingEmailBroker, parseScheduleStart } from '../lib/trackingEmails.js';

const HOUR = 3600000;
// A truck on the road with no GPS ping for this long is "lost".
export const NO_PING_HOURS = 4;
// Delivered this long with no POD in.
export const POD_LATE_HOURS = 24;
// A load Clarity stopped answering for while the other loads were still read, this long behind them.
export const STALE_READ_HOURS = 2;
// Delivered loads with no POD recorded are offered for clearing after this many days.
export const OLD_DELIVERED_DAYS = 7;
const timeOf = value => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : Date.parse(value));

const lastDate = text => {
  const dates = [...String(text || '').matchAll(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/g)];
  if (!dates.length) return null;
  const [, m, d, y] = dates[dates.length - 1];
  return new Date(y.length === 2 ? 2000 + Number(y) : Number(y), Number(m) - 1, Number(d), 23, 59).getTime();
};

// -> [{ level: 'red'|'amber', text, fix }]  fix: 'resendLink' | 'orderNumber' | 'open' (just open the load)
// latestRead: when Clarity was last read for any of the loads (trackingProblems works it out).
export function trackingIssues(customer, load, now = Date.now(), { latestRead = null } = {}) {
  if (!load || String(load.status || '').toUpperCase() !== 'BOOKED') return [];
  const issues = [];
  const tracking = load.paramountTracking || {};
  const stage = load.trackingStage || 'Booked';
  const broker = getTrackingEmailBroker(customer);
  const id = String(load.id || '');
  const gap = trackingGapReason(load, now);
  if (gap) issues.push({ level: 'red', text: `Not tracked: ${gap}`, fix: 'open' });
  // The customer's email thread is found by the order number.
  if (broker === 'paramount' && !/^\d{4,}$/.test(id)) {
    issues.push({ level: 'red', text: 'No Paramount order # on this load, so no tracking email can reach Paramount. Type the order # in its Order # box.', fix: 'orderNumber' });
  }
  if (broker === 'ntg' && !String(load.datReference || '').trim() && !/^\d{6,}$/.test(id)) {
    issues.push({ level: 'red', text: "No NTG load # on this load, so NTG's rate confirmation can't be found. Type NTG's load # in its Order # box.", fix: 'orderNumber' });
  }
  // Any later update that went out (arrived, left, daily...) carries the live tracking link too (12/12:
  // Coolmore #66061168 had 3 sent and still showed this).
  const laterSent = Object.entries(tracking.emails || {}).some(([kind, item]) => kind !== 'initial' && item?.at && !item.skipped);
  if (broker && tracking.emails?.initial?.skipped && !laterSent && stage !== 'Delivered') {
    issues.push({ level: 'amber', text: 'The tracking link was never sent to the customer (skipped).', fix: 'resendLink' });
  }
  if (['At Pickup', 'Loaded', 'At Delivery'].includes(stage) && tracking.freightBill) {
    const ping = Date.parse(tracking.lastLocationAt);
    if (!Number.isFinite(ping) || now - ping > NO_PING_HOURS * HOUR) {
      const hours = Number.isFinite(ping) ? Math.floor((now - ping) / HOUR) : null;
      issues.push({ level: 'amber', text: hours === null ? 'No GPS location from the truck yet.' : `No GPS location for ${hours} hours. Call the driver.`, fix: 'open' });
    }
  }
  // Clarity found this load before and no longer does, while the other loads are still read (12/14:
  // RXO Flat #24953230, picking up that day, had no reading for 3 days and nothing said so: the bot's
  // "no freight bill with this truck" answer was dropped). Usually the truck came off the freight bill.
  const read = timeOf(tracking.checkedAt);
  const pickupAt = parseScheduleStart(load.pickupTime);
  if (tracking.freightBill && stage !== 'Delivered' && Number.isFinite(latestRead) && Number.isFinite(read)
    && latestRead - read > STALE_READ_HOURS * HOUR && (!Number.isFinite(pickupAt) || pickupAt - now < 24 * HOUR)) {
    const hours = Math.floor((now - read) / HOUR);
    const age = hours >= 48 ? `${Math.floor(hours / 24)} days` : `${hours} hours`;
    issues.push({ level: 'red', text: `Clarity has not shown this load for ${age} (freight bill ${tracking.freightBill}${load.truck ? `, truck ${load.truck}` : ''}). The truck may be off the freight bill. Call the driver.`, fix: 'open' });
  }
  const deliveryEnd = lastDate(load.deliveryTime);
  if (stage !== 'Delivered' && Number.isFinite(deliveryEnd) && now > deliveryEnd) {
    issues.push({ level: 'red', text: `Delivery date passed and the load is still "${stage}". Confirm with the driver.`, fix: 'open' });
  }
  if (stage === 'Delivered' && !load.paperworkReceivedAt && !load.paperworkDone) {
    const at = Date.parse(tracking.deliveryConfirmedAt || tracking.deliveredAt);
    if (Number.isFinite(at) && now - at > POD_LATE_HOURS * HOUR) issues.push({ level: 'amber', text: `Delivered ${Math.floor((now - at) / HOUR)} hours ago and no POD yet.`, fix: 'open' });
  }
  return issues;
}

// entries: [{ customer, load }] -> problem loads, red first, then by pickup.
// Only his own loads (Daniel 2026-12-11: "I only want to see my tracking"): teammates' own lists (Ivan's
// SNB accounts; AHP's and HJK's from 12/14) are left out.
export const isTeammateAccount = isTeammateList;

// Tracking emails waiting for Send whose load has no card on Booked loads (completed, moved back to
// OPEN, or not booked here). Daniel 2026-12-14: "it says one tracking email to send but there's nothing
// I see": the button counted them, but an email only showed on its own load's card. Carrier offers and
// AMERI 'still available?' emails have their own panel, so they are left out (the button leaves them out too).
export const OWN_PANEL_DRAFT_KINDS = ['carrierOffer', 'ameriAvailability'];
export function draftsWithoutCard(drafts, entries) {
  const shown = new Set((entries || []).map(({ customer, load }) => `${customer}|${load?.id}`));
  return (drafts || []).filter(draft => !OWN_PANEL_DRAFT_KINDS.includes(draft.kind) && !shown.has(`${draft.customer}|${draft.loadId}`));
}
// Delivered loads with no POD recorded, their delivery day more than OLD_DELIVERED_DAYS ago (12/14: ten
// of them from 12/02-12/10 sat on Ivan's list). For the "Clear old delivered loads" button.
export function oldDeliveredLoads(entries, now = Date.now()) {
  return (entries || []).filter(({ load }) => {
    if (!load || load.trackingStage !== 'Delivered' || load.paperworkReceivedAt || load.paperworkDone) return false;
    const end = lastDate(load.deliveryTime);
    return Number.isFinite(end) && now - end > OLD_DELIVERED_DAYS * 24 * HOUR;
  });
}
export function trackingProblems(entries, now = Date.now()) {
  const reads = (entries || []).map(({ load }) => timeOf(load?.paramountTracking?.checkedAt)).filter(Number.isFinite);
  const latestRead = reads.length ? Math.max(...reads) : null;
  return (entries || []).filter(({ customer }) => !isTeammateAccount(customer)).map(({ customer, load }) => ({ customer, load, issues: trackingIssues(customer, load, now, { latestRead }) }))
    .filter(item => item.issues.length)
    .sort((a, b) => Number(b.issues.some(i => i.level === 'red')) - Number(a.issues.some(i => i.level === 'red'))
      || (parseScheduleStart(a.load.pickupTime) ?? Infinity) - (parseScheduleStart(b.load.pickupTime) ?? Infinity));
}

// "Offer the tracking link again": the skipped mark comes off, so the next Clarity check drafts it.
export function offerTrackingLinkAgain(load) {
  const tracking = load?.paramountTracking || {};
  const { initial, ...emails } = tracking.emails || {};
  return { ...load, paramountTracking: { ...tracking, emails, linkOffers: (Number(tracking.linkOffers) || 0) + 1 } };
}
