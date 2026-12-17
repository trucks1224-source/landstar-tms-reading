import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeOrders, encodeCounts, forgetOrderTexts, rememberParts, partsOf, partsFromText, partsFromEntries, sameOrdersText, sameEntries, decodeOrders } from './ordersJson.js';
import { normalizeSavedLoad, isNormalizedSavedLoad } from './savedLoads.js';
import { slimOrders, slimLoad } from '../app/slimLoads.js';

// A small random-number maker with a seed, so a failing run can be repeated.
function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const pick = (random, list) => list[Math.floor(random() * list.length)];

function randomLoad(random, id, { plain = false } = {}) {
  const load = {
    brokerable: 'false', id, status: pick(random, ['OPEN', 'ENT', 'BOOKED', 'OFFER']), route: `A, GA → B${Math.floor(random() * 9)}, PA "quoted" \\ back\n line`,
    miles: String(Math.floor(random() * 2000)), rateInput: String(Math.floor(random() * 5000)), rateSource: pick(random, ['dat-api', 'user-entered', undefined]),
    weight: random() < 0.5 ? 42000 : '42000 lbs'
  };
  if (random() < 0.6) load.datRate = { rateType: 'contract', perTrip: { rate: 1930.5, low: 1, high: 2 }, perMile: { rate: 2.7, low: 2.2, high: 3.2 }, mileage: 715, calculatedAt: 'x', reports: 3 };
  if (random() < 0.5) load.landstarPosting = { originZip: '30303', destZip: '17101', weight: 33232, code: 'ANQ', refreshDetails: ['ATLANTA', 'GA', '', 'false', null] };
  if (random() < 0.2) load.offer = { rate: 1502, at: 1796054631940, deep: { deeper: [1, 2, { x: 'y' }] } };
  if (random() < 0.1) load.empty = undefined;
  if (random() < 0.1) load.numbers = [undefined, NaN, -0, Infinity];
  // A function inside a load: never kept, written every time.
  if (!plain && random() < 0.1) load.odd = [undefined, () => 1];
  return load;
}

function randomMap(random) {
  const map = {};
  const names = ['Para 1522166 - HAZ', 'R X O 2429200 - VAN', 'R X O 2429200 - SNB', 'AMERI "quoted" \\ name', '2024', '7', 'COOLM'];
  let next = 1000;
  for (const name of names) {
    if (random() < 0.15) continue;
    const count = Math.floor(random() * 12);
    map[name] = Array.from({ length: count }, () => randomLoad(random, pick(random, [String(next++), next++, String(next++)])));
  }
  if (random() < 0.3) map.notAList = { some: 'object' };
  if (random() < 0.2) map.nothing = null;
  if (random() < 0.2) map.leftOut = undefined;
  if (random() < 0.2) map.oddList = [null, 'text', 5, undefined, [1, 2], { noId: true }, { id: null }, { id: NaN }, { id: 0 }, { id: false }, { id: { a: 1 } }, { id: ['x', 1] }];
  return map;
}

// One random change to the map: mostly the proper way (copies), sometimes in place, at any depth.
function change(random, map) {
  const lists = Object.keys(map).filter(name => Array.isArray(map[name]) && map[name].length);
  const kind = Math.floor(random() * 12);
  if (!lists.length || kind === 0) return { ...map, [`New ${Math.floor(random() * 5)}`]: [randomLoad(random, `n${Math.floor(random() * 1e6)}`)] };
  const name = pick(random, lists);
  const list = map[name];
  const at = Math.floor(random() * list.length);
  const load = list[at];
  const isLoad = load && typeof load === 'object' && !Array.isArray(load);
  if (kind === 1) return { ...map, [name]: list.filter((_, index) => index !== at) };
  if (kind === 2) return { ...map, [name]: [...list].reverse() };
  if (kind === 3) return { ...map, [name]: [...list, randomLoad(random, `a${Math.floor(random() * 1e6)}`)] };
  if (kind === 4) { const { [name]: gone, ...rest } = map; return rest; }
  if (!isLoad) return { ...map };
  // The proper way: a changed copy in a new list in a new map.
  if (kind === 5) return { ...map, [name]: list.map((item, index) => (index === at ? { ...item, status: 'BOOKED', truck: String(Math.floor(random() * 999)) } : item)) };
  if (kind === 6) return { ...map, [name]: list.map((item, index) => (index === at ? { ...item, landstarPosting: { ...(item.landstarPosting || {}), code: 'SNB' } } : item)) };
  // In place, with the very same list and map (the import steps do this to miles and rates).
  if (kind === 7) { load.miles = String(Math.floor(random() * 3000)); return map; }
  if (kind === 8) { load.rateInput = String(Math.floor(random() * 9000)); load.rateSource = 'user-entered'; return map; }
  if (kind === 9) { if (load.landstarPosting?.refreshDetails) load.landstarPosting.refreshDetails[1] = `ST${Math.floor(random() * 50)}`; else load.added = { nested: [1] }; return map; }
  if (kind === 10) { if (load.offer?.deep?.deeper?.[2]) load.offer.deep.deeper[2].x = `z${Math.floor(random() * 99)}`; else delete load.miles; return map; }
  // In place on the list itself.
  list.push(randomLoad(random, `p${Math.floor(random() * 1e6)}`));
  return map;
}

