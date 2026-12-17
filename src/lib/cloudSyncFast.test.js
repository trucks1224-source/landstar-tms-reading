// ⚡ The cloud sync working from the pieces of the load list (cloudSync.js fastOrders, ordersJson.js; Daniel
// 2026-12-14 "Speed first") must do exactly what the long way does: two copies of the sync, one each way, are
// driven through the same random saves, teammate changes and refreshes, and everything they leave behind is
// compared: the list the TMS reads, the browser's own copy, the database tables and the "list changed" signals.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { transform } from 'esbuild';
import * as ordersJson from './ordersJson.js';
import * as sharedLoadsCache from './sharedLoadsCache.js';
import * as ordersMerge from './ordersMerge.js';
import { slimLoad } from '../app/slimLoads.js';

const source = await readFile(new URL('./cloudSync.js', import.meta.url), 'utf8');
const { code: moduleCode } = await transform(source, { loader: 'js', format: 'cjs' });
const code = `(function (module, exports) {\n${moduleCode}\n})(module, module.exports);`;
const ordersKey = 'landstar_customerOrdersMap';
const settle = () => new Promise(resolve => setImmediate(resolve));

// An in-memory database that answers the calls cloudSync makes.
function makeDb(tables) {
  const keyColumns = { app_data: ['user_id', 'key'], shared_loads: ['customer_name', 'load_id'], shared_lane_rates: ['customer_name', 'rate_key'], shared_customers: ['name'], shared_customer_members: ['customer_name', 'user_id'] };
  const from = table => {
    const rows = tables[table] || (tables[table] = []);
    const filters = [];
    const orders = [];
    let mode = 'select';
    let values = null;
    let head = false;
    const matching = () => rows.filter(row => filters.every(filter => filter(row)));
    const sorted = () => [...matching()].sort((a, b) => {
      for (const column of orders) {
        if (a[column] < b[column]) return -1;
        if (a[column] > b[column]) return 1;
      }
      return 0;
    });
    const run = () => {
      if (mode === 'update') { matching().forEach(row => Object.assign(row, values)); return { error: null }; }
      if (mode === 'delete') {
        const gone = new Set(matching());
        for (let index = rows.length - 1; index >= 0; index -= 1) if (gone.has(rows[index])) rows.splice(index, 1);
        return { error: null };
      }
      if (head) return { count: matching().length, error: null };
      return { data: sorted().map(row => ({ ...row })), error: null };
    };
    const builder = {
      select(_columns, options) { if (options?.head) head = true; return builder; },
      eq(column, value) { filters.push(row => row[column] === value); return builder; },
      in(column, list) { filters.push(row => list.includes(row[column])); return builder; },
      order(column) { orders.push(column); return builder; },
      range: async (start, end) => ({ data: sorted().slice(start, end + 1).map(row => ({ ...row })), error: null }),
      async maybeSingle() { return { data: matching()[0] ? { ...matching()[0] } : null, error: null }; },
      update(next) { mode = 'update'; values = next; return builder; },
      delete() { mode = 'delete'; return builder; },
      async insert(newRows) { [].concat(newRows).forEach(row => rows.push({ ...row })); return { error: null }; },
      async upsert(newRows) {
        const columns = keyColumns[table];
        newRows.forEach(newRow => {
          const existing = rows.find(row => columns.every(column => row[column] === newRow[column]));
          if (existing) Object.assign(existing, newRow);
          else rows.push({ ...newRow });
        });
        return { error: null };
      },
      then(resolve, reject) { return Promise.resolve(run()).then(resolve, reject); }
    };
    return builder;
  };
  return from;
}

