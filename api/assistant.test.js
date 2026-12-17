import test from 'node:test';
import assert from 'node:assert/strict';
import { processAssistant } from './assistant.js';
import { TMS_OWNER_ID } from '../src/lib/teamAdmin.js';

test('the assistant: owner only, gets the current loads, returns the answer', async () => {
  const saved = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'test';
  try {
    const db = { auth: { getUser: async token => ({ data: { user: { id: token === 'owner' ? TMS_OWNER_ID : 'teammate' } } }) } };
    const loadOrders = async () => ({ A: [{ id: '1', status: 'OPEN', origCity: 'LAREDO', origSt: 'TX', destCity: 'EDISON', destSt: 'NJ', pickupTime: '11/30/2026' }] });
    let asked = null;
    const ask = async input => { asked = input; return { reply: 'One load open: Laredo to Edison.', action: { type: 'none' } }; };
    let userAsked = '';
    const loadUser = async (client, userId) => { userAsked = userId; return { B: [{ id: '2', status: 'OPEN', origCity: 'TOLEDO', origSt: 'OH', destCity: 'AKRON', destSt: 'OH', pickupTime: '11/30/2026' }] }; };
    const deps = { getClient: () => db, loadOrders, loadUser, ask, now: new Date(2026, 10, 28) };
    assert.equal((await processAssistant({ method: 'POST', authorization: '', body: { question: 'hi' } }, deps)).status, 401, 'signed-out: no');
    // Daniel 2026-11-29: teammates get it too, with only their own loads.
    const mine = await processAssistant({ method: 'POST', authorization: 'Bearer teammate', body: { question: 'What is open?', name: 'agent SNB' } }, deps);
    assert.equal(mine.status, 200);
    assert.equal(userAsked, 'teammate');
    assert.match(asked.loads.join(' '), /id=2/);
    assert.doesNotMatch(asked.loads.join(' '), /id=1/, "never Daniel's loads");
    assert.equal(asked.name, 'agent SNB');
    const result = await processAssistant({ method: 'POST', authorization: 'Bearer owner', body: { question: 'What is open?' } }, deps);
    assert.equal(result.status, 200);
    assert.match(result.body.reply, /Laredo/);
    assert.equal(asked.question, 'What is open?');
    assert.match(asked.loads[0], /id=1/);
  } finally {
    if (saved === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = saved;
  }
});

test('show_loads: the TMS fills the real count and the loads; other answers lose the {count} mark', async () => {
  const { withSearchResults, MAX_RESULTS } = await import('./assistant.js');
  const now = new Date(2026, 10, 30, 10, 0);
  const many = Array.from({ length: MAX_RESULTS + 5 }, (_, i) => ({ id: String(1000 + i), status: 'OPEN', origSt: 'GA', destSt: 'TX', pickupTime: '12/01/2026 0800' }));
  const orders = { 'R X O 2429200 - VAN': many, 'Para 1522166 - HAZ': [{ id: '9', status: 'OPEN', origSt: 'GA', destSt: 'OH', pickupTime: '12/01/2026 0800' }] };
  const answer = withSearchResults({ reply: '{count} open loads to Texas.', search: { destStates: ['TX'] }, action: { type: 'show_loads', loadIds: [] } }, orders, now);
  assert.equal(answer.reply, `${MAX_RESULTS + 5} open loads to Texas. Showing the first ${MAX_RESULTS}.`);
  assert.equal(answer.action.count, MAX_RESULTS + 5);
  assert.equal(answer.action.results.length, MAX_RESULTS);
  assert.deepEqual(answer.action.results[0], { customer: 'R X O 2429200 - VAN', loadId: '1000' });
  assert.equal(answer.search, undefined, 'the search itself is not sent to the page');
  const none = withSearchResults({ reply: 'Load 9 goes to Ohio.{count}', search: {}, action: { type: 'open_load', loadId: '9' } }, orders, now);
  assert.equal(none.reply, 'Load 9 goes to Ohio.');
  const noMark = withSearchResults({ reply: 'Here they are.', search: { destStates: ['OH'] }, action: { type: 'show_loads' } }, orders, now);
  assert.equal(noMark.reply, '1 load found. Here they are.');
});

test('shared customers (COOLM, AMERI...) are searched too (12/09: the COOLM load was not found)', async () => {
  const saved = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'test';
  try {
    const db = { auth: { getUser: async () => ({ data: { user: { id: TMS_OWNER_ID } } }) } };
    let asked = null;
    let sharedFor = '';
    const deps = {
      getClient: () => db, loadOrders: async () => ({}),
      loadShared: async (client, userId) => { sharedFor = userId; return { 'COOLM 2698845': [{ id: 'IMG-1-0', status: 'OPEN', origCity: 'BLYTHEVILLE', origSt: 'AR', destCity: 'PRINCE GEORGE', destSt: 'VA', pickupTime: '12/09/2026 0600' }] }; },
      ask: async input => { asked = input; return { reply: 'ok', action: { type: 'none' } }; }, now: new Date(2026, 11, 9)
    };
    await processAssistant({ method: 'POST', authorization: 'Bearer owner', body: { question: 'Blytheville to Prince George' } }, deps);
    assert.equal(sharedFor, TMS_OWNER_ID);
    assert.match(asked.loads.join(' '), /customer=COOLM 2698845 \| id=IMG-1-0/);
  } finally {
    if (saved === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = saved;
  }
});

test('Daniel\'s assistant gets the bot status; a teammate\'s never does (12/09)', async () => {
  const saved = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'test';
  try {
    const db = { auth: { getUser: async token => ({ data: { user: { id: token === 'owner' ? TMS_OWNER_ID : 'teammate' } } }) } };
    let asked = null;
    const deps = {
      getClient: () => db, loadOrders: async () => ({}), loadUser: async () => ({}), loadShared: async () => ({}),
      loadBots: async () => ['Rate worker: bad - Not running'],
      ask: async input => { asked = input; return { reply: 'ok', action: { type: 'none' } }; }, now: new Date(2026, 11, 9)
    };
    await processAssistant({ method: 'POST', authorization: 'Bearer owner', body: { question: 'where is my 5th bot' } }, deps);
    assert.deepEqual(asked.bots, ['Rate worker: bad - Not running']);
    await processAssistant({ method: 'POST', authorization: 'Bearer teammate', body: { question: 'bots?' } }, deps);
    assert.deepEqual(asked.bots, []);
  } finally {
    if (saved === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = saved;
  }
});

test('change_loads gets its loads from the same search as show_loads', async () => {
  const { withSearchResults } = await import('./assistant.js');
  const orders = { C: [
    { id: '1', status: 'OPEN', origCity: 'BLYTHEVILLE', origSt: 'AR', destCity: 'DALLAS', destSt: 'TX', pickupTime: '12/10/2026 0800' },
    { id: '2', status: 'OPEN', origCity: 'MEMPHIS', origSt: 'TN', destCity: 'DALLAS', destSt: 'TX', pickupTime: '12/10/2026 0800' }
  ] };
  const result = withSearchResults({ reply: '{count} loads will change.', search: { originCities: ['Blytheville'], destCities: ['Dallas'], statuses: [], originStates: [], destStates: [], pickupDates: [], equipment: '', customer: '', posted: '', minRate: '', maxRate: '', driver: '', sort: '' },
    action: { type: 'change_loads', bulk: 'set_rate', rate: '2300' } }, orders, new Date(2026, 11, 9));
  assert.equal(result.action.type, 'change_loads');
  assert.equal(result.action.count, 1);
  assert.deepEqual(result.action.results, [{ customer: 'C', loadId: '1' }]);
  assert.equal(result.reply, '1 loads will change.');
});

// Daniel 2026-12-10 ("it says the loads are not there"): the database answers 1,000 rows at a time, and
// the assistant used to read only the first answer (1,000 of 8,447 shared loads).
test('every shared load is read, however many there are', async () => {
  const { loadSharedOrders } = await import('./assistant.js');
  const rows = Array.from({ length: 2350 }, (_, i) => ({ customer_name: i % 2 ? 'R X O 2429200 - VAN' : 'COOLM 2698845 - FLAT', load_id: String(i), data: JSON.stringify({ id: String(i) }) }));
  let requests = 0;
  const table = name => {
    const builder = {
      select: (_columns, options) => { builder.head = Boolean(options?.head); return builder; },
      eq: () => builder, in: () => builder, order: () => builder,
      range: async (from, to) => { requests += 1; return { data: rows.slice(from, to + 1).slice(0, 1000), error: null }; },
      then: resolve => resolve(name === 'shared_customers' ? { data: [{ name: 'R X O 2429200 - VAN' }, { name: 'COOLM 2698845 - FLAT' }] }
        : name === 'shared_customer_members' ? { data: [] }
          : builder.head ? { count: rows.length, error: null } : { data: rows.slice(0, 1000), error: null })
    };
    return builder;
  };
  const db = { from: table };
  const orders = await loadSharedOrders(db, 'user-all-pages', 1000);
  assert.equal(orders['R X O 2429200 - VAN'].length + orders['COOLM 2698845 - FLAT'].length, 2350);
  assert.equal(requests, 3, 'three pages of 1,000');
  // A second question within a minute does not read them again; later it does.
  await loadSharedOrders(db, 'user-all-pages', 30 * 1000);
  assert.equal(requests, 3);
  await loadSharedOrders(db, 'user-all-pages', 62 * 1000);
  assert.equal(requests, 6);
  // No count from the database: page after page until a short one.
  const noCount = { from: name => { const b = table(name); const then = b.then; b.then = resolve => (b.head ? resolve({ count: null, error: null }) : then(resolve)); return b; } };
  requests = 0;
  const again = await loadSharedOrders(noCount, 'user-no-count', 1000);
  assert.equal(Object.values(again).flat().length, 2350);
  assert.equal(requests, 3);
  // A page that fails once is read again.
  let failed = 0;
  const flaky = { from: name => { const b = table(name); const range = b.range; b.range = async (from, to) => (from === 1000 && !failed++ ? { data: null, error: new Error('timeout') } : range(from, to)); return b; } };
  const third = await loadSharedOrders(flaky, 'user-flaky', 1000);
  assert.equal(Object.values(third).flat().length, 2350);
  assert.equal(failed, 2, 'the failed page was asked for twice');
});

test('shared accounts that cannot be read: the answer says so instead of "not found"', async () => {
  const saved = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'test';
  try {
    const db = { auth: { getUser: async () => ({ data: { user: { id: TMS_OWNER_ID } } }) } };
    const deps = { getClient: () => db, loadOrders: async () => ({ A: [{ id: '1', status: 'OPEN' }] }), loadBots: async () => [], ask: async () => ({ reply: 'I do not see that load.', action: { type: 'none' } }) };
    const broken = await processAssistant({ method: 'POST', authorization: 'Bearer owner', body: { question: 'who is on the Colony load' } }, { ...deps, loadShared: async () => { throw new Error('down'); } });
    assert.match(broken.body.reply, /could not read your shared accounts/);
    const fine = await processAssistant({ method: 'POST', authorization: 'Bearer owner', body: { question: 'who is on the Colony load' } }, { ...deps, loadShared: async () => ({}) });
    assert.equal(fine.body.reply, 'I do not see that load.');
  } finally {
    if (saved === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = saved;
  }
});

test('the page sends the lines itself: no loads are read here, and the page runs the search (12/11 "make my assistant faster")', async () => {
  const { clientContext } = await import('./assistant.js');
  const saved = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'test';
  try {
    const db = { auth: { getUser: async token => ({ data: { user: { id: token === 'owner' ? TMS_OWNER_ID : 'teammate' } } }) } };
    let read = 0;
    let asked = null;
    const deps = {
      getClient: () => db,
      loadOrders: async () => { read += 1; return {}; },
      loadUser: async () => { read += 1; return {}; },
      loadShared: async () => { read += 1; return {}; },
      loadBots: async () => ['upload bot: running'],
      ask: async input => { asked = input; return { reply: '{count} open loads to Texas.', search: { destStates: ['TX'], statuses: ['OPEN'] }, action: { type: 'show_loads' }, usage: { input: 5800, output: 240 } }; },
      now: new Date(2026, 11, 11)
    };
    const context = { lines: ['A | id=1 | OPEN | LAREDO, TX -> EDISON, NJ'], totals: ['A: 1 load'], places: [] };
    const result = await processAssistant({ method: 'POST', authorization: 'Bearer owner', body: { question: 'what is open to Texas', context } }, deps);
    assert.equal(result.status, 200);
    assert.equal(read, 0, 'nothing is read from the database');
    assert.deepEqual(asked.loads, context.lines);
    assert.deepEqual(asked.totals, context.totals);
    assert.deepEqual(asked.bots, ['upload bot: running'], 'Daniel still gets the bot status');
    assert.equal(result.body.clientSearch, true);
    assert.equal(result.body.reply, '{count} open loads to Texas.', 'the page fills the count from its own loads');
    assert.deepEqual(result.body.search.destStates, ['TX']);
    assert.equal('usage' in result.body, false);
    assert.deepEqual([result.body.timing.fromPage, result.body.timing.tokensIn, result.body.timing.tokensOut], [true, 5800, 240]);
    assert.ok(result.body.timing.totalMs >= 0 && result.body.timing.aiMs >= 0);
    // A teammate's page works the same way; a page that sends no lines gets the old path.
    const mate = await processAssistant({ method: 'POST', authorization: 'Bearer teammate', body: { question: 'what is open', context } }, deps);
    assert.equal(mate.body.clientSearch, true);
    assert.deepEqual(asked.bots, [], 'never the bot status');
    const old = await processAssistant({ method: 'POST', authorization: 'Bearer owner', body: { question: 'what is open to Texas' } }, deps);
    assert.equal(read, 2, 'own and shared loads are read');
    assert.equal(old.body.clientSearch, undefined);
    assert.equal(old.body.timing.fromPage, false);
    assert.match(old.body.reply, /^0 open loads to Texas\.$/);
  } finally {
    if (saved === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = saved;
  }
  // What a page sends is bounded plain text.
  assert.equal(clientContext(null), null);
  assert.equal(clientContext({ totals: [] }), null, 'no lines: read the loads here');
  const big = clientContext({ lines: Array.from({ length: 500 }, (_, i) => `line ${i} ${'x'.repeat(2000)}`), totals: 'nope', places: [42, null] });
  assert.equal(big.lines.length, 100);
  assert.ok(big.lines.every(line => line.length <= 700));
  assert.deepEqual(big.totals, []);
  assert.deepEqual(big.places, ['42', '']);
});

test('the shorter answer form: what the AI leaves out (null) is put back empty for the TMS', async () => {
  const { askTmsAssistant, AssistantTurn } = await import('./_lib/tmsAssistant.js');
  let request = null;
  const client = { beta: { messages: { parse: async input => {
    request = input;
    return { stop_reason: 'end_turn', usage: { input_tokens: 5000, output_tokens: 90 }, parsed_output: { reply: 'I will set it to $2,500.', search: null, action: { type: 'set_rate', customer: 'A', loadId: '1', rate: '2500', driver: '', truck: '', note: '', dates: [], post: false, deliveryDays: '', newLoad: null, bulk: '' } } };
  } } } };
  const answer = await askTmsAssistant({ question: 'set 1 to 2500', client, now: new Date(2026, 11, 11) });
  assert.deepEqual(answer.search.statuses, []);
  assert.equal(answer.search.customer, '');
  assert.equal(answer.action.newLoad.origCity, '');
  assert.deepEqual(answer.action.loadIds, []);
  assert.deepEqual(answer.usage, { input: 5000, output: 90 });
  assert.equal(request.model, 'claude-haiku-5-5');
  // The form itself: search and newLoad may be null, and loadIds is gone.
  assert.equal(AssistantTurn.safeParse({ reply: 'x', search: null, action: { type: 'none', customer: '', loadId: '', rate: '', driver: '', truck: '', note: '', dates: [], post: false, deliveryDays: '', newLoad: null, bulk: '' } }).success, true);
});
