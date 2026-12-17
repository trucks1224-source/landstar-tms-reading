// Hourly "please accept the load tender" emails (Daniel 2026-12-17: "if they don't confirm the load keep
// emailing them every hour until they confirm it"; "You can use both the email reply and accept it on
// Landstar either or"). Landstar's "Load Tender <freight bill>" email goes to the carrier; until the
// carrier answers by email (on that email or any other after it) or the tender shows accepted on Landstar,
// a reminder goes in the tender's own email every hour (6 AM - 9 PM), up to the end of the pickup day.
// The first TENDER_DRAFTS_FIRST ever wait as Gmail drafts for Daniel to send. The Gmail side is
// runTenderReminders in gmailThread.js; the server runs it with the AMERI dispatch notices (vite.config.js).

export const TENDER_MARK = 'PLEASE ACCEPT THE LOAD TENDER';
export const TENDER_DRAFTS_FIRST = 3;
export const TENDER_EVERY_MS = 60 * 60 * 1000;
// Tenders from before this went live get nothing (older loads may be dead or covered another way).
export const TENDER_REMINDERS_FROM = Date.parse('2026-12-17T16:00:00Z');
const DAY = 86400000;

export function buildTenderReminder(freightBill) {
  return [
    `${TENDER_MARK}: freight bill ${freightBill}`,
    '',
    'Hi, the Landstar load tender for this load is still waiting for you. Please click Accept in the Landstar email (or reply here) so we know we are all set.',
    '',
    'Thank you!',
    'Daniel Urdaneta',
    'trucks1224@gmail.com 484-650-8300'
  ].join('\n');
}

// "12/18/2026" -> that day's local midnight (ms), or null.
export function dayStart(text) {
  const match = String(text || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return match ? new Date(Number(match[3]), Number(match[1]) - 1, Number(match[2])).getTime() : null;
}

// Is a reminder due now?
// tenderAt: when Landstar's tender went out; lastAt: Daniel's latest email in that thread (a reminder, a
// draft or his own reply), 0 if none; pickupDay: local midnight of the pickup day, null if unknown.
export function tenderReminderDue({ tenderAt, lastAt = 0, pickupDay = null, now = Date.now() }) {
  if (!Number.isFinite(tenderAt) || tenderAt < TENDER_REMINDERS_FROM) return false;
  const endsAt = Number.isFinite(pickupDay) && pickupDay !== null ? pickupDay + DAY : tenderAt + 2 * DAY;
  if (now >= endsAt) return false;
  if (now < Math.max(tenderAt, Number(lastAt) || 0) + TENDER_EVERY_MS) return false;
  const hour = new Date(now).getHours();
  return hour >= 6 && hour < 21;
}