const skip = name => /SNB|VAN/.test(name);
const exact = map => JSON.stringify(slimOrders(map, skip));

test('the fast text is JSON.stringify\'s text, whatever is in the list and however it changes (12/14)', () => {
  for (let seed = 1; seed <= 60; seed += 1) {
    const random = seeded(seed);
    forgetOrderTexts();
    let map = randomMap(random);
    for (let step = 0; step < 40; step += 1) {
      const encoded = encodeOrders(map, skip, slimLoad);
      const wanted = exact(map);
      assert.equal(encoded.text, wanted, `seed ${seed} step ${step}`);
      // The pieces add up to the text and carry what the cloud split reads from the parsed text.
      const parsed = JSON.parse(wanted);
      assert.deepEqual(encoded.entries.map(entry => entry.name), Object.keys(parsed), `names, seed ${seed} step ${step}`);
      for (const entry of encoded.entries) {
        const value = parsed[entry.name];
        assert.equal(entry.json, JSON.stringify(value));
        if (!Array.isArray(value)) { assert.equal(entry.jsons, null); continue; }
        assert.deepEqual(entry.jsons, value.map(item => JSON.stringify(item)));
        assert.deepEqual(entry.ids, value.map(item => (item && typeof item === 'object' && !Array.isArray(item) && item.id != null ? String(item.id) : null)));
      }
      // Read the long way, the text gives the same pieces.
      const long = partsFromText(wanted);
      assert.equal(sameEntries(long.entries, encoded.entries), true);
      assert.deepEqual(long.entries.map(entry => entry.ids), encoded.entries.map(entry => entry.ids));
      map = change(random, map);
    }
  }
});

test('an unchanged list costs no writing and gives back the very same text; one changed load is written alone (12/14)', () => {
  forgetOrderTexts();
  const random = seeded(7);
  let map = { A: Array.from({ length: 50 }, (_, index) => randomLoad(random, String(index), { plain: true })), 'R X O 2429200 - VAN': Array.from({ length: 80 }, (_, index) => randomLoad(random, `v${index}`, { plain: true })) };
  const first = encodeOrders(map, skip, slimLoad);
  assert.deepEqual(encodeCounts(), { reused: 0, written: 130 });
  const again = encodeOrders(map, skip, slimLoad);
  assert.equal(again, first, 'the very same result when nothing changed');
  assert.deepEqual(encodeCounts(), { reused: 130, written: 0 });
  // A new map and new lists holding the same loads: still nothing to write.
  const copied = encodeOrders({ A: [...map.A], 'R X O 2429200 - VAN': [...map['R X O 2429200 - VAN']] }, skip, slimLoad);
  assert.equal(copied, first);
  map = { ...map, A: map.A.map((load, index) => (index === 3 ? { ...load, status: 'CHANGED' } : load)) };
  const changed = encodeOrders(map, skip, slimLoad);
  assert.deepEqual(encodeCounts(), { reused: 259, written: 1 });
  assert.notEqual(changed.text, first.text);
  assert.equal(changed.entries[1].jsons, first.entries[1].jsons, 'the untouched account keeps its pieces');
  assert.equal(changed.text, exact(map));
  // A load changed in place deep down, same list, same map: seen and written.
  map.A[10].landstarPosting = { refreshDetails: ['a', 'b'] };
  encodeOrders(map, skip, slimLoad);
  encodeCounts();
  map.A[10].landstarPosting.refreshDetails[1] = 'c';
  const deep = encodeOrders(map, skip, slimLoad);
  assert.deepEqual(encodeCounts(), { reused: 129, written: 1 });
  assert.equal(deep.text, exact(map));
});

