// RXO's "big list" (R X O 2429200 - VAN, the old ATZ V) is shared between three agents (Daniel
// 2026-12-09, was 500 miles / Texas pickups since 2026-11-27):
//   Daniel: every load into or out of Texas, and everything over 900 miles;
//   SNB (Ivan): over 450 up to 900 miles;
//   AHP: 0 to 450 miles - Daniel's until AHP starts ({ ahp: true }).
// A load whose miles are unknown stays with Daniel, so nothing is lost. Tested in bigListSplit.test.js.

import { getLandstarEquipmentCode } from '../app/equipment.js';

export const AHP_MAX_MILES = 450;
export const SNB_MAX_MILES = 900;
/** @deprecated the old single line; kept for messages. */
export const BIG_LIST_MILES = SNB_MAX_MILES;

const milesOf = load => Number(String(load?.miles ?? '').replace(/,/g, '').match(/\d+(?:\.\d+)?/)?.[0]) || 0;
const st = value => String(value || '').trim().toUpperCase();

// Only vans go to the agents (Daniel 2026-12-14: "I keep reefers, flatbeds, hazmat. Ivan gets anything on
// the big list from 450 to 900 miles, AHP from 0 to 450, but this is only on the big list"). The big list
// also carries reefers, flatbeds and hazmat, and the same RXO orders come in Daniel's own Reefer, Flat
// and Haz lists: 184 of SNB's loads and 201 of AHP's were orders Daniel posted too.
export function isAgentVanLoad(load) {
  const raw = String(load?.eCode || '').trim().toUpperCase();
  const first = raw.split(/[:,\s]+/)[0];
  if (['VZ', 'RZ', 'FV'].includes(first) || String(load?.hazmat || '').toLowerCase() === 'true'
    || String(load?.commodity || '').toUpperCase() === 'HAZMAT' || /\bhazmat\b/i.test(String(load?.planningComment || ''))) return false;
  if (!raw) return true; // RXO's blank equipment is a van
  const code = getLandstarEquipmentCode(raw);
  if (code === 'VAN' || /^\d{2}VN$/.test(code)) return true;
  if (code) return false;
  // A combination the mapper does not know ("R,V"): a van when one of its parts is.
  return raw.split(/[:,\s]+/).some(part => part === 'V' || part === 'VAN' || /^\d{2}VN$/.test(part));
}

// 'mine' | 'snb' | 'ahp'. estimate(load): road miles from the ZIPs when Google had none; used only
// when it is clearly inside a band (50 miles from either line), otherwise the load stays with Daniel.
// keepIds: RXO order numbers already on Daniel's own lists (Panels, Reefer, Flat, Haz): his, even when the
// big list has them too (Daniel 2026-12-14: "I keep the panels loads"; panels are vans with no mark).
export const orderKey = id => String(id ?? '').trim().replace(/-ALT[A-Z]+$/i, '').toUpperCase();
export function bigListShare(load, { ahp = false, estimate = null, keepIds = null } = {}) {
  if (st(load?.origSt) === 'TX' || st(load?.destSt) === 'TX') return 'mine';
  if (!isAgentVanLoad(load)) return 'mine';
  if (keepIds && keepIds.has(orderKey(load?.id))) return 'mine';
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

// The order numbers on Daniel's own RXO lists (every RXO account but the big list and the agents' lists).
export function danielsRxoOrderIds(ordersMap, agentAccounts = []) {
  const skip = new Set(['RXO2429200VAN', 'RXO2429200ATZV', ...agentAccounts.map(name => String(name).toUpperCase().replace(/[^A-Z0-9]/g, ''))]);
  const ids = new Set();
  for (const [name, loads] of Object.entries(ordersMap || {})) {
    const key = String(name).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!key.startsWith('RXO2429200') || skip.has(key)) continue;
    for (const load of Array.isArray(loads) ? loads : []) if (load?.id) ids.add(orderKey(load.id));
  }
  return ids;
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