function setup(tables, { maxValueLength = Infinity, fast = true } = {}) {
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
    __tmsSyncClock: () => 1000,
    localStorage,
    dispatchEvent: event => events.push(event.type),
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {}
  };
  const supabase = {
    from: makeDb(tables),
    channel() {
      const channel = { on(_type, _filter, handler) { handlers.push(handler); return channel; }, subscribe: () => channel };
      return channel;
    },
    removeChannel() {}
  };
  const ctx = {
    module: { exports: {} }, window, Storage, console: { ...console, warn() {} },
    Event: class { constructor(type) { this.type = type; } },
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
  const sync = ctx.module.exports;
  // The long way is chosen the way the TMS chooses it: My Settings' fastSaves: false, read when the sync starts.
  tables.app_data.push({ user_id: 'u1', key: 'landstar_profile', value: JSON.stringify(fast ? { phone: '5551234' } : { phone: '5551234', fastSaves: false }) });
  // Runs what the sync left on its timers (its delayed saves and "apply the teammate changes").
  const drain = async () => {
    for (let round = 0; round < 6 && timers.length; round += 1) {
      const due = timers.splice(0, timers.length);
      for (const timer of due) timer.fn();
      await settle();
      await settle();
    }
    timers.length = 0;
  };
  // Only what was put on the timers since `mark` (a teammate's change arriving before this TMS's own save
  // has gone out: the save's timer stays waiting).
  const drainSince = async mark => {
    const due = timers.splice(mark, timers.length - mark);
    for (const timer of due) timer.fn();
    await settle();
    await settle();
  };
  return { sync, localStorage, store, events, handlers, tables, timers, drain, drainSince };
}

function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const pick = (random, list) => list[Math.floor(random() * list.length)];
const SNB = 'R X O 2429200 - SNB';
const VAN = 'R X O 2429200 - VAN';
let serial = 0;
const newLoad = (random, prefix) => {
  serial += 1;
  const id = random() < 0.5 ? `${prefix}${serial}` : String(24000000 + serial);
  return {
    brokerable: 'false', id, status: pick(random, ['OPEN', 'ENT', 'BOOKED']), route: `A, GA → B${serial}, PA`, rateInput: String(900 + serial),
    ...(random() < 0.5 ? { rateSource: 'dat-api', datRate: { perMile: { rate: 2, low: 1, high: 3 }, mileage: 500, reports: 2 } } : {}),
    ...(random() < 0.4 ? { landstarPosting: { originZip: '30303', weight: 33232, refreshDetails: ['A', 'GA', ''] } } : {})
  };
};

// The same starting database for both copies.
function startTables(random, { sharedOwner = true } = {}) {
  const snbLoads = Array.from({ length: 6 }, () => newLoad(random, 's'));
  const vanLoads = Array.from({ length: 5 }, () => newLoad(random, 'v'));
  const personal = { 'Para 1522166 - HAZ': Array.from({ length: 4 }, () => newLoad(random, 'p')), AMERI: [newLoad(random, 'a')] };
  // A teammate's own loads under a shared name join that list.
  if (random() < 0.4) personal[SNB] = [newLoad(random, 'mine')];
  const row = (name, load, text) => ({ customer_name: name, load_id: String(load.id), data: text ?? JSON.stringify(load) });
  return {
    app_data: [
      { user_id: 'u1', key: ordersKey, value: JSON.stringify(personal) },
      { user_id: 'u1', key: 'landstar_brokers', value: JSON.stringify(Object.keys(personal)) }
    ],
    shared_customers: [
      { name: SNB, owner_id: sharedOwner ? 'u1' : 'ivan', load_order: JSON.stringify(snbLoads.map(load => String(load.id)).reverse()) },
      { name: VAN, owner_id: 'u1', load_order: '[]' }
    ],
    shared_customer_members: [{ customer_name: SNB, user_id: 'ivan' }],
    shared_loads: [
      ...snbLoads.map((load, index) => row(SNB, load, index === 1 ? JSON.stringify(load, null, 1) : undefined)), // one row spaced the way the database writes jsonb
      ...vanLoads.map(load => row(VAN, load)),
      { customer_name: VAN, load_id: 'broken', data: '{not json' },
      { customer_name: VAN, load_id: 'nothing', data: 'null' }
    ],
    shared_lane_rates: [{ customer_name: SNB, rate_key: JSON.stringify([SNB, 'A', 'GA']), rate: '2500' }]
  };
}

