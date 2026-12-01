// A teammate's TMS gives the bot on that computer its update key (Daniel 2026-11-30: the repo goes
// private; each teammate's bot updates through the website with its own key). Nobody types a key:
// when the bot says it has no working key, the TMS gets one from /api/team-key and drops it in the
// bot (POST 127.0.0.1:47615/team-key). Quietly does nothing when the bot is off or not a teammate bot.
const BOT_KEY_URL = 'http://127.0.0.1:47615/team-key';

export async function ensureTeamBotKey({ getToken, fetchImpl = fetch } = {}) {
  let state;
  try {
    state = await (await fetchImpl(BOT_KEY_URL, { signal: AbortSignal.timeout(5000) })).json();
  } catch {
    return 'no-bot';
  }
  if (!state?.team) return 'not-team';
  if (state.hasKey) return 'has-key';
  const token = await getToken();
  if (!token) return 'signed-out';
  const response = await fetchImpl('/api/team-key', { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.key) return response.status === 403 ? 'turned-off' : 'failed';
  const saved = await fetchImpl(BOT_KEY_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: result.key }) });
  return saved.ok ? 'saved' : 'failed';
}
