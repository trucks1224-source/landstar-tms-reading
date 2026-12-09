// RXO's "big list" (R X O 2429200 - VAN, the old ATZ V) is shared between three agents (Daniel
// 2026-12-09, was 500 miles / Texas pickups since 2026-11-27):
//   Daniel: every load into or out of Texas, and everything over 900 miles;
//   SNB (Ivan): over 450 up to 900 miles;
//   AHP: 0 to 450 miles - Daniel's until AHP starts ({ ahp: true }).
// A load whose miles are unknown stays with Daniel, so nothing is lost. Tested in bigListSplit.test.js.

export const AHP_MAX_MILES = 450;
export const SNB_MAX_MILES = 900;
/** @deprecated the old single line; kept for messages. */
export const BIG_LIST_MILES = SNB_MAX_MILES;

const milesOf = load => Number(String(load?.miles ?? '').replace(/,/g, '').match(/\d+(?:\.\d+)?/)?.[0]) || 0;
const st = value => String(value || '').trim().toUpperCase();

// 'mine' | 'snb' | 'ahp'. estimate(load): road miles from the ZIPs when Google had none; used only
// when it is clearly inside a band (50 miles from either line), otherwise the load stays with Daniel.
export function bigListShare(load, { ahp = false, estimate = null } = {}) {
  if (st(load?.origSt) === 'TX' || st(load?.destSt) === 'TX') return 'mine';
  let miles = milesOf(load);
  if (!miles && typeof estimate === 'function') {
    const guess = Number(estimate(load)) || 0;
    const nearLine = [AHP_MAX_MILES, SNB_MAX_MILES].some(line => Math.abs(guess - line) < 50);
    miles = guess > 0 && !nearLine ? guess : 0;
  }
  if (!miles || miles > SNB_MAX_MILES) return 'mine';
  if (miles > AHP_MAX_MILES) return 'snb';
  return ahp ? 'ahp' : 'mine';
}

export function isDanielsBigListLoad(load, options) {
  return bigListShare(load, options) === 'mine';
}

// { mine, snb, ahp }: the loads that stay with Daniel and the ones for each agent.
export function splitBigList(loads, options = {}) {
  const parts = { mine: [], snb: [], ahp: [] };
  for (const load of loads || []) parts[bigListShare(load, options)].push(load);
  return parts;
}

// SNB's list plus the new loads (a load already there, by order #, is left as it is).
export function addToSnbList(existing, loads) {
  const key = load => String(load?.id ?? '').trim().replace(/-ALT[A-Z]+$/i, '');
  const have = new Set((existing || []).map(key));
  const added = (loads || []).filter(load => key(load) && !have.has(key(load)));
  return { list: [...added, ...(existing || [])], added: added.length };
}

// Daniel's priority lanes on his part of the big list (2026-11-27): into Texas, into Florida
// and out of Texas sort to the top of the R X O 2429200 - VAN list.
export function isPriorityBigListLane(load) {
  const st = value => String(value || '').trim().toUpperCase();
  return st(load?.origSt) === 'TX' || st(load?.destSt) === 'TX' || st(load?.destSt) === 'FL';
}
