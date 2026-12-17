// Moved out of App.jsx (Daniel 2026-11-27: splitting the TMS's main file). App.jsx imports
// everything here, so it is used exactly as before.
import automationPolicy from '../../bot/automation-policy.json';
import { hasLeftShipper } from '../lib/trackingEmails.js';

const MERCURYGATE_FROM = Date.parse('2026-11-06T16:55:00Z');

// The MercuryGate step due for a booked Paramount load, or ''.
// The number MercuryGate is searched by: the Landstar freight bill (from Clarity / the BCO email)
// or, right after booking, the Landstar load number from Assign Capacity (also a reference there).
function getMercuryGateSearchNumber(load, tracking = {}) {
  // A freight bill Clarity matched from another load of the same truck (another pickup city) is not this load's.
  const saved = String(tracking?.pickupCity || '').split(',')[0].trim().toLowerCase();
  const ours = String(load?.origCity || '').trim().toLowerCase();
  const billOk = !(saved && ours && saved !== ours);
  return String((billOk && tracking.freightBill) || (load.landstarAssignment?.ok ? load.landstarAssignment.landstarLoadId : '') || '');
}

function getDueMercuryGateStep(load, tracking = {}) {
  if (!automationPolicy.automaticDispatchEnabled) return '';
  if (load.status !== 'BOOKED' || !getMercuryGateSearchNumber(load, tracking)) return '';
  if (!(Date.parse(load.bookedAt) >= MERCURYGATE_FROM)) return '';
  const done = load.mercurygate || {};
  if (!done.booked) return 'booked';
  if (hasLeftShipper(tracking) && !done.pickedUp) return 'pickedUp';
  return '';
}

// ⏰ The load's pickup / delivery times against the customer's tender (Daniel 2026-12-17: "when there's a time discrepancy can
// you let me know, 90% of the time it goes with what the tender that we get from the customer"). tender: what the bot read on
// the rate confirmation (bot/mercurygate-job.js tenderTimes). -> [{ stop: 'Pickup' | 'Delivery', load: 'text', tender: 'text' }]
// Times within TENDER_TIME_SLACK_MINUTES count as the same (a tender's 08:01 against the load's 0800).
const TENDER_TIME_SLACK_MINUTES = 5;
const minutesOf = (date, time) => {
  const day = String(date || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  const clock = String(time || '').match(/^(\d{1,2}):?(\d{2})$/);
  if (!day || !clock) return null;
  const year = day[3].length === 2 ? 2000 + Number(day[3]) : Number(day[3]);
  return Date.UTC(year, Number(day[1]) - 1, Number(day[2]), Number(clock[1]), Number(clock[2])) / 60000;
};
// The load's window ("12/18/2026 0600 - 1400", "12/18/2026 0600 - 12/19/2026 1400", "12/18/2026 0800").
function loadWindow(text) {
  const match = String(text || '').replace(/[–—]/g, '-').match(/(\d{1,2}\/\d{1,2}\/\d{2,4})\s+(\d{1,2}:?\d{2})(?:\s*-\s*(?:(\d{1,2}\/\d{1,2}\/\d{2,4})\s+)?(\d{1,2}:?\d{2}))?/);
  if (!match) return null;
  const early = minutesOf(match[1], match[2]);
  const late = match[4] ? minutesOf(match[3] || match[1], match[4]) : early;
  return early === null || late === null ? null : { early, late };
}
const showWindow = (early, late) => {
  const text = value => { const d = new Date(value * 60000); return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`; };
  if (early === late) return text(early);
  const [day, time] = text(late).split(' ');
  return `${text(early)} - ${text(early).startsWith(`${day} `) ? time : `${day} ${time}`}`;
};
function tenderTimeMismatches(load, tender) {
  const found = [];
  for (const [stop, field, read] of [['Pickup', 'pickupTime', tender?.pickup], ['Delivery', 'deliveryTime', tender?.drop]]) {
    if (!read?.early) continue;
    const early = minutesOf(read.early.date, read.early.time);
    const late = minutesOf((read.late || read.early).date, (read.late || read.early).time);
    if (early === null || late === null) continue;
    const ours = loadWindow(load?.[field]);
    const tenderText = showWindow(early, late);
    if (!ours) { found.push({ stop, load: String(load?.[field] || 'empty'), tender: tenderText }); continue; }
    if (Math.abs(ours.early - early) > TENDER_TIME_SLACK_MINUTES || Math.abs(ours.late - late) > TENDER_TIME_SLACK_MINUTES) {
      found.push({ stop, load: showWindow(ours.early, ours.late), tender: tenderText });
    }
  }
  return found;
}
const describeTenderMismatch = (load, mismatches) => `⏰ Order #${load?.id}: the times on the load do not match the customer's tender. `
  + mismatches.map(item => `${item.stop}: load ${item.load}, tender ${item.tender}`).join('. ')
  + '. The tender is usually right: fix the load (and its Landstar / DAT posting and the driver) if so.';

// 🔁 Freight bill sync (Daniel 2026-12-17: "When I make change on my TMS can you automatically make the change on the Landstar
// freight bill?" - pickup / delivery times and the rate, saved right away). The first time a booked load with a freight bill is
// seen, its times and rate are remembered (freightBillSync); from then on a change to either is sent to the bot (step "times"
// or "rate"). pending: the change already sent, so it is not sent again; a new change is. Carrier pay is not part of it yet.
// The window as MercuryGate's Edit Stop boxes take it: { early: { date: 'MM/DD/YYYY', time: 'HH:MM' }, late }.
function stopWindow(text) {
  const match = String(text || '').replace(/[–—]/g, '-').match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})\s+(\d{1,2}):?(\d{2})(?:\s*-\s*(?:(\d{1,2})\/(\d{1,2})\/(\d{2,4})\s+)?(\d{1,2}):?(\d{2}))?/);
  if (!match) return null;
  const date = (m, d, y) => `${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}/${String(y).length === 2 ? `20${y}` : y}`;
  const time = (h, m) => `${String(h).padStart(2, '0')}:${m}`;
  const early = { date: date(match[1], match[2], match[3]), time: time(match[4], match[5]) };
  const late = match[9] ? { date: match[6] ? date(match[6], match[7], match[8]) : early.date, time: time(match[9], match[10]) } : early;
  return { early, late };
}
const loadRate = load => Math.round((Number(String(load?.rateInput || '').replace(/[$,\s]/g, '')) || 0) * 100) / 100;
// -> { baseline } (remember the load as it is now), { jobs: [{ step, key, times | amount }] }, or null (nothing to do).
function getFreightBillSync(load, freightBill) {
  if (load?.status !== 'BOOKED' || !freightBill) return null;
  const now = { pickupTime: String(load.pickupTime || ''), deliveryTime: String(load.deliveryTime || ''), rate: loadRate(load) };
  const base = load.freightBillSync;
  if (!base) return { baseline: now };
  const jobs = [];
  const pickupChanged = now.pickupTime !== base.pickupTime;
  const deliveryChanged = now.deliveryTime !== base.deliveryTime;
  if (pickupChanged || deliveryChanged) {
    const times = { pickup: pickupChanged ? stopWindow(now.pickupTime) : null, drop: deliveryChanged ? stopWindow(now.deliveryTime) : null };
    const key = `times|${now.pickupTime}|${now.deliveryTime}`;
    if ((times.pickup || times.drop) && base.pending?.times !== key) jobs.push({ step: 'times', key, times, pickupTime: now.pickupTime, deliveryTime: now.deliveryTime });
  }
  if (now.rate > 0 && now.rate !== base.rate) {
    const key = `rate|${now.rate}`;
    if (base.pending?.rate !== key) jobs.push({ step: 'rate', key, amount: now.rate });
  }
  return jobs.length ? { jobs } : null;
}
// The load after the bot's answer to a sync job: a saved change becomes the new remembered value.
function applyFreightBillSyncResult(load, result) {
  const base = load.freightBillSync || {};
  if (!result.ok) return load;
  if (result.step === 'times') return { ...load, freightBillSync: { ...base, pickupTime: base.pending?.pickupTime ?? base.pickupTime, deliveryTime: base.pending?.deliveryTime ?? base.deliveryTime, pending: { ...(base.pending || {}), times: '' } } };
  if (result.step === 'rate') return { ...load, freightBillSync: { ...base, rate: Number(result.amount) || base.rate, pending: { ...(base.pending || {}), rate: '' } } };
  return load;
}

