const test = require('node:test');
const assert = require('node:assert/strict');
// A throwaway file: the real bot/phone-control-applied.json is never touched by the tests.
process.env.CALL_OFFERS_FILE = require('path').join(require('os').tmpdir(), `call-offers-test-${process.pid}.json`);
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
    if (!options.method) return { ok: true, json: async () => [{ key: 'botControl', value: JSON.stringify({ enabled: true, at: Date.now() + 1e9 }) }] };
    return { ok: true, json: async () => ({}) };
  };
  const result = await checkPhoneControl({
    supabaseUrl: 'https://x.supabase.co', serviceKey: 'k', fetchImpl,
    readBotControl: () => control, writeBotControl: value => { control = value; }, botsUp: () => true
  });
  assert.equal(control, true, 'bots turned on');
  assert.equal(result.state.enabled, true);
  assert.equal(calls[0], 'GET team_data?key=in.(botControl,chatOutbox)&select=key,value');
  assert.match(calls[1], /^GET .*call_leads\?select=.*seen=eq\.false/, 'calls with new offers are checked');
  assert.equal(calls[2], 'POST team_data?on_conflict=key');
  assert.equal((await checkPhoneControl({ readBotControl: () => true, writeBotControl() {} })).skipped, 'no Supabase service key');
});

test('offers sent from the phone go to the chat outbox once and report their state', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  process.env.CHAT_OUTBOX_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-outbox-'));
  delete require.cache[require.resolve('./chat-outbox')];
  const now = 1795890000000;
  const message = { kind: 'rxo', text: 'Offer on load #1: $3,200.', key: 'offer|RXO|1|5', at: now - 60000 };
  // Review 2026-11-30: an offer older than a day (already sent, forgotten by the outbox) is not sent again.
  const old = { kind: 'rxo', text: 'Old offer on load #2.', key: 'offer|RXO|2|5', at: now - 4 * 24 * 60 * 60 * 1000 };
  const saved = [];
  const fetchImpl = async (url, options = {}) => {
    if (!options.method) return { ok: true, json: async () => [{ key: 'chatOutbox', value: JSON.stringify([old, message]) }] };
    saved.push(JSON.parse(options.body));
    return { ok: true, json: async () => ({}) };
  };
  const run = () => checkPhoneControl({ supabaseUrl: 'https://x.supabase.co', serviceKey: 'k', fetchImpl, now, readBotControl: () => true, writeBotControl() {} });
  await run();
  await run();
  const outbox = require('./chat-outbox').listOutbox(now);
  assert.equal(outbox.length, 1, 'queued once even though the phone list was read twice');
  const stateRow = saved[0].find(row => row.key === 'chatOutboxState');
  assert.deepEqual(JSON.parse(stateRow.value), { 'offer|RXO|1|5': 'queued' });
});
