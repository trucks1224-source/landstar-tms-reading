const test = require('node:test');
const assert = require('node:assert/strict');
const { runSettlementWork } = require('./settlement-worker');

function fakeDb(rows = {}) {
  const store = { ...rows };
  const team = {};
  return {
    store, team,
    from: table => ({
      select: () => {
        const filters = {};
        const chain = {
          eq: (column, value) => { filters[column] = value; return chain; },
          maybeSingle: async () => ({ data: table === 'app_data' && store[filters.key] != null ? { value: store[filters.key] } : null })
        };
        return chain;
      },
      upsert: async row => {
        const list = Array.isArray(row) ? row : [row];
        for (const item of list) (table === 'app_data' ? store : team)[item.key] = item.value;
        return {};
      }
    })
  };
}

const settlement = date => ({
  date, totals: { ANQ: { gross: 1000, commissionRevenue: 800, commission: 40 }, SNB: { gross: 2000, commissionRevenue: 1500, commission: 90 } },
  paid: [{ code: 'ANQ', freightBill: `${date}-1`, gross: 1000, commissionRevenue: 800 }],
  unbilled: [{ code: 'SNB', freightBill: '9', deliveryDate: date }]
});

test('reads settlements (with history once a day), keeps paid bills and weekly pay, shares agents’ unpaid trips', async () => {
  const lib = await import('../src/lib/settlement.js');
  const db = fakeDb({ landstar_profile: JSON.stringify({}) });
  const calls = [];
  const gmail = async request => { calls.push(request); return { status: 200, body: { settlements: [settlement('2026-11-28'), settlement('2026-11-21')] } }; };
  const now = Date.parse('2026-11-29T00:00:00Z');
  const summary = await runSettlementWork({ db, ownerId: 'o', lib, gmail, sendOnce: null, now });
  assert.match(summary, /settlements read \(2, with history, new: 2026-11-28, 2026-11-21\)/);
  assert.deepEqual(calls[0], { action: 'settlements', days: 130, max: 20 });
  const state = JSON.parse(db.store.settlement_state);
  assert.equal(state.paid['2026-11-21-1'].date, '2026-11-21');
  assert.deepEqual(state.weeks.map(week => [week.date, week.total]), [['2026-11-28', 55], ['2026-11-21', 55]], 'ANQ 40 + 1% of SNB 15');
  assert.ok(JSON.parse(db.team.settlementUnpaid).byCode.SNB.length);
  assert.doesNotMatch(db.team.settlementUnpaid, /commission|gross/, 'no money for the team');
  assert.equal(await runSettlementWork({ db, ownerId: 'o', lib, gmail, sendOnce: null, now: now + 60000 }), '', 'nothing due a minute later');
  await runSettlementWork({ db, ownerId: 'o', lib, gmail, sendOnce: null, now: now + 4 * 3600000 });
  assert.deepEqual(calls[1], { action: 'settlements' }, '3 hours later: only the newest, history is daily');
});