// The load's notes after the bot's MercuryGate run.
function applyMercuryGateResult(load, result) {
  const lines = (result.results || []).map(item => `MercuryGate: ${item.message}`);
  // ⏰ A time that differs from the tender: said once on the load (the same difference is not repeated on a retry).
  const mismatch = result.tender ? tenderTimeMismatches(load, result.tender) : [];
  const mismatchKey = mismatch.map(item => `${item.stop}|${item.tender}`).join(';');
  const newMismatch = mismatch.length && load.tenderTimeMismatch?.key !== mismatchKey;
  if (newMismatch) lines.push(describeTenderMismatch(load, mismatch));
  if (!result.ok && result.retrying) lines.push(`MercuryGate: not finished yet, trying again - ${String(result.message || '').split('\n')[0]}`);
  else if (!result.ok) lines.push(`MercuryGate: NOT finished - ${String(result.message || '').split('\n')[0]}. Finish it by hand.`);
  return {
    ...load,
    mercurygate: { ...(load.mercurygate || {}), [`${result.step}Result`]: { ok: Boolean(result.ok), at: result.at } },
    ...(newMismatch ? { tenderTimeMismatch: { key: mismatchKey, at: result.at || Date.now() } } : {}),
    notes: [load.notes, ...lines].filter(Boolean).join('\n')
  };
}

export {
  MERCURYGATE_FROM,
  getMercuryGateSearchNumber,
  getDueMercuryGateStep,
  applyMercuryGateResult,
  tenderTimeMismatches,
  describeTenderMismatch,
  stopWindow,
  getFreightBillSync,
  applyFreightBillSyncResult,
  TENDER_TIME_SLACK_MINUTES
};