// What the TMS does to its list between two saves.
function changeState(random, state) {
  const next = { ...state };
  const names = Object.keys(next).filter(name => Array.isArray(next[name]));
  for (let turn = 0; turn < 1 + Math.floor(random() * 3); turn += 1) {
    const name = pick(random, names);
    const list = next[name];
    const kind = Math.floor(random() * 8);
    if (kind === 0 || !list.length) next[name] = [...list, newLoad(random, 'n')];
    else if (kind === 1) next[name] = list.filter((_, index) => index !== Math.floor(random() * list.length));
    else if (kind === 2) next[name] = [...list].reverse();
    else if (kind === 3) { const at = Math.floor(random() * list.length); next[name] = list.map((load, index) => (index === at ? { ...load, status: 'BOOKED', truck: String(serial += 1) } : load)); }
    else if (kind === 4) { const at = Math.floor(random() * list.length); if (list[at]) list[at].rateInput = String(serial += 1); } // in place
    else if (kind === 5) next[name] = [...list, { ...list[0] }]; // the same id twice
    else if (kind === 6) next[name] = [...list, { noId: true }, null];
    else next[`New ${Math.floor(random() * 3)}`] = [newLoad(random, 'x')];
  }
  if (random() < 0.1) next.odd = { not: 'a list' };
  return next;
}

// What a teammate does in the database, with the messages realtime sends about it.
function teammateChange(random, tables) {
  const messages = [];
  for (let turn = 0; turn < 1 + Math.floor(random() * 3); turn += 1) {
    const name = pick(random, [SNB, VAN]);
    const rows = tables.shared_loads.filter(row => row.customer_name === name);
    const kind = Math.floor(random() * 6);
    if (kind === 0 || !rows.length) {
      const load = newLoad(random, 't');
      const row = { customer_name: name, load_id: String(load.id), data: JSON.stringify(load) };
      tables.shared_loads.push(row);
      messages.push({ table: 'shared_loads', payload: { eventType: 'INSERT', new: { ...row } } });
    } else if (kind === 1) {
      const row = pick(random, rows);
      tables.shared_loads.splice(tables.shared_loads.indexOf(row), 1);
      messages.push({ table: 'shared_loads', payload: { eventType: 'DELETE', old: { customer_name: name, load_id: row.load_id } } });
    } else if (kind === 2) {
      const customer = tables.shared_customers.find(item => item.name === name);
      customer.load_order = JSON.stringify(rows.map(row => row.load_id).sort(() => random() - 0.5));
      messages.push({ table: 'shared_customers', payload: { eventType: 'UPDATE', new: { ...customer } } });
    } else {
      const row = pick(random, rows);
      let load = null;
      try { load = JSON.parse(row.data); } catch { load = null; }
      if (!load || typeof load !== 'object') continue;
      load.truck = String(serial += 1);
      // Sometimes written the way the database's own tools write it (spaces, other key order).
      row.data = kind === 3 ? JSON.stringify(load, null, 2) : JSON.stringify(load);
      messages.push({ table: 'shared_loads', payload: { eventType: 'UPDATE', new: { ...row } } });
    }
  }
  return messages;
}

const tableIndex = { shared_customers: 1, shared_customer_members: 2, shared_loads: 3, shared_lane_rates: 4 };
const plainTables = tables => JSON.stringify({
  app_data: tables.app_data.filter(row => row.key !== 'landstar_profile').map(({ user_id, key, value }) => ({ user_id, key, value })).sort((a, b) => a.key.localeCompare(b.key)),
  shared_loads: tables.shared_loads.map(({ customer_name, load_id, data }) => ({ customer_name, load_id, data })).sort((a, b) => `${a.customer_name}|${a.load_id}`.localeCompare(`${b.customer_name}|${b.load_id}`)),
  shared_customers: tables.shared_customers.map(({ name, owner_id, load_order }) => ({ name, owner_id, load_order })),
  shared_lane_rates: tables.shared_lane_rates.map(({ customer_name, rate_key, rate }) => ({ customer_name, rate_key, rate }))
});

