// Guardrails for automatic exports (Daniel 2026-12-16: "make sure my system runs clean and the imports and exports run clean
// without any clashes" -> "do all of them"). Pure and tested in exportGuard.test.js.
//   1. Repeat-export stop: a load exported 3 times in one day is not exported by itself again that day (a loop).
//   2. TMS vs Landstar: loads the TMS thinks are up that the board copy does not show, and board postings no TMS load claims.
//   4. The 7:30 AM morning report.
export const MAX_EXPORTS_PER_DAY = 3;
const dayKey = (now = Date.now()) => {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// How many times the load was exported today.
export function exportsToday(load, now = Date.now()) {
  const log = load?.exportsToday;
  return log && log.day === dayKey(now) ? Number(log.n) || 0 : 0;
}
// The load after one more export today.
export function countExport(load, now = Date.now()) {
  return { ...load, exportsToday: { day: dayKey(now), n: exportsToday(load, now) + 1 } };
}
export const overExportLimit = (load, now = Date.now()) => exportsToday(load, now) >= MAX_EXPORTS_PER_DAY;

const status = load => String(load?.status || '').trim().toUpperCase();
const pastPickup = (load, now) => {
  const match = [...String(load?.pickupTime || '').matchAll(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/g)].pop();
  if (!match) return false;
  const year = match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]);
  const day = new Date(year, Number(match[1]) - 1, Number(match[2]));
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  return day.getTime() < today.getTime();
};

// 2. { notOnBoard: { customer: [ids] }, notInTms: n }. A load counts as missing when it was exported more than 45 minutes ago
// (time to post and show), is still open with its pickup ahead, is not being taken off, and the board copy has no posting for it.
export const MISSING_AFTER_MS = 45 * 60 * 1000;
export function boardMismatches(ordersMap, snapshot, keyOf, { skip = () => false, foreign = () => false, now = Date.now() } = {}) {
  const postings = snapshot?.postings && typeof snapshot.postings === 'object' ? snapshot.postings : null;
  if (!postings) return { notOnBoard: {}, notInTms: 0 };
  const claimed = new Set();
  const notOnBoard = {};
  for (const [customer, loads] of Object.entries(ordersMap || {})) {
    if (skip(customer)) continue;
    for (const load of loads || []) {
      if (!load || foreign(customer, load)) continue;
      const key = load.landstarPosting ? keyOf(load) : '';
      if (key && postings[key]) { claimed.add(key); continue; }
      const exportedAt = Date.parse(load.landstarExportedAt || '');
      if (!key || !Number.isFinite(exportedAt) || now - exportedAt < MISSING_AFTER_MS) continue;
      // Taken off on purpose (removal bot, 7 PM reset, Leaving office) or already marked off the board after it
      // left Landstar: the TMS does not show it as up, so it is not a miss (12/17: 2,635 such loads were reported).
      if (status(load) !== 'OPEN' || load.landstarRemoval || load.landstarOffBoardAt || pastPickup(load, now)) continue;
      (notOnBoard[customer] = notOnBoard[customer] || []).push(String(load.id));
    }
  }
  return { notOnBoard, notInTms: Object.keys(postings).filter(key => !claimed.has(key)).length };
}
export function describeMismatches({ notOnBoard, notInTms }) {
  const lines = Object.entries(notOnBoard).map(([customer, ids]) => `${customer}: ${ids.length} (${ids.slice(0, 4).join(', ')}${ids.length > 4 ? ', ...' : ''})`);
  const total = Object.values(notOnBoard).reduce((sum, ids) => sum + ids.length, 0);
  if (!total && !notInTms) return '';
  return [
    total ? `🔎 ${total} load${total === 1 ? '' : 's'} your TMS shows as exported ${total === 1 ? 'is' : 'are'} not on Landstar: ${lines.join('; ')}.` : '',
    notInTms ? `${notInTms} posting${notInTms === 1 ? '' : 's'} on Landstar under your codes match no load in your TMS (posted by hand, or left over).` : ''
  ].filter(Boolean).join(' ');
}

// 4. The morning report: loads exported per account today, open accounts with none, bots needing a sign-in, loads with no rate.
export function morningReport(ordersMap, { now = Date.now(), skip = () => false, botsNeedingSignIn = [] } = {}) {
  const today = dayKey(now);
  const exported = [];
  const none = [];
  let noRate = 0;
  for (const [customer, loads] of Object.entries(ordersMap || {})) {
    if (skip(customer)) continue;
    const open = (loads || []).filter(load => status(load) === 'OPEN' && !pastPickup(load, now));
    const n = open.filter(load => load.landstarExportedAt && dayKey(Date.parse(load.landstarExportedAt)) === today).length;
    noRate += open.filter(load => !(Number(String(load.rateInput ?? '').replace(/[$,]/g, '')) > 0)).length;
    if (n) exported.push(`${customer} ${n}`);
    else if (open.length) none.push(customer);
  }
  return [
    `☀️ Morning report: ${exported.length ? `posted today: ${exported.join(', ')}` : 'nothing posted yet today'}.`,
    none.length ? `No loads posted yet: ${none.join(', ')}.` : '',
    botsNeedingSignIn.length ? `Waiting for a Landstar sign-in: ${botsNeedingSignIn.join(', ')}.` : '',
    noRate ? `${noRate} open load${noRate === 1 ? ' has' : 's have'} no rate.` : ''
  ].filter(Boolean).join(' ');
}
