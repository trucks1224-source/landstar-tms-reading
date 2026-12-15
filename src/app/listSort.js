// The load list's order (moved out of App.jsx on 2026-12-15, Daniel: "1 through 5", typing lag and freezes).
// The order is exactly what it was: loads that need capacity first, then 🔥 hot lanes, then the big list's
// priority lanes (into Texas, into Florida, out of Texas on R X O 2429200 - VAN), then the chosen sort
// (pickup time by default, or origin / destination by city or state), then the load number.
//
// What changed is the cost. The old sort worked all of that out again inside every comparison (the hot
// lane looked up twice, the pickup time parsed twice, the account name cleaned twice, and a new text
// comparer made each time): 2,700 loads took 0.1 s and a broad search over 14,000 took 0.7 s, on every
// key typed in a load box. Here each load's sort values are worked out once and one text comparer is
// reused (about 20 times faster). listSort.test.js checks the order against the old way.
import { getHotLane } from '../lib/hotLanes.js';
import { accountKey } from '../lib/accountAliases.js';
import { isPriorityBigListLane } from '../lib/bigListSplit.js';
import { getPickupSortValue } from './loadCards.js';

const numericText = new Intl.Collator(undefined, { numeric: true });
const looseNumericText = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
const plainText = new Intl.Collator();
const BIG_LIST_KEY = 'RXO2429200ATZV';

// entries: [{ customer, order }]. laneSort: '', 'pickup-asc', 'pickup-desc', 'origin-city-asc',
// 'destination-state-desc'... -> a new array in the list's order.
export function sortLoadEntries(entries, { laneSort = '', hotLanes = null } = {}) {
  const byPickup = !laneSort || laneSort === 'pickup-asc' || laneSort === 'pickup-desc';
  const descending = byPickup ? laneSort === 'pickup-desc' : laneSort.endsWith('-desc');
  const sortKey = laneSort.replace(/-asc$|-desc$/, '');
  const isOrigin = sortKey.startsWith('origin');
  const stateFirst = sortKey.endsWith('-state');
  const bigList = new Map();
  const isBigList = customer => {
    if (!bigList.has(customer)) bigList.set(customer, accountKey(customer) === BIG_LIST_KEY);
    return bigList.get(customer);
  };
  const text = value => String(value || '').trim();
  const rows = (entries || []).map(entry => {
    const { order, customer } = entry;
    const row = {
      entry,
      needs: Boolean(text(order.needsCapacity)) ? 1 : 0,
      hot: getHotLane(order, hotLanes) ? 1 : 0,
      lane: isBigList(customer) && isPriorityBigListLane(order) ? 1 : 0,
      id: String(order.id)
    };
    if (byPickup) row.pickup = getPickupSortValue(order);
    else {
      const [city, state] = isOrigin ? [order.origCity, order.origSt] : [order.destCity, order.destSt];
      row.place = (stateFirst ? [state, city] : [city, state]).map(text).join(', ');
    }
    return row;
  });
  rows.sort((left, right) => {
    const first = (right.needs - left.needs) || (right.hot - left.hot) || (right.lane - left.lane);
    if (first) return first;
    if (byPickup) {
      const difference = left.pickup - right.pickup;
      return (descending ? -difference : difference) || numericText.compare(left.id, right.id);
    }
    const comparison = looseNumericText.compare(left.place, right.place);
    return (descending ? -comparison : comparison) || plainText.compare(left.id, right.id);
  });
  return rows.map(row => row.entry);
}