test("sends Ivan's approved settlement once; one already sent by the TMS is only marked", async () => {
  const lib = await import('../src/lib/settlement.js');
  const now = Date.parse('2026-11-29T00:00:00Z');
  const profile = { settlementEmails: {
    '2026-11-28': { approvedAt: 'x', subject: 'S', text: 'T', html: '<b>H</b>' },
    '2026-11-21': { approvedAt: 'x', subject: 'S2', text: 'T2', html: '' },
    '2026-11-14': { subject: 'not approved' }
  } };
  const db = fakeDb({ landstar_profile: JSON.stringify(profile), settlement_state: JSON.stringify({ checkedAt: new Date(now).toISOString() }) });
  const sent = [];
  const gmail = async request => { sent.push(request); return { status: 200, body: { ok: true } }; };
  const sendOnce = async (key, meta, send) => (key === 'settlement-ivan-2026-11-21' ? { status: 409, body: { emailRecord: 'sent' } } : send());
  const summary = await runSettlementWork({ db, ownerId: 'o', lib, gmail, sendOnce, now });
  assert.deepEqual(sent, [{ action: 'settlementSend', subject: 'S', text: 'T', html: '<b>H</b>' }]);
  assert.match(summary, /sent Ivan's settlement for 2026-11-28/);
  const state = JSON.parse(db.store.settlement_state);
  assert.ok(state.sent['2026-11-28'] && state.sent['2026-11-21']);
  assert.equal(state.sent['2026-11-14'], undefined);
  await runSettlementWork({ db, ownerId: 'o', lib, gmail, sendOnce, now: now + 60000 });
  assert.equal(sent.length, 1, 'never twice');
});

test('each teammate whose code is in the settlements gets only their part, in their own row', async () => {
  const lib = await import('../src/lib/settlement.js');
  const { shareWithTeammates } = require('./settlement-worker');
  const writes = [];
  const profiles = [
    { user_id: 'owner', value: JSON.stringify({ postingCode: 'ANQ' }) },
    { user_id: 'ivan', value: JSON.stringify({ postingCode: 'SNB' }) },
    { user_id: 'olga', value: JSON.stringify({ postingCode: 'ANQ' }) },
    { user_id: 'atk', value: JSON.stringify({ postingCode: 'ATK' }) }
  ];
  const db = { from: () => ({
    select: () => ({ eq: async () => ({ data: profiles, error: null }) }),
    upsert: async rows => { writes.push(...rows); return { error: null }; }
  }) };
  const settlements = [{ date: '2026-11-28', totals: { ANQ: { commission: 131.46 }, SNB: { commission: 315.57, commissionRevenue: 5260 } }, paid: [], unbilled: [] }];
  const codes = await shareWithTeammates({ db, ownerId: 'owner', lib, settlements, weeks: [], now: Date.parse('2026-11-29T20:00:00Z') });
  assert.deepEqual(codes, ['SNB']);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].user_id, 'ivan');
  assert.equal(writes[0].key, 'settlement_shared');
  assert.equal(JSON.parse(writes[0].value).settlements[0].totals.SNB.commission, 315.57);
  assert.equal(writes[0].value.includes('ANQ'), false);
});

test('settlements are read from Gmail on Saturday and Sunday only, and once on a weekday after a missed weekend (12/14)', () => {
  const { isSettlementReadDue, CHECK_MS } = require('./settlement-worker');
  const at = (y, m, d, h = 10) => new Date(y, m - 1, d, h).getTime();
  const iso = time => new Date(time).toISOString();
  // 12/14/2026 is a Monday; 12/12 a Saturday; 12/13 a Sunday.
  assert.equal(isSettlementReadDue(iso(at(2026, 12, 13, 20)), at(2026, 12, 14)), false, 'Monday, read on Sunday: not again');
  assert.equal(isSettlementReadDue(iso(at(2026, 12, 13, 20)), at(2026, 12, 18, 16)), false, 'Friday: still waits');
  assert.equal(isSettlementReadDue(iso(at(2026, 12, 13, 20)), at(2026, 12, 19, 9)), true, 'Saturday: read');
  assert.equal(isSettlementReadDue(iso(at(2026, 12, 19, 9)), at(2026, 12, 19, 10)), false, 'not again within 3 hours');
  assert.equal(isSettlementReadDue(iso(at(2026, 12, 19, 9)), at(2026, 12, 19, 9) + CHECK_MS), true);
  assert.equal(isSettlementReadDue(iso(at(2026, 12, 19, 9)), at(2026, 12, 20, 9)), true, 'Sunday: read');
  assert.equal(isSettlementReadDue(iso(at(2026, 12, 11, 15)), at(2026, 12, 14)), true, 'Monday, nothing read since Friday: the weekend was missed');
  assert.equal(isSettlementReadDue('', at(2026, 12, 16)), true, 'never read: once');
});
