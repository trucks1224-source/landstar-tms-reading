// Repost loads that fell off Landstar (Daniel 2026-11-28). The board check (boardPostings.js) marks
// a load landstarOffBoardAt when its posting is gone; the removal bot then asks Landstar what
// happened to that posting (bot/repost-check.js). Only a canceled or expired posting is reposted;
// a booked one ("Promoted", assigned) is never reposted and is flagged for Daniel; anything unclear
// is left alone. Tested in repostDropped.test.js.

export const RECHECK_MS = 2 * 60 * 60 * 1000; // a load is asked about at most every 2 hours

const isPastPickup = (load, now) => {
  const dates = [...String(load?.pickupTime || '').matchAll(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/g)];
  if (!dates.length) return false;
  const [, month, day, year] = dates[dates.length - 1];
  const last = new Date(year.length === 2 ? 2000 + Number(year) : Number(year), Number(month) - 1, Number(day));
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  return last.getTime() < today.getTime();
};

// Loads to ask Landstar about: off the board, still OPEN, with a Landstar # to look up, pickup not
// past, in an account that may repost, not asked about in the last RECHECK_MS.
export function repostCandidates(customerOrdersMap, { mayRepost = () => true, now = Date.now(), keyOf } = {}) {
  const out = [];
  for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
    if (!mayRepost(customer)) continue;
    for (const load of loads || []) {
      if (!load?.landstarOffBoardAt || !load.landstarLoadId || String(load.status || '').toUpperCase() !== 'OPEN') continue;
      if (load.landstarBookedElsewhere || isPastPickup(load, now)) continue;
      if (now - (Date.parse(load.repostCheckedAt || '') || 0) < RECHECK_MS) continue;
      out.push({ customer, id: String(load.id), landstarLoadId: String(load.landstarLoadId), key: keyOf ? keyOf(load) : '' });
    }
  }
  return out;
}

// What Landstar said -> the loads to export again (per account), the ones booked on Landstar, and
// every asked-about load stamped repostCheckedAt. results: { landstarLoadId: { verdict, status } }.
// mayRepost(customer): accounts whose loads may be acted on (Daniel 2026-11-30: one Landstar # can
// sit on the same RXO load in Daniel's list and in Ivan's shared SNB list; the answer about Daniel's
// posting re-exported Ivan's SNB copies under ANQ). Other accounts are left exactly as they are.
export function applyRepostResults(customerOrdersMap, results, now = Date.now(), { mayRepost = () => true } = {}) {
  const toExport = {};
  const booked = [];
  let changed = false;
  const stamp = new Date(now).toISOString();
  const orders = {};
  for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
    if (!mayRepost(customer)) { orders[customer] = loads; continue; }
    let customerChanged = false;
    orders[customer] = (loads || []).map(load => {
      const result = load?.landstarOffBoardAt && results?.[String(load.landstarLoadId || '')];
      if (!result || Date.parse(load.repostCheckedAt || '') >= Number(result.at || 0)) return load;
      customerChanged = true;
      if (result.verdict === 'repost' && String(load.status || '').toUpperCase() === 'OPEN') {
        (toExport[customer] = toExport[customer] || []).push(String(load.id));
        const { landstarExportedAt, landstarConfirmedAt, landstarOffBoardAt, landstarLoadId, ...rest } = load;
        return { ...rest, repostCheckedAt: stamp };
      }
      // Booked on Landstar (Daniel 2026-11-28): marked BOOKED here too, with Landstar's freight bill.
      if (result.verdict === 'booked') {
        const freightBill = String(result.freightBill || '');
        booked.push({ customer, id: String(load.id), landstarLoadId: String(load.landstarLoadId), status: result.status || '', freightBill });
        const note = `Booked on Landstar (${result.status || 'booked'}, Landstar #${load.landstarLoadId}${freightBill ? `, FB ${freightBill}` : ''}). Add the truck and driver.`;
        return {
          ...load, repostCheckedAt: stamp, status: 'BOOKED', tag: 'BOOKED', bookedAt: load.bookedAt || stamp,
          landstarBookedElsewhere: { status: result.status || '', at: stamp }, ...(freightBill ? { landstarFreightBill: freightBill } : {}),
          notes: [load.notes, note].filter(Boolean).join('\n')
        };
      }
      return { ...load, repostCheckedAt: stamp };
    });
    if (customerChanged) changed = true; else orders[customer] = loads;
  }
  return { orders: changed ? orders : customerOrdersMap, toExport, booked };
}