async function runScenario(seed, { maxValueLength }) {
  const random = seeded(seed);
  serial = seed * 1000;
  const startText = JSON.stringify(startTables(random));
  const fast = setup(JSON.parse(startText), { maxValueLength, fast: true });
  const slow = setup(JSON.parse(startText), { maxValueLength, fast: false });
  const both = [fast, slow];
  const same = label => {
    assert.equal(fast.localStorage.getItem(ordersKey), slow.localStorage.getItem(ordersKey), `the list the TMS reads, ${label}`);
    assert.equal(fast.store.get(ordersKey), slow.store.get(ordersKey), `the browser's own copy, ${label}`);
    assert.deepEqual(fast.events, slow.events, `"list changed" signals, ${label}`);
    assert.equal(fast.localStorage.getItem('landstar_brokers'), slow.localStorage.getItem('landstar_brokers'), `customer list, ${label}`);
  };
  ordersJson.forgetOrderTexts();
  for (const copy of both) {
    await copy.sync.startCloudSync('u1');
    copy.sync.subscribeToRemoteChanges('u1');
  }
  same(`seed ${seed} start`);
  const isShared = name => name === SNB || name === VAN;
  // The TMS's own list (objects), as it would hold it after reading what the sync gave it.
  let state = JSON.parse(fast.localStorage.getItem(ordersKey));
  for (let step = 0; step < 14; step += 1) {
    const label = `seed ${seed} step ${step}`;
    const action = Math.floor(random() * 7);
    if (action === 6) {
      // Another tab of this TMS writes its own copy straight into the browser's storage (its personal
      // accounts only, as the browser holds them); this tab's sync never saw that text being written.
      const theirs = Object.fromEntries(Object.entries(changeState(random, state)).filter(([name]) => !isShared(name)));
      for (const copy of both) copy.store.set(ordersKey, JSON.stringify(theirs));
      same(`${label} after another tab wrote`);
      // ... and then this tab puts its list together again: after a teammate change, or with nothing new in
      // the cloud at all (its regular full check).
      assert.equal(plainTables(fast.tables), plainTables(slow.tables), `the database before a teammate change, ${label}`);
      const messages = random() < 0.5 ? teammateChange(random, fast.tables)
        : [{ table: 'shared_customer_members', payload: { eventType: 'INSERT', new: { customer_name: SNB, user_id: 'olga' } } }];
      slow.tables.shared_loads = JSON.parse(JSON.stringify(fast.tables.shared_loads));
      slow.tables.shared_customers = JSON.parse(JSON.stringify(fast.tables.shared_customers));
      for (const copy of both) {
        messages.forEach(message => copy.handlers[tableIndex[message.table]](JSON.parse(JSON.stringify(message.payload))));
        await copy.drain();
      }
      same(`${label} after another tab wrote and this tab put its list together again`);
      state = JSON.parse(fast.localStorage.getItem(ordersKey));
    } else if (action <= 2) {
      // The TMS saves its list.
      state = changeState(random, state);
      // Mostly with its pieces (ordersJson.js), sometimes as bare text (an older tab, a restore).
      const text = random() < 0.8 ? ordersJson.rememberParts(ordersJson.encodeOrders(state, isShared, slimLoad)).text : JSON.stringify(state);
      for (const copy of both) copy.localStorage.setItem(ordersKey, text);
      same(`${label} after a save`);
    } else if (action === 3) {
      // A teammate changes shared loads; realtime tells both copies.
      assert.equal(plainTables(fast.tables), plainTables(slow.tables), `the database before a teammate change, ${label}`);
      const messages = teammateChange(random, fast.tables);
      // The same change in the other copy's database.
      slow.tables.shared_loads = JSON.parse(JSON.stringify(fast.tables.shared_loads));
      slow.tables.shared_customers = JSON.parse(JSON.stringify(fast.tables.shared_customers));
      // Half the time the change arrives while this TMS's own last save is still waiting to go out.
      const early = random() < 0.5;
      for (const copy of both) {
        const mark = copy.timers.length;
        messages.forEach(message => copy.handlers[tableIndex[message.table]](JSON.parse(JSON.stringify(message.payload))));
        if (early) await copy.drainSince(mark);
        else await copy.drain();
      }
      same(`${label} after a teammate change`);
      state = JSON.parse(fast.localStorage.getItem(ordersKey));
    } else if (action === 4) {
      // Everything is saved; both databases must hold the same.
      for (const copy of both) { await copy.sync.flushCloudSyncNow(); await copy.drain(); await copy.sync.flushCloudSyncNow(); }
      assert.equal(plainTables(fast.tables), plainTables(slow.tables), `the database, ${label}`);
      same(`${label} after saving to the cloud`);
    } else {
      // A message the sync cannot place makes it read everything again.
      for (const copy of both) {
        copy.handlers[tableIndex.shared_customer_members]({ eventType: 'INSERT', new: { customer_name: SNB, user_id: 'olga' } });
        await copy.drain();
      }
      same(`${label} after reading everything again`);
      state = JSON.parse(fast.localStorage.getItem(ordersKey));
    }
  }
  for (const copy of both) { await copy.sync.flushCloudSyncNow(); await copy.drain(); await copy.sync.flushCloudSyncNow(); }
  assert.equal(plainTables(fast.tables), plainTables(slow.tables), `the database at the end, seed ${seed}`);
  same(`seed ${seed} end`);
  // The comparison means something only while the two copies really work the two ways.
  assert.equal(fast.sync.fastOrdersOn(), true);
  assert.equal(slow.sync.fastOrdersOn(), false);
}

