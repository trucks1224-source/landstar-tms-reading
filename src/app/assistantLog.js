// 📒 What is asked of the assistant, and how long each answer took (Daniel 2026-12-11, "how can I make
// my assistant faster" -> "Yes, build them"). Until now nothing was kept, so nobody could say which
// commands are used most, which answers were slow, or whether a change made the answers worse.
// One line per question: the words, how it was answered (at once in the TMS, or by the AI), the action,
// the wait, where the website spent it, and what happened to the Do it card. Kept 14 days in the
// person's own row of the database (app_data 'landstar_assistantLog'), like the speed record
// (speedLog.js). Tested in assistantLog.test.js.

export const ASSISTANT_LOG_KEY = 'landstar_assistantLog';
const KEEP_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 600;
const SAVE_AFTER_MS = 4000;

const text = (value, most) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, most);
const number = value => (Number.isFinite(Number(value)) ? Math.max(0, Math.round(Number(value))) : 0);

// One clean line. how: 'instant' (found or understood in the TMS) or 'ai'.
export function logEntry(raw, now = Date.now()) {
  const server = raw?.server || {};
  return {
    id: String(raw?.id || `${now}-${Math.random().toString(36).slice(2, 8)}`),
    at: raw?.at || new Date(now).toISOString(),
    q: text(raw?.q, 240),
    how: raw?.how === 'instant' ? 'instant' : 'ai',
    action: text(raw?.action, 24) || 'none',
    ms: number(raw?.ms),
    ...(raw?.how === 'instant' ? {} : {
      dataMs: number(server.dataMs), aiMs: number(server.aiMs), siteMs: number(server.totalMs),
      tokensIn: number(server.tokensIn), tokensOut: number(server.tokensOut), fromPage: Boolean(server.fromPage)
    }),
    // '' = nothing to approve; 'done' / 'cancelled' / 'auto' (went through after the countdown) / 'failed'
    outcome: text(raw?.outcome, 12),
    ...(raw?.error ? { error: text(raw.error, 160) } : {})
  };
}

// Saved lines and this page's lines together: one per id (this page's copy wins), oldest dropped.
export function mergeLog(saved, mine, now = Date.now()) {
  const byId = new Map();
  for (const item of [...(Array.isArray(saved) ? saved : []), ...(Array.isArray(mine) ? mine : [])]) {
    if (!item?.id || !(now - Date.parse(item.at || '') < KEEP_MS)) continue;
    byId.set(item.id, item);
  }
  return [...byId.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-MAX_ENTRIES);
}

// What the record says, in numbers (for a later look at where the time goes).
export function summarizeLog(entries) {
  const list = Array.isArray(entries) ? entries : [];
  const middle = values => { const sorted = [...values].sort((a, b) => a - b); return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0; };
  const ai = list.filter(item => item.how === 'ai' && item.ms > 0);
  return {
    questions: list.length,
    instant: list.filter(item => item.how === 'instant').length,
    ai: ai.length,
    typicalAiMs: middle(ai.map(item => item.ms)),
    typicalDataMs: middle(ai.map(item => item.dataMs || 0)),
    cancelled: list.filter(item => item.outcome === 'cancelled').length
  };
}

// This page's lines, and how they reach the database.
let mine = [];
let saver = null;
let timer = null;

// supabase + userId: where the record is kept. Without them the lines stay in this page only.
export function startAssistantLog({ supabase, userId, key = ASSISTANT_LOG_KEY } = {}) {
  if (!supabase?.from || !userId) { saver = null; return; }
  saver = async () => {
    try {
      const { data } = await supabase.from('app_data').select('value').eq('user_id', userId).eq('key', key).maybeSingle();
      let saved = [];
      try { saved = JSON.parse(data?.value || '[]') || []; } catch { saved = []; }
      const log = mergeLog(saved, mine);
      await supabase.from('app_data').upsert([{ user_id: userId, key, value: JSON.stringify(log), updated_at: new Date().toISOString() }], { onConflict: 'user_id,key' });
    } catch { /* the record is a convenience: never in the way */ }
  };
}

const saveSoon = () => {
  if (!saver || typeof setTimeout !== 'function') return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = null; void saver(); }, SAVE_AFTER_MS);
};

// A new line -> its id (to add the outcome later).
export function recordQuestion(raw) {
  const entry = logEntry(raw);
  mine = [...mine, entry].slice(-MAX_ENTRIES);
  saveSoon();
  return entry.id;
}

// What happened to its Do it card.
export function recordOutcome(id, outcome, error = '') {
  if (!id) return;
  mine = mine.map(item => (item.id === id ? { ...item, outcome: text(outcome, 12), ...(error ? { error: text(error, 160) } : {}) } : item));
  saveSoon();
}

export const sessionLog = () => mine;