test('a load holding a date or a class is simply written every time (12/14)', () => {
  forgetOrderTexts();
  class Odd { constructor() { this.a = 1; } toJSON() { return { odd: this.a }; } }
  const when = new Date(Date.UTC(2026, 11, 14));
  const odd = new Odd();
  const map = { A: [{ id: '1', when }, { id: '2', odd }, { id: '3' }] };
  assert.equal(encodeOrders(map, skip, slimLoad).text, exact(map));
  when.setUTCFullYear(2027);
  odd.a = 2;
  assert.equal(encodeOrders(map, skip, slimLoad).text, exact(map), 'changes inside them are never missed');
  encodeCounts();
  encodeOrders(map, skip, slimLoad);
  assert.deepEqual(encodeCounts(), { reused: 1, written: 2 });
  assert.equal(encodeOrders([1, 2], skip, slimLoad), null);
  assert.equal(encodeOrders(null, skip, slimLoad), null);
});

test('the pieces of a text are found again by the text, and two texts compare without reading them whole (12/14)', () => {
  forgetOrderTexts();
  const map = { A: [{ id: '1', brokerable: 'false' }], B: [{ id: '2' }] };
  const parts = rememberParts(encodeOrders(map, () => false, slimLoad));
  assert.equal(partsOf(parts.text), parts);
  assert.equal(partsOf(`${parts.text} `), null);
  assert.equal(partsOf(JSON.stringify(map)), parts, 'the same text from anywhere finds the pieces');
  const rebuilt = rememberParts(partsFromEntries(parts.entries.map(entry => ({ ...entry }))));
  assert.equal(rebuilt.text, parts.text);
  assert.equal(sameOrdersText(rebuilt.text, parts.text), true);
  const other = rememberParts(partsFromEntries([parts.entries[0], { ...parts.entries[1], json: '[{"id":"3"}]', jsons: ['{"id":"3"}'], ids: ['3'] }]));
  assert.equal(sameOrdersText(other.text, parts.text), false);
  assert.equal(sameOrdersText('{"a":1}', '{"a":1}'), true);
  assert.equal(sameOrdersText('{"a":1}', '{"a":2}'), false);
  assert.equal(sameOrdersText(null, '{"a":1}'), false);
});

// normalizeCustomerOrders as App.jsx has it, for the comparison below.
function normalizeLongWay(value, normalizeName) {
  const normalized = {};
  Object.entries(value).forEach(([name, loads]) => {
    const normalizedName = normalizeName(name);
    if (!Array.isArray(loads)) return;
    const merged = new Map((normalized[normalizedName] || []).map(load => [load.id, load]));
    loads.forEach(load => {
      const kept = normalizeSavedLoad(load);
      if (kept) merged.set(load.id, kept);
    });
    normalized[normalizedName] = Array.from(merged.values());
  });
  return normalized;
}

