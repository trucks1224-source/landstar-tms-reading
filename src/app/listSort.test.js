import test from 'node:test';
import assert from 'node:assert/strict';
import { sortLoadEntries } from './listSort.js';
import { getHotLane, buildHotLanes } from '../lib/hotLanes.js';
import { accountKey } from '../lib/accountAliases.js';
import { isPriorityBigListLane } from '../lib/bigListSplit.js';
import { getPickupSortValue } from './loadCards.js';

// The sort exactly as App.jsx had it until 2026-12-15 (everything worked out inside each comparison).
function oldSort(entries, laneSort, hotLanes) {
  return [...entries].sort(({ order: left, customer: leftCustomer }, { order: right, customer: rightCustomer }) => {
    const priority = Number(Boolean(String(right.needsCapacity || '').trim())) - Number(Boolean(String(left.needsCapacity || '').trim()));
    if (priority) return priority;
    const hot = Number(Boolean(getHotLane(right, hotLanes))) - Number(Boolean(getHotLane(left, hotLanes)));
    if (hot) return hot;
    const laneFirst = (customer, load) => Number(accountKey(customer) === 'RXO2429200ATZV' && isPriorityBigListLane(load));
    const lane = laneFirst(rightCustomer, right) - laneFirst(leftCustomer, left);
    if (lane) return lane;
    if (!laneSort || laneSort === 'pickup-asc' || laneSort === 'pickup-desc') {
      const difference = getPickupSortValue(left) - getPickupSortValue(right);
      return (laneSort === 'pickup-desc' ? -difference : difference)
        || String(left.id).localeCompare(String(right.id), undefined, { numeric: true });
    }
    const descending = laneSort.endsWith('-desc');
    const sortKey = laneSort.replace(/-asc$|-desc$/, '');
    const isOrigin = sortKey.startsWith('origin');
    const [leftCity, leftState] = isOrigin ? [left.origCity, left.origSt] : [left.destCity, left.destSt];
    const [rightCity, rightState] = isOrigin ? [right.origCity, right.origSt] : [right.destCity, right.destSt];
    const stateFirst = sortKey.endsWith('-state');
    const leftLocation = stateFirst ? [leftState, leftCity] : [leftCity, leftState];
    const rightLocation = stateFirst ? [rightState, rightCity] : [rightCity, rightState];
    const comparison = leftLocation.map(value => String(value || '').trim()).join(', ').localeCompare(
      rightLocation.map(value => String(value || '').trim()).join(', '), undefined, { sensitivity: 'base', numeric: true });
    return (descending ? -comparison : comparison) || String(left.id).localeCompare(String(right.id));
  });
}

let seed = 11;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = list => list[Math.floor(rand() * list.length)];
const places = [['DALLAS', 'TX'], ['dallas ', 'tx'], ['Houston', 'TX'], ['ATLANTA', 'GA'], ['Saint Louis', 'MO'], ['ST LOUIS', 'MO'], ['MIAMI', 'FL'], ['Chicago', 'IL'], ['', ''], ['FORT WORTH', 'TX'], ['Élan', 'QC']];
const customers = ['R X O 2429200 - VAN', 'R X O 2429200 - ATZ V', 'R X O 2429200 - REEFER', 'Para 1522166 - HAZ'];
function makeEntries(count) {
  return Array.from({ length: count }, (_, index) => {
    const [oc, os] = pick(places);
    const [dc, ds] = pick(places);
    return { customer: pick(customers), order: {
      id: pick([String(24000000 + Math.floor(rand() * 400)), `DAT-${Math.floor(rand() * 50)}`, `${index}`, `24950817-ALT${pick(['A', 'B'])}`]),
      origCity: oc, origSt: os, destCity: dc, destSt: ds,
      pickupTime: pick(['12/16/2026 0800 - 1600', '12/15/2026 1400', '12/16/26 0800', '', '2026-12-17', 'call for appt', '12/16/2026']),
      needsCapacity: pick(['', '', '', 'true', ' '])
    } };
  });
}
const hotLanes = buildHotLanes([
  { 'Origin - City': 'Dallas', 'Origin - State': 'TX', 'Destination - City': 'Atlanta', 'Destination - State': 'GA', 'Carrier Name': 'X (Y)', 'Carrier Line Haul Pay Current': '2,000', 'Pickup Time': '12/10/26 13:00' },
  { 'Origin - City': 'Chicago', 'Origin - State': 'IL', 'Destination - City': 'Miami', 'Destination - State': 'FL', 'Carrier Name': 'X (Y)', 'Carrier Line Haul Pay Current': '2,500', 'Pickup Time': '12/11/26 13:00' }
]);

// Daniel 2026-12-15 ("1 through 5"): the list is sorted about 20 times faster; the order must not change.
test('the load list comes out in exactly the old order, for every sort choice', () => {
  const sorts = ['', 'pickup-asc', 'pickup-desc', 'origin-city-asc', 'origin-city-desc', 'origin-state-asc', 'origin-state-desc',
    'destination-city-asc', 'destination-city-desc', 'destination-state-asc', 'destination-state-desc'];
  for (let round = 0; round < 6; round += 1) {
    const entries = makeEntries(400);
    for (const laneSort of sorts) {
      for (const lanes of [hotLanes, null]) {
        const expected = oldSort(entries, laneSort, lanes);
        const actual = sortLoadEntries(entries, { laneSort, hotLanes: lanes });
        assert.equal(actual.length, expected.length);
        for (let index = 0; index < expected.length; index += 1) {
          assert.equal(actual[index], expected[index], `sort "${laneSort}" differs at position ${index} (round ${round})`);
        }
      }
    }
  }
});

test('what comes first: needs capacity, then hot lanes, then the big list\'s Texas and Florida lanes', () => {
  const entry = (id, customer, extra) => ({ customer, order: { id, origCity: 'CHICAGO', origSt: 'IL', destCity: 'ATLANTA', destSt: 'GA', pickupTime: '12/16/2026 0800', ...extra } });
  const list = [
    entry('5', 'Para 1522166 - HAZ', {}),
    entry('4', 'R X O 2429200 - ATZ V', { destSt: 'TX', destCity: 'DALLAS' }),
    entry('3', 'Para 1522166 - HAZ', { destCity: 'MIAMI', destSt: 'FL' }),
    entry('2', 'Para 1522166 - HAZ', { needsCapacity: 'true', pickupTime: '12/20/2026 0800' }),
    entry('1', 'Para 1522166 - HAZ', { pickupTime: '12/15/2026 0800' })
  ];
  assert.deepEqual(sortLoadEntries(list, { hotLanes }).map(item => item.order.id), ['2', '3', '4', '1', '5']);
  assert.deepEqual(sortLoadEntries([], {}), []);
  assert.notEqual(sortLoadEntries(list, {}), list, 'a new array: the list given is left as it was');
});
