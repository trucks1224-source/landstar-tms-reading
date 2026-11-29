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