test('reading a list back from its pieces gives what the long way gives, and keeps the loads that did not change (12/14)', () => {
  const normalizeName = name => name.trim().replace(/\s+/g, ' ').replace(/^New \d$/, 'New');
  const rules = { normalizeName, normalizeLoad: normalizeSavedLoad, isNormalized: isNormalizedSavedLoad };
  for (let seed = 1; seed <= 40; seed += 1) {
    const random = seeded(seed * 13);
    forgetOrderTexts();
    // The TMS's own list, in the form it keeps loads (as after a first read).
    let state = normalizeLongWay(JSON.parse(JSON.stringify(randomMap(random))), normalizeName);
    for (let step = 0; step < 15; step += 1) {
      // Between two reads the TMS changes its own list too, the proper way or in place: the save after a
      // read (which starts from the texts the read remembered) must still be JSON.stringify's text.
      if (random() < 0.6) state = change(random, state);
      const saved = encodeOrders(state, skip, slimLoad);
      assert.equal(saved.text, exact(state), `the save after a read, seed ${seed} step ${step}`);
      if (random() < 0.3) assert.equal(encodeOrders(state, () => true, slimLoad).text, JSON.stringify(state), 'saved as it is (a shared account)');
      // What comes back from the cloud: this list with a few changes somebody else made.
      let remote = JSON.parse(saved.text);
      for (let turn = 0; turn < 3; turn += 1) remote = change(random, remote);
      if (random() < 0.3) remote[' Para 1522166 - HAZ '] = [{ id: 'dup', postingCode: 'anq', visibilityGroup: 'X' }, { id: 'dup', postingCode: 'SNB' }];
      const text = JSON.stringify(remote);
      const wanted = normalizeLongWay(JSON.parse(text), normalizeName);
      const decoded = decodeOrders(partsFromText(text), rules);
      assert.deepEqual(decoded.orders, wanted, `seed ${seed} step ${step}`);
      assert.deepEqual(Object.keys(decoded.orders), Object.keys(wanted));
      // Every load whose saved text did not change is the very load the TMS had.
      const had = new Map();
      saved.entries.forEach(entry => { if (entry.jsons) entry.jsons.forEach((json, index) => { if (state[entry.name]?.[index]) had.set(`${entry.name}|${json}`, state[entry.name][index]); }); });
      let keptSame = 0;
      for (const [name, loads] of Object.entries(remote)) {
        if (!Array.isArray(loads) || !decoded.orders[normalizeName(name)]) continue;
        for (const load of loads) {
          const mine = had.get(`${name}|${JSON.stringify(load)}`);
          if (mine && isNormalizedSavedLoad(mine) && decoded.orders[normalizeName(name)].includes(mine)) keptSame += 1;
        }
      }
      assert.ok(decoded.kept >= keptSame);
      state = decoded.orders;
    }
  }
  // Nothing changed at all: the very same lists come back, and no load is read.
  forgetOrderTexts();
  const state = normalizeLongWay({ A: [{ id: '1' }, { id: '2' }], B: [{ id: '3', postingCode: 'SNB' }] }, normalizeName);
  const saved = rememberParts(encodeOrders(state, skip, slimLoad));
  const back = decodeOrders(partsOf(JSON.stringify(state)), rules);
  assert.equal(back.read, 0);
  assert.equal(back.orders.A, state.A);
  assert.equal(back.orders.B, state.B);
  assert.equal(saved.text, JSON.stringify(state));
  // A load the TMS holds in another form (no brokerable yet) is read again, in the kept form.
  forgetOrderTexts();
  const raw = { A: [{ id: '1' }, { brokerable: 'false', id: '2' }] };
  encodeOrders(raw, skip, slimLoad);
  const mixed = decodeOrders(partsFromText(JSON.stringify(raw)), rules);
  assert.equal(mixed.read, 1);
  assert.equal(mixed.orders.A[1], raw.A[1]);
  assert.deepEqual(mixed.orders.A[0], { brokerable: 'false', id: '1' });
});

test('a saved load keeps its form: no visibility group, no default posting code (12/14)', () => {
  assert.deepEqual(normalizeSavedLoad({ id: '1', visibilityGroup: 'G', postingCode: ' anq ' }), { brokerable: 'false', id: '1' });
  assert.deepEqual(normalizeSavedLoad({ id: '1', postingCode: 'snb', brokerable: 'true' }), { brokerable: 'true', id: '1', postingCode: 'snb' });
  assert.equal(normalizeSavedLoad({ status: 'OPEN' }), null);
  assert.equal(normalizeSavedLoad(null), null);
  assert.equal(isNormalizedSavedLoad({ brokerable: 'false', id: '1' }), true);
  assert.equal(isNormalizedSavedLoad({ id: '1' }), false);
  assert.equal(isNormalizedSavedLoad({ brokerable: 'false', id: '1', visibilityGroup: 'G' }), false);
  assert.equal(isNormalizedSavedLoad({ brokerable: 'false', id: '1', postingCode: 'ANQ' }), false);
  assert.equal(isNormalizedSavedLoad({ brokerable: 'false', id: '1', postingCode: '' }), false);
  assert.equal(isNormalizedSavedLoad({ brokerable: 'false', id: '1', postingCode: 'SNB' }), true);
});
