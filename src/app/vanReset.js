// 🔄 One-time van reset (Daniel 2026-12-16: "remove all RXO and Paramount van loads of my TMS, SNB and AHP from our TMS
// and re-import the big list this morning", so they come back with the new van cut, src/lib/vanRateCut.js). Run once
// by Daniel's TMS on the bot computer:
//   1. every load on these lists that is not booked and has no truck is sent to the removal bot (if posted) and
//      taken off the list;
//   2. once the removal bot has nothing left to remove, this morning's big list is put back in the chat inbox: the
//      bot computer splits it again for SNB and AHP and this TMS imports it again (DAT rates with the cut).
// Para's VAN loads come back from DAT by themselves on the next DAT check.
export const VAN_RESET_ID = '2026-12-16-van-cut';
export const VAN_RESET_LISTS = ['R X O 2429200 - VAN', 'R X O 2429200 - SNB', 'R X O 2429200 - AHP', 'Para 1522166 - VAN'];
// The re-import waits this long at least, then for the removal bot to be idle twice in a row.
export const REIMPORT_AFTER_MS = 3 * 60 * 1000;

const kept = load => String(load?.status || '').toUpperCase() === 'BOOKED' || Boolean(load?.bookedAt)
  || Boolean(String(load?.truck || '').trim()) || Boolean(load?.manualEntry);

// map: customer -> loads. -> { remove: { customer: Set(id) }, unpost: [{ customer, load }], removed, kept }
export function planVanReset(map, lists = VAN_RESET_LISTS) {
  const remove = {};
  const unpost = [];
  let removed = 0;
  let keptCount = 0;
  for (const customer of lists) {
    for (const load of map?.[customer] || []) {
      if (kept(load)) { keptCount += 1; continue; }
      (remove[customer] = remove[customer] || new Set()).add(String(load.id));
      removed += 1;
      if (load.landstarPosting && !load.landstarRemoval) unpost.push({ customer, load });
    }
  }
  return { remove, unpost, removed, kept: keptCount };
}

// The saved step: null (not started) -> { phase: 'removing', at } -> { phase: 'reimported', at, name } -> done.
export function nextVanResetStep(state, { now = Date.now(), removalIdle = false, idleChecks = 0 } = {}) {
  if (!state) return 'start';
  if (state.phase === 'removing') {
    if (now - Number(state.at) < REIMPORT_AFTER_MS) return 'wait';
    return removalIdle && idleChecks >= 2 ? 'reimport' : 'wait';
  }
  return 'done';
}