test('working from the pieces leaves exactly what the long way leaves (browser storage has room)', async () => {
  for (let seed = 1; seed <= 40; seed += 1) await runScenario(seed, { maxValueLength: Infinity });
});

test('working from the pieces leaves exactly what the long way leaves (storage full: the list is kept in memory)', async () => {
  for (let seed = 101; seed <= 130; seed += 1) await runScenario(seed, { maxValueLength: 600 });
});

// The two things a random run rarely lines up, each on its own.
async function pair(tables, run) {
  const text = JSON.stringify(tables);
  const out = [];
  for (const fast of [true, false]) {
    ordersJson.forgetOrderTexts();
    const copy = setup(JSON.parse(text), { fast });
    await copy.sync.startCloudSync('u1');
    copy.sync.subscribeToRemoteChanges('u1');
    await run(copy);
    assert.equal(copy.sync.fastOrdersOn(), fast);
    out.push({ list: copy.localStorage.getItem(ordersKey), events: copy.events, tables: plainTables(copy.tables) });
  }
  assert.equal(out[0].list, out[1].list);
  assert.deepEqual(out[0].events, out[1].events);
  assert.equal(out[0].tables, out[1].tables);
  return JSON.parse(out[0].list);
}

test('a teammate change arriving before this TMS\'s own save went out keeps what this TMS changed', async () => {
  const tables = {
    app_data: [{ user_id: 'u1', key: ordersKey, value: '{"Para":[{"id":"p1"}]}' }],
    shared_customers: [{ name: SNB, owner_id: 'u1', load_order: '["s1","s2"]' }],
    shared_customer_members: [],
    shared_loads: [{ customer_name: SNB, load_id: 's1', data: '{"id":"s1"}' }, { customer_name: SNB, load_id: 's2', data: '{"id":"s2"}' }],
    shared_lane_rates: []
  };
  const list = await pair(tables, async copy => {
    // This TMS books s1, adds s3 and removes s2; nothing has reached the database yet.
    const state = { Para: [{ id: 'p1' }], [SNB]: [{ id: 's3', status: 'OPEN' }, { id: 's1', truck: '437029' }] };
    copy.localStorage.setItem(ordersKey, ordersJson.rememberParts(ordersJson.encodeOrders(state, name => name === SNB, slimLoad)).text);
    // A teammate adds s4 meanwhile.
    const mark = copy.timers.length;
    copy.tables.shared_loads.push({ customer_name: SNB, load_id: 's4', data: '{"id":"s4"}' });
    copy.handlers[tableIndex.shared_loads]({ eventType: 'INSERT', new: { customer_name: SNB, load_id: 's4', data: '{"id":"s4"}' } });
    await copy.drainSince(mark);
  });
  assert.deepEqual(list[SNB], [{ id: 's3', status: 'OPEN' }, { id: 's1', truck: '437029' }, { id: 's4' }]);
});

