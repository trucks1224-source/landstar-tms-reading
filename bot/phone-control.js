// Turn the bots on or off from the phone (Daniel 2026-11-28). The TMS website (Daniel's sign-in)
// saves { enabled, at } in team_data under 'botControl'; the TMS server on this computer
// (vite.config.js) checks it every 30 seconds with the service key, flips bot/local-bot-control.json
// (the watchdog then starts or pauses the bots) and saves what this computer is doing under
// 'botState', so the phone shows the real state. The bots sign in to Landstar by themselves with
// their saved sign-ins.
const fs = require('fs');
const path = require('path');

const APPLIED_FILE = process.env.PHONE_CONTROL_APPLIED_FILE || path.join(__dirname, 'phone-control-applied.json');
const CHECK_EVERY_MS = 30 * 1000;

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };

// The switch from the phone -> what to do here: true / false to set the bots, null to leave them.
// Only a newer press than the last one applied counts, so pausing here by hand is not undone.
function decide(remote, lastAppliedAt) {
  const enabled = remote?.enabled;
  const at = Number(remote?.at) || 0;
  if (typeof enabled !== 'boolean' || !at || at <= (Number(lastAppliedAt) || 0)) return null;
  return enabled;
}

async function checkPhoneControl({ supabaseUrl, serviceKey, readBotControl, writeBotControl, botsUp = () => null, fetchImpl = fetch, now = Date.now(), log = () => {} }) {
  if (!supabaseUrl || !serviceKey) return { skipped: 'no Supabase service key' };
  const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' };
  const base = `${supabaseUrl.replace(/\/$/, '')}/rest/v1/team_data`;
  const response = await fetchImpl(`${base}?key=eq.botControl&select=value`, { headers, signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`team_data ${response.status}`);
  const rows = await response.json();
  let remote = null;
  try { remote = JSON.parse(rows?.[0]?.value || 'null'); } catch { remote = null; }
  const applied = readJson(APPLIED_FILE, {});
  const decision = decide(remote, applied.at);
  if (decision !== null) {
    writeBotControl(decision);
    fs.writeFileSync(APPLIED_FILE, JSON.stringify({ at: Number(remote.at), enabled: decision, appliedAt: now }));
    log(`Phone switch: bots turned ${decision ? 'ON' : 'OFF'}.`);
  }
  const state = { enabled: readBotControl(), botsUp: botsUp(), at: now };
  await fetchImpl(`${base}?on_conflict=key`, {
    method: 'POST',
    headers: { ...headers, Prefer: 'resolution=merge-duplicates' },
    body: JSON.stringify({ key: 'botState', value: JSON.stringify(state), updated_at: new Date(now).toISOString() }),
    signal: AbortSignal.timeout(10000)
  });
  return { decision, state };
}

module.exports = { decide, checkPhoneControl, CHECK_EVERY_MS };
