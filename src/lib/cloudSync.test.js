import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { transform } from 'esbuild';
import * as ordersJson from './ordersJson.js';
import * as sharedLoadsCache from './sharedLoadsCache.js';
import * as ordersMerge from './ordersMerge.js';

const source = await readFile(new URL('./cloudSync.js', import.meta.url), 'utf8');
const { code: moduleCode } = await transform(source, { loader: 'js', format: 'cjs' });
// Each run gets its own scope, so the module can be loaded twice into one page.
const code = `(function (module, exports) {
${moduleCode}
})(module, module.exports);`;

// Loads cloudSync.js against an in-memory browser and app_data table.
function setup(appData, { maxValueLength = Infinity, tables = {}, clock = () => 1000 } = {}) {
  const store = new Map();
  class Storage {
    getItem(key) { return store.has(key) ? store.get(key) : null; }
    setItem(key, value) {
      if (String(value).length > maxValueLength) {
        const error = new Error('The quota has been exceeded.');
        error.name = 'QuotaExceededError';
        throw error;
      }
      store.set(key, String(value));
    }
    removeItem(key) { store.delete(key); }
  }
  const localStorage = new Storage();
  const events = [];
  const handlers = [];
  const timers = [];
  const window = {
    __tmsSyncClock: clock,
    localStorage,
    dispatchEvent: event => events.push(event.type),
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {}
  };
  const query = rows => {
    const filters = [];
    const builder = {
      select: () => builder,
      eq(col, val) { filters.push(row => row[col] === val); return builder; },
      order: () => builder,
      range: async (from, to) => ({ data: rows.slice(from, to + 1), error: null }),
      async maybeSingle() { return { data: rows.find(row => filters.every(f => f(row))) || null, error: null }; },
      then: resolve => resolve({ data: rows.filter(row => filters.every(f => f(row))), error: null }),
      async upsert(newRows) {
        newRows.forEach(newRow => {
          const existing = rows.find(row => row.user_id === newRow.user_id && row.key === newRow.key);
          if (existing) Object.assign(existing, newRow);
          else rows.push({ ...newRow });
        });
        return { error: null };
      }
    };
    return builder;
  };
  const supabase = {
    from: table => query(table === 'app_data' ? appData : (tables[table] || [])),
    channel() {
      const channel = { on(_type, _filter, handler) { handlers.push(handler); return channel; }, subscribe: () => channel };
      return channel;
    },
    removeChannel() {}
  };
  const ctx = {
    module: { exports: {} },
    window,
    Storage,
    Event: class { constructor(type) { this.type = type; } },
    console,
    require(name) {
      if (name === './supabase.js') return { supabase };
      if (name === './ordersJson.js') return ordersJson;
      if (name === './sharedLoadsCache.js') return sharedLoadsCache;
      if (name === './ordersMerge.js') return ordersMerge;
      throw new Error(`Unexpected dependency: ${name}`);
    }
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  // Loads a fresh copy of the module into the same page, like a dev-server code update.
  const reload = () => {
    ctx.module = { exports: {} };
    vm.runInContext(code, ctx);
    return ctx.module.exports;
  };
  return { sync: ctx.module.exports, localStorage, events, handlers, appData, reload, timers, store };
}

const settle = () => new Promise(resolve => setImmediate(resolve));
const ordersKey = 'landstar_customerOrdersMap';

test('a realtime change with its large value left out is read from the database, never cleared', async () => {
  const appData = [{ user_id: 'u1', key: ordersKey, value: '{"RXO":[{"id":"1"}]}' }];
  const { sync, localStorage, events, handlers } = setup(appData);
  await sync.startCloudSync('u1');
  sync.subscribeToRemoteChanges('u1');
  // Another browser saves a big list; realtime sends the row without its value.
  appData[0].value = '{"RXO":[{"id":"1"},{"id":"2"}]}';
  handlers[0]({ new: { user_id: 'u1', key: ordersKey } });
  await settle();
  await settle();
  assert.equal(localStorage.getItem(ordersKey), '{"RXO":[{"id":"1"},{"id":"2"}]}');
  assert.deepEqual(events, ['landstar-data-changed']);
});

test('echoes of this browser\'s own saves never roll back a newer local list', async () => {
  const appData = [{ user_id: 'u1', key: ordersKey, value: '{"RXO":[]}' }];
  const { sync, localStorage, events } = setup(appData);
  await sync.startCloudSync('u1');
  localStorage.setItem(ordersKey, '{"RXO":[{"id":"1"}]}');
  await sync.flushCloudSyncNow();
  const firstSave = appData[0].value;
  localStorage.setItem(ordersKey, '{"RXO":[{"id":"1"},{"id":"2"}]}');
  await sync.flushCloudSyncNow();
  // The echo of the first save arrives late.
  assert.equal(sync.applyRemoteValue(ordersKey, firstSave), false);
  assert.equal(sync.applyRemoteValue(ordersKey, undefined), false);
  assert.equal(localStorage.getItem(ordersKey), '{"RXO":[{"id":"1"},{"id":"2"}]}');
  // A different list from another browser is still taken.
  assert.equal(sync.applyRemoteValue(ordersKey, '{"RXO":[{"id":"9"}]}'), true);
  assert.equal(localStorage.getItem(ordersKey), '{"RXO":[{"id":"9"}]}');
  assert.deepEqual(events, ['landstar-data-changed']);
});

test('after the sync code is reloaded in place, saves still reach the cloud', async () => {
  const appData = [{ user_id: 'u1', key: ordersKey, value: '{"RXO":[]}' }];
  const { sync, localStorage, reload } = setup(appData);
  await sync.startCloudSync('u1');
  // A code update replaces the module: the old copy stops, the new one starts.
  sync.stopCloudSync();
  const fresh = reload();
  await fresh.startCloudSync('u1');
  localStorage.setItem(ordersKey, '{"RXO":[{"id":"1"}]}');
  await fresh.flushCloudSyncNow();
  assert.equal(appData[0].value, '{"RXO":[{"id":"1","syncAt":1000,"syncBase":0}]}');
});

test('phone storage full (about 5 MB): the workspace still loads, the app reads it, and saves still reach the cloud', async () => {
  const big = `{"Para":[${'{"id":"1"},'.repeat(20)}{"id":"2"}]}`;
  const appData = [{ user_id: 'u1', key: ordersKey, value: big }];
  const { sync, localStorage } = setup(appData, { maxValueLength: 100 });
  await sync.startCloudSync('u1');
  assert.equal(localStorage.getItem(ordersKey), big, 'kept in memory when the browser has no room');
  const bigger = big.replace('{"id":"2"}', '{"id":"2"},{"id":"3"}');
  localStorage.setItem(ordersKey, bigger);
  assert.equal(localStorage.getItem(ordersKey), bigger);
  await sync.flushCloudSyncNow();
  assert.equal(appData[0].value, big.replace('{"id":"2"}', '{"id":"2"},{"id":"3","syncAt":1000,"syncBase":0}'), 'saved to the cloud (the new load stamped)');
  localStorage.setItem(ordersKey, '{"RXO":[]}');
  assert.equal(localStorage.getItem(ordersKey), '{"RXO":[]}', 'small again: back in browser storage');
  localStorage.removeItem(ordersKey);
  assert.equal(localStorage.getItem(ordersKey), null);
});

test('the big load list saves at most once a minute; small items still save right away', async () => {
  const appData = [{ user_id: 'u1', key: ordersKey, value: '{}' }, { user_id: 'u1', key: 'landstar_brokers', value: '[]' }];
  const { sync, localStorage, timers } = setup(appData);
  await sync.startCloudSync('u1');
  const bigList = n => JSON.stringify({ RXO: [{ id: String(n), note: 'x'.repeat(300 * 1024) }] });
  const runTimer = async () => { const timer = timers.pop(); timers.length = 0; await timer.fn(); await settle(); return timer; };
  localStorage.setItem(ordersKey, bigList(1));
  await runTimer();
  assert.equal(JSON.parse(appData[0].value).RXO[0].id, '1', 'the first big save goes out');
  localStorage.setItem(ordersKey, bigList(2));
  localStorage.setItem('landstar_brokers', '["Para"]');
  await runTimer();
  assert.equal(appData[1].value, '["Para"]', 'the customer list saves right away');
  assert.equal(JSON.parse(appData[0].value).RXO[0].id, '1', 'the second big save waits');
  assert.ok(timers.at(-1).ms > 50 * 1000, 'retried when its minute is up');
  await sync.flushCloudSyncNow();
  assert.equal(JSON.parse(appData[0].value).RXO[0].id, '2', 'closing or hiding the tab saves it at once');
});


test('shared customers (SNB) stay out of the browser copy, but the app still reads and edits them', async () => {
  const snb = 'R X O 2429200 - SNB';
  const appData = [{ user_id: 'u1', key: ordersKey, value: '{"Para":[{"id":"p1"}]}' }];
  const tables = {
    shared_customers: [{ name: snb, owner_id: 'u1', load_order: '["s1","s2"]' }],
    shared_customer_members: [{ customer_name: snb, user_id: 'ivan' }],
    shared_loads: [{ customer_name: snb, load_id: 's1', data: '{"id":"s1"}' }, { customer_name: snb, load_id: 's2', data: '{"id":"s2"}' }],
    shared_lane_rates: []
  };
  const { sync, localStorage, store, appData: rows } = setup(appData, { tables });
  await sync.startCloudSync('u1');
  assert.deepEqual(JSON.parse(store.get(ordersKey)), { Para: [{ id: 'p1' }] }, 'browser copy has no SNB');
  const read = JSON.parse(localStorage.getItem(ordersKey));
  assert.deepEqual(read[snb].map(load => load.id), ['s1', 's2'], 'the app still sees SNB');
  assert.deepEqual(read.Para, [{ id: 'p1' }]);

  // The app saves the whole list with an SNB edit and a Para edit.
  localStorage.setItem(ordersKey, JSON.stringify({ Para: [{ id: 'p1' }, { id: 'p2' }], [snb]: [{ id: 's1' }, { id: 's2' }, { id: 's3' }] }));
  assert.deepEqual(JSON.parse(store.get(ordersKey)), { Para: [{ id: 'p1' }, { id: 'p2' }] });
  assert.deepEqual(JSON.parse(localStorage.getItem(ordersKey))[snb].map(load => load.id), ['s1', 's2', 's3']);

  // Another TMS tab saves its own copy (also without SNB): this tab takes it and keeps SNB.
  store.set(ordersKey, '{"Para":[{"id":"p9"}]}');
  const afterOtherTab = JSON.parse(localStorage.getItem(ordersKey));
  assert.deepEqual(afterOtherTab.Para, [{ id: 'p9' }]);
  assert.deepEqual(afterOtherTab[snb].map(load => load.id), ['s1', 's2', 's3']);

  // The personal save never carries SNB, and nothing marks SNB loads for deletion.
  await sync.flushCloudSyncNow().catch(() => {});
  assert.ok(!rows[0].value.includes(snb), 'SNB is never saved into the personal list');

  localStorage.removeItem(ordersKey);
  assert.equal(localStorage.getItem(ordersKey), null);
});

test('without shared customers the browser copy is the whole list, as before', async () => {
  const appData = [{ user_id: 'u1', key: ordersKey, value: '{"Para":[{"id":"p1"}]}' }];
  const { sync, localStorage, store } = setup(appData);
  await sync.startCloudSync('u1');
  assert.equal(store.get(ordersKey), '{"Para":[{"id":"p1"}]}');
  assert.equal(localStorage.getItem(ordersKey), '{"Para":[{"id":"p1"}]}');
});
// Daniel 2026-12-10 ("make my TMS faster"): a teammate's change is applied by itself instead of every
// change reading all 8,300 shared loads again; this TMS's own saves coming back change nothing.
test('shared changes are applied one by one; anything unusual reads everything again', () => {
  const { sync } = setup([]);
  const snb = 'R X O 2429200 - SNB';
  const shared = () => ({ [snb]: { ownerId: 'u1', memberIds: [], loadOrder: ['s1'], loads: { s1: '{"id":"s1"}' }, rates: {} } });
  const load = (event, row) => ({ table: 'shared_loads', payload: event === 'DELETE' ? { eventType: event, old: row } : { eventType: event, new: row } });

  // Its own save coming back: nothing changed, nothing to rebuild.
  let target = shared();
  assert.equal(sync.applySharedBatch([load('UPDATE', { customer_name: snb, load_id: 's1', data: '{"id":"s1"}' })], target), false);

  // A teammate's edit and a new load, in one burst.
  target = shared();
  assert.equal(sync.applySharedBatch([
    load('UPDATE', { customer_name: snb, load_id: 's1', data: '{"id":"s1","truck":"437029"}' }),
    load('INSERT', { customer_name: snb, load_id: 's2', data: '{"id":"s2"}' })
  ], target), true);
  assert.deepEqual(target[snb].loads, { s1: '{"id":"s1","truck":"437029"}', s2: '{"id":"s2"}' });

  // A removed load (the message carries only its key).
  assert.equal(sync.applySharedBatch([load('DELETE', { customer_name: snb, load_id: 's2' })], target), true);
  assert.deepEqual(Object.keys(target[snb].loads), ['s1']);
  assert.equal(sync.applySharedBatch([load('DELETE', { customer_name: snb, load_id: 'gone' })], target), false);

  // A rate and a new load order.
  assert.equal(sync.applySharedBatch([{ table: 'shared_lane_rates', payload: { eventType: 'INSERT', new: { customer_name: snb, rate_key: 'k', rate: '2500' } } }], target), true);
  assert.equal(target[snb].rates.k, '2500');
  assert.equal(sync.applySharedBatch([{ table: 'shared_customers', payload: { eventType: 'UPDATE', new: { name: snb, owner_id: 'u1', load_order: '["s1","s9"]' } } }], target), true);
  assert.equal(JSON.stringify(target[snb].loadOrder), '["s1","s9"]');

  // Read everything: a customer this TMS does not have, a new member, a message without its data.
  assert.equal(sync.applySharedBatch([load('UPDATE', { customer_name: 'COOLM 2698845 - VAN', load_id: 'c1', data: '{}' })], shared()), 'full');
  assert.equal(sync.applySharedBatch([{ table: 'shared_customer_members', payload: { eventType: 'INSERT', new: { customer_name: snb, user_id: 'olga' } } }], shared()), 'full');
  assert.equal(sync.applySharedBatch([load('UPDATE', { customer_name: snb, load_id: 's1' })], shared()), 'full');
  assert.equal(sync.applySharedBatch([{ table: 'shared_customers', payload: { eventType: 'UPDATE', new: { name: snb, owner_id: 'ivan', load_order: '["s1"]' } } }], shared()), 'full');
});

test('a list the browser refused once is kept in memory straight away, without trying again', async () => {
  const appData = [{ user_id: 'u1', key: ordersKey, value: '{"Para":[]}' }];
  let tries = 0;
  const { sync, localStorage, store } = setup(appData, { maxValueLength: 40 });
  await sync.startCloudSync('u1');
  const big = JSON.stringify({ Para: [{ id: 'p1', notes: 'x'.repeat(60) }] });
  const realSet = store.set.bind(store);
  store.set = (key, value) => { if (key === ordersKey) tries += 1; return realSet(key, value); };
  localStorage.setItem(ordersKey, big); // refused: kept in memory
  localStorage.setItem(ordersKey, big.replace('p1', 'p2')); // as long: not tried again
  assert.equal(JSON.parse(localStorage.getItem(ordersKey)).Para[0].id, 'p2', 'the app reads the newest copy');
  localStorage.setItem(ordersKey, '{"Para":[]}'); // much shorter: tried, and it fits
  assert.equal(store.get(ordersKey), '{"Para":[]}');
  assert.equal(localStorage.getItem(ordersKey), '{"Para":[]}');
  assert.equal(tries, 1, 'only the short list reached the browser store');
});

test('12/17 RXO 25021572: two sessions on one account - the session with the old copy keeps the booking', async () => {
  const flat = 'R X O 2429200 - Flat';
  const appData = [{ user_id: 'u1', key: ordersKey, value: JSON.stringify({ [flat]: [{ id: '25021572', status: 'OFFER', driver: 'Greg' }] }) }];
  const a = setup(appData);
  const b = setup(appData);
  await a.sync.startCloudSync('u1');
  await b.sync.startCloudSync('u1');
  // Session A books the load and saves.
  a.localStorage.setItem(ordersKey, JSON.stringify({ [flat]: [{ id: '25021572', status: 'BOOKED', driver: 'Greg', truck: '581822' }] }));
  await a.sync.flushCloudSyncNow();
  const bookedSave = appData[0].value;
  // Session B, still on the OFFER, has its own unsaved change when A's save reaches it.
  b.localStorage.setItem(ordersKey, JSON.stringify({ [flat]: [{ id: '25021572', status: 'OFFER', driver: 'Greg', landstarOffBoardAt: 'x' }] }));
  b.sync.applyRemoteValue(ordersKey, bookedSave);
  const shownInB = JSON.parse(b.localStorage.getItem(ordersKey))[flat][0];
  assert.equal(shownInB.status, 'BOOKED');
  assert.equal(shownInB.landstarOffBoardAt, 'x');
  await b.sync.flushCloudSyncNow();
  const saved = JSON.parse(appData[0].value)[flat][0];
  assert.equal(saved.status, 'BOOKED', 'B\'s save keeps the booking');
  assert.equal(saved.truck, '581822');
  assert.equal(saved.landstarOffBoardAt, 'x');
  // A takes B's save in: still booked, with B's change.
  a.sync.applyRemoteValue(ordersKey, appData[0].value);
  const shownInA = JSON.parse(a.localStorage.getItem(ordersKey))[flat][0];
  assert.equal(shownInA.status, 'BOOKED');
  assert.equal(shownInA.landstarOffBoardAt, 'x');
});

test('12/17: an older copy saved by the other session (it never saw the booking) does not un-book it', async () => {
  const flat = 'R X O 2429200 - Flat';
  const appData = [{ user_id: 'u1', key: ordersKey, value: JSON.stringify({ [flat]: [{ id: '25021572', status: 'OFFER' }] }) }];
  let now = 1000;
  const clock = () => (now += 100);
  const a = setup(appData, { clock });
  const b = setup(appData, { clock });
  await a.sync.startCloudSync('u1');
  await b.sync.startCloudSync('u1');
  // B saves first, so both start from a stamped OFFER.
  b.localStorage.setItem(ordersKey, JSON.stringify({ [flat]: [{ id: '25021572', status: 'OFFER', driver: 'Greg' }] }));
  await b.sync.flushCloudSyncNow();
  a.sync.applyRemoteValue(ordersKey, appData[0].value);
  // A books and saves; B never gets that save and saves its own change on the OFFER.
  a.localStorage.setItem(ordersKey, JSON.stringify({ [flat]: [{ id: '25021572', status: 'BOOKED', driver: 'Greg', truck: '581822' }] }));
  await a.sync.flushCloudSyncNow();
  b.localStorage.setItem(ordersKey, JSON.stringify({ [flat]: [{ id: '25021572', status: 'OFFER', driver: 'Greg', landstarOffBoardAt: 'x' }] }));
  await b.sync.flushCloudSyncNow();
  // B's save reaches A.
  a.sync.applyRemoteValue(ordersKey, appData[0].value);
  const shownInA = JSON.parse(a.localStorage.getItem(ordersKey))[flat][0];
  assert.equal(shownInA.status, 'BOOKED');
  assert.equal(shownInA.truck, '581822');
  assert.equal(shownInA.landstarOffBoardAt, 'x');
  await a.sync.flushCloudSyncNow();
  assert.equal(JSON.parse(appData[0].value)[flat][0].status, 'BOOKED', 'the booking goes up again');
});

test('12/17: two other big items changed every minute no longer keep the load list from saving', async () => {
  const appData = [{ user_id: 'u1', key: ordersKey, value: '{}' }, { user_id: 'u1', key: 'landstar_rateHistory', value: '{}' }, { user_id: 'u1', key: 'landstar_exportedLoads', value: '[]' }];
  const { sync, localStorage, timers } = setup(appData);
  await sync.startCloudSync('u1');
  const runTimer = async () => { const timer = timers.pop(); timers.length = 0; await timer.fn(); await settle(); };
  const big = (n, size) => JSON.stringify({ n, pad: 'x'.repeat(size * 1024) });
  localStorage.setItem('landstar_rateHistory', big(1, 300));
  localStorage.setItem('landstar_exportedLoads', JSON.stringify([{ n: 1, pad: 'y'.repeat(400 * 1024) }]));
  localStorage.setItem(ordersKey, JSON.stringify({ Para: [{ id: '2296909', status: 'BOOKED', pad: 'z'.repeat(500 * 1024) }] }));
  await runTimer();
  assert.equal(JSON.parse(appData[0].value).Para[0].status, 'BOOKED', 'the load list goes up with the others');
  assert.equal(JSON.parse(appData[1].value).n, 1);
  assert.equal(JSON.parse(appData[2].value)[0].n, 1);
});