test('loads the saved order does not name keep the order this TMS shows them in', async () => {
  const tables = {
    app_data: [{ user_id: 'u1', key: ordersKey, value: '{}' }],
    // The order was never saved for this customer.
    shared_customers: [{ name: VAN, owner_id: 'u1', load_order: '[]' }],
    shared_customer_members: [],
    shared_loads: ['24000009', 'b', 'a', '24000002'].map(id => ({ customer_name: VAN, load_id: id, data: JSON.stringify({ id }) })),
    shared_lane_rates: []
  };
  const list = await pair(tables, async copy => {
    // Another tab of this TMS left the list in its own order (bare text, no pieces).
    copy.store.set(ordersKey, '{}');
    const shown = { [VAN]: ['b', '24000009', 'a', '24000002'].map(id => ({ id })) };
    copy.localStorage.setItem(ordersKey, JSON.stringify(shown));
    await copy.sync.flushCloudSyncNow();
    // The saved order is lost again (an older TMS wrote it), and a teammate adds a load.
    copy.tables.shared_customers[0].load_order = '[]';
    copy.handlers[tableIndex.shared_customers]({ eventType: 'UPDATE', new: { name: VAN, owner_id: 'u1', load_order: '[]' } });
    copy.tables.shared_loads.push({ customer_name: VAN, load_id: '24000001', data: '{"id":"24000001"}' });
    copy.handlers[tableIndex.shared_loads]({ eventType: 'INSERT', new: { customer_name: VAN, load_id: '24000001', data: '{"id":"24000001"}' } });
    await copy.drain();
  });
  assert.deepEqual(list[VAN].map(load => load.id), ['b', '24000009', 'a', '24000002', '24000001']);
});

test('a teammate changing one shared load reads one load, and an unchanged list is not written or signalled again', async () => {
  const random = seeded(5);
  serial = 5000;
  ordersJson.forgetOrderTexts();
  const copy = setup(startTables(random), { fast: true });
  await copy.sync.startCloudSync('u1');
  copy.sync.subscribeToRemoteChanges('u1');
  const before = copy.localStorage.getItem(ordersKey);
  // This TMS's own save comes back from realtime unchanged.
  const row = copy.tables.shared_loads.find(item => item.customer_name === VAN);
  copy.handlers[tableIndex.shared_loads]({ eventType: 'UPDATE', new: { ...row } });
  await copy.drain();
  assert.deepEqual(copy.events, [], 'nothing changed: no signal');
  assert.equal(copy.localStorage.getItem(ordersKey), before);
  // A teammate changes one load.
  const load = { ...JSON.parse(row.data), truck: '437029' };
  row.data = JSON.stringify(load);
  copy.handlers[tableIndex.shared_loads]({ eventType: 'UPDATE', new: { ...row } });
  await copy.drain();
  assert.deepEqual(copy.events, ['landstar-data-changed']);
  const after = copy.localStorage.getItem(ordersKey);
  assert.equal(JSON.parse(after)[VAN].find(item => item.id === load.id).truck, '437029');
  // Its pieces travel with the text: every other load's text is the very text it was.
  const parts = ordersJson.partsOf(after);
  assert.ok(parts && parts.exact);
  const van = parts.entries.find(entry => entry.name === VAN);
  assert.equal(van.jsons.filter(json => json.includes('437029')).length, 1);
});
