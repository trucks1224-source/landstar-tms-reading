import test from 'node:test';
import assert from 'node:assert/strict';
import { pushTeamFuel, cleanFuelRates } from './_lib/teamFuel.js';

// A tiny stand-in for the Supabase client: app_data rows in memory, the query calls teamFuel.js uses.
function fakeClient(rows, { failUpdateFor = '' } = {}) {
  const table = rows.map(row => ({ ...row }));
  const query = (filters = [], mode = 'select', patch = null) => {
    const matching = () => table.filter(row => filters.every(([kind, column, value]) => (kind === 'eq' ? row[column] === value : row[column] !== value)));
    const api = {
      eq: (column, value) => query([...filters, ['eq', column, value]], mode, patch),
      neq: (column, value) => query([...filters, ['neq', column, value]], mode, patch),
      select: () => {
        if (mode !== 'update') return api;
        const hit = matching().filter(row => row.user_id !== failUpdateFor);
        hit.forEach(row => Object.assign(row, patch));
        return Promise.resolve({ data: hit.map(row => ({ user_id: row.user_id })), error: null });
      },
      maybeSingle: () => Promise.resolve({ data: matching()[0] || null, error: null }),
      then: (resolve, reject) => {
        if (mode === 'update') { matching().forEach(row => Object.assign(row, patch)); return Promise.resolve({ data: null, error: null }).then(resolve, reject); }
        return Promise.resolve({ data: matching(), error: null }).then(resolve, reject);
      }
    };
    return api;
  };
  return {
    table,
    from: () => ({ select: () => query([], 'select'), update: patch => query([], 'update', patch) })
  };
}

const OWNER = 'owner';
const week = { east: '.70', midwest: '.69', west: '.86', newEngland: '.78' };
const profile = (fuel, extra = {}) => JSON.stringify({ postingCode: 'ANQ', phone: '1', ...extra, ...(fuel ? { fuelSurcharge: fuel } : {}) });

test('fuel rates must look like $/mile', () => {
  assert.deepEqual(cleanFuelRates(week), { east: '0.7', midwest: '0.69', west: '0.86', newEngland: '0.78' });
  assert.equal(cleanFuelRates({ east: '70', midwest: '.69', west: '.86', newEngland: '.78' }), null);
  assert.equal(cleanFuelRates(null), null);
});

test('every teammate gets the week\'s fuel; the owner and teammates already on it are left alone', async () => {
  const client = fakeClient([
    { user_id: OWNER, key: 'landstar_profile', value: profile({ east: '0.9' }), updated_at: 't0' },
    { user_id: 'jorge', key: 'landstar_profile', value: profile({ east: '0.73', midwest: '0.74', west: '0.9', newEngland: '0.79' }, { phone: '484' }), updated_at: 't1' },
    { user_id: 'jorge', key: 'landstar_dataVersion', value: JSON.stringify({ landstar_profile: 8, landstar_brokers: 5 }) },
    { user_id: 'olga', key: 'landstar_profile', value: profile({ east: '0.7', midwest: '0.69', west: '0.86', newEngland: '0.78' }) },
    { user_id: 'ashley', key: 'landstar_profile', value: profile(null), updated_at: 't2' }
  ]);
  const result = await pushTeamFuel({ rates: week }, { client, ownerId: OWNER, now: () => 'T' });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.updated.sort(), ['ashley', 'jorge']);
  assert.deepEqual(result.body.unchanged, ['olga']);
  const value = (user, key) => JSON.parse(client.table.find(row => row.user_id === user && row.key === key).value);
  assert.deepEqual(value('jorge', 'landstar_profile'), { postingCode: 'ANQ', phone: '484', fuelSurcharge: { east: '0.7', midwest: '0.69', west: '0.86', newEngland: '0.78' } }, 'only the fuel changed');
  assert.deepEqual(value('jorge', 'landstar_dataVersion'), { landstar_profile: 9, landstar_brokers: 5 }, 'open tabs reload it');
  assert.deepEqual(value(OWNER, 'landstar_profile').fuelSurcharge, { east: '0.9' }, 'the owner is never touched here');
});

test('a teammate saving at the same moment is not overwritten; bad rates change nobody', async () => {
  const client = fakeClient([{ user_id: 'ivan', key: 'landstar_profile', value: profile({ east: '0.84' }) }], { failUpdateFor: 'ivan' });
  const result = await pushTeamFuel({ rates: week }, { client, ownerId: OWNER });
  assert.deepEqual(result.body.failed, ['ivan']);
  assert.equal((await pushTeamFuel({ rates: { east: 'x' } }, { client, ownerId: OWNER })).status, 400);
});
