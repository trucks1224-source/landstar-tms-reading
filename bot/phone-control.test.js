const test = require('node:test');
const assert = require('node:assert/strict');
// A throwaway file: the real bot/phone-control-applied.json is never touched by the tests.
process.env.PHONE_CONTROL_APPLIED_FILE = require('path').join(require('os').tmpdir(), `phone-control-test-${process.pid}.json`);
const { decide, checkPhoneControl } = require('./phone-control');

test('only a newer press from the phone changes the bots', () => {
  assert.equal(decide({ enabled: true, at: 200 }, 100), true);
  assert.equal(decide({ enabled: false, at: 300 }, 200), false);
  assert.equal(decide({ enabled: true, at: 200 }, 200), null, 'already applied: a pause by hand here stays');
  assert.equal(decide(null, 0), null);
  assert.equal(decide({ enabled: 'yes', at: 500 }, 0), null);
});

test('the computer applies the switch and reports its state', async () => {
  const calls = [];
  let control = false;
  const fetchImpl = async (url, options = {}) => {
    calls.push(`${options.method || 'GET'} ${url.replace(/^.*team_data/, 'team_data')}`);
    if (!options.method) return { ok: true, json: async () => [{ value: JSON.stringify({ enabled: true, at: Date.now() + 1e9 }) }] };
    return { ok: true, json: async () => ({}) };
  };
  const result = await checkPhoneControl({
    supabaseUrl: 'https://x.supabase.co', serviceKey: 'k', fetchImpl,
    readBotControl: () => control, writeBotControl: value => { control = value; }, botsUp: () => true
  });
  assert.equal(control, true, 'bots turned on');
  assert.equal(result.state.enabled, true);
  assert.deepEqual(calls, ['GET team_data?key=eq.botControl&select=value', 'POST team_data?on_conflict=key']);
  assert.equal((await checkPhoneControl({ readBotControl: () => true, writeBotControl() {} })).skipped, 'no Supabase service key');
});
