import test from 'node:test';
import assert from 'node:assert/strict';
import { logEntry, mergeLog, summarizeLog, recordQuestion, recordOutcome, sessionLog, startAssistantLog, ASSISTANT_LOG_KEY } from './assistantLog.js';

test('the record of questions: one clean line each, kept 14 days, this page\'s copy wins', () => {
  const now = Date.parse('2026-12-11T20:00:00Z');
  const ai = logEntry({ q: '  what is open   going to Texas ', how: 'ai', action: 'show_loads', ms: 6110.4, server: { dataMs: 1400, aiMs: 4600, totalMs: 6000, tokensIn: 5800, tokensOut: 420, fromPage: false } }, now);
  assert.equal(ai.q, 'what is open going to Texas');
  assert.deepEqual([ai.how, ai.action, ai.ms, ai.dataMs, ai.aiMs, ai.siteMs, ai.tokensIn, ai.tokensOut, ai.fromPage], ['ai', 'show_loads', 6110, 1400, 4600, 6000, 5800, 420, false]);
  const instant = logEntry({ q: 'post 24972030', how: 'instant', action: 'post_load', ms: 3 }, now);
  assert.equal(instant.how, 'instant');
  assert.equal('aiMs' in instant, false);
  const old = { ...ai, id: 'old', at: new Date(now - 15 * 24 * 60 * 60 * 1000).toISOString() };
  const saved = [old, { ...ai, id: 'a', outcome: '' }];
  const merged = mergeLog(saved, [{ ...ai, id: 'a', outcome: 'done' }, { ...instant, id: 'b' }], now);
  assert.deepEqual(merged.map(item => [item.id, item.outcome]), [['a', 'done'], ['b', '']], 'older than 14 days is dropped');
  const summary = summarizeLog(merged);
  assert.deepEqual([summary.questions, summary.instant, summary.ai, summary.typicalAiMs, summary.typicalDataMs], [2, 1, 1, 6110, 1400]);
});

test('a question is recorded, its outcome added later, and saved to the person\'s own row', async () => {
  const writes = [];
  const supabase = {
    from: table => ({
      select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { value: JSON.stringify([{ id: 'saved-1', at: new Date(Date.now() - 60 * 60 * 1000).toISOString(), q: 'earlier', how: 'ai', action: 'none', ms: 5000, outcome: '' }]) } }) }) }) }),
      upsert: async rows => { writes.push({ table, rows }); return { error: null }; }
    })
  };
  startAssistantLog({ supabase, userId: 'user-1' });
  const id = recordQuestion({ q: 'set 24972030 to 2500', how: 'instant', action: 'set_rate', ms: 2 });
  recordOutcome(id, 'auto');
  assert.equal(sessionLog().find(item => item.id === id).outcome, 'auto');
  // The save waits a few seconds for more lines; wait for it.
  await new Promise(resolve => setTimeout(resolve, 4300));
  assert.equal(writes.length, 1, 'one save for both changes');
  assert.equal(writes[0].table, 'app_data');
  assert.equal(writes[0].rows[0].key, ASSISTANT_LOG_KEY);
  assert.equal(writes[0].rows[0].user_id, 'user-1');
  const saved = JSON.parse(writes[0].rows[0].value);
  assert.deepEqual(saved.map(item => item.q), ['earlier', 'set 24972030 to 2500'], 'what was saved before is kept');
  startAssistantLog({});
});
