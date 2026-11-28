import assert from 'node:assert/strict';
import test from 'node:test';
import { processVoice, twilioSignature, isFromTwilio, twiml } from './voice.js';

const URL = 'https://landstar-tms-reading-cffe.vercel.app/api/voice';
const TOKEN = 'test-token';

function fakeDb() {
  const rows = new Map();
  return {
    rows,
    from: () => ({
      select: () => ({ eq: (_, sid) => ({ maybeSingle: async () => ({ data: rows.get(sid) || null }) }) }),
      upsert: async row => { rows.set(row.call_sid, { ...(rows.get(row.call_sid) || {}), ...row }); return {}; }
    })
  };
}
const signed = params => ({ params, url: URL, signature: twilioSignature(TOKEN, URL, params) });

test("only Twilio's signed requests are answered", () => {
  const params = { CallSid: 'CA1', From: '+15555550100' };
  assert.equal(isFromTwilio(TOKEN, URL, params, twilioSignature(TOKEN, URL, params)), true);
  assert.equal(isFromTwilio(TOKEN, URL, params, 'forged'), false);
  assert.equal(isFromTwilio('', URL, params, 'x'), false);
});

test('a call: greeting, the AI asks about the lane, the lead is saved, then it hangs up', async () => {
  const savedToken = process.env.TWILIO_AUTH_TOKEN;
  const savedKey = process.env.ANTHROPIC_API_KEY;
  process.env.TWILIO_AUTH_TOKEN = TOKEN;
  process.env.ANTHROPIC_API_KEY = 'test';
  try {
    const db = fakeDb();
    const getClient = () => db;
    const forged = await processVoice({ params: { CallSid: 'CA1' }, url: URL, signature: 'nope' }, { getClient });
    assert.equal(forged.status, 403);

    const hello = await processVoice(signed({ CallSid: 'CA1', From: '+15555550100' }), { getClient });
    assert.match(hello.xml, /<Gather input="speech"/);
    assert.match(hello.xml, /What lane are you looking for/);

    const agent = async transcript => ({
      turn: {
        reply: transcript.length > 3 ? 'Thanks, Daniel will call you back shortly. Bye now.' : 'Got it. When is the truck empty?',
        done: transcript.length > 3, driverName: 'Mike', company: '', truck: '4271', mc: '', callbackNumber: '',
        lanes: [{ origin: 'Laredo, TX', destination: 'New Jersey', available: 'tomorrow', equipment: 'dry van' }],
        offers: [{ loadId: '24808328', rate: '3000' }], summary: 'Mike, truck 4271, Laredo to NJ; offers $3000 on 24808328'
      }
    });
    const second = await processVoice(signed({ CallSid: 'CA1', From: '+15555550100', SpeechResult: 'Laredo to New Jersey' }), { getClient, agent });
    assert.match(second.xml, /When is the truck empty/);
    const third = await processVoice(signed({ CallSid: 'CA1', From: '+15555550100', SpeechResult: 'Tomorrow, and I want 3000 on load 24808328' }), { getClient, agent });
    assert.match(third.xml, /<Hangup\/>/);
    const lead = db.rows.get('CA1');
    assert.equal(lead.status, 'done');
    assert.equal(lead.truck, '4271');
    assert.deepEqual(lead.offers, [{ loadId: '24808328', rate: '3000' }]);
    assert.equal(lead.transcript.filter(line => line.who === 'caller').length, 2);
  } finally {
    if (savedToken === undefined) delete process.env.TWILIO_AUTH_TOKEN; else process.env.TWILIO_AUTH_TOKEN = savedToken;
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = savedKey;
  }
});

test('without the AI key the caller is told Daniel will call back', async () => {
  const savedToken = process.env.TWILIO_AUTH_TOKEN;
  const savedKey = process.env.ANTHROPIC_API_KEY;
  process.env.TWILIO_AUTH_TOKEN = TOKEN;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    const db = fakeDb();
    const result = await processVoice(signed({ CallSid: 'CA2', From: '+1', SpeechResult: 'hello' }), { getClient: () => db });
    assert.match(result.xml, /call you back/);
    assert.match(result.xml, /<Hangup\/>/);
    assert.equal(db.rows.get('CA2').summary, 'Said: hello');
  } finally {
    if (savedToken === undefined) delete process.env.TWILIO_AUTH_TOKEN; else process.env.TWILIO_AUTH_TOKEN = savedToken;
    if (savedKey !== undefined) process.env.ANTHROPIC_API_KEY = savedKey;
  }
});

test("with Daniel's number set, a new call rings him first; the AI answers only if he misses it", async () => {
  const saved = { token: process.env.TWILIO_AUTH_TOKEN, forward: process.env.FORWARD_TO_NUMBER, key: process.env.ANTHROPIC_API_KEY };
  process.env.TWILIO_AUTH_TOKEN = TOKEN;
  process.env.FORWARD_TO_NUMBER = '+15551234567';
  process.env.ANTHROPIC_API_KEY = 'test';
  try {
    const db = fakeDb();
    const getClient = () => db;
    const ring = await processVoice(signed({ CallSid: 'CA9', From: '+1' }), { getClient });
    assert.match(ring.xml, /<Dial timeout="20"[^>]*action="\/api\/voice\?stage=after-ring"/);
    assert.match(ring.xml, /<Number>\+15551234567<\/Number>/);
    const afterUrl = `${URL}?stage=after-ring`;
    const answered = { CallSid: 'CA9', From: '+1', DialCallStatus: 'completed' };
    const done = await processVoice({ params: answered, url: afterUrl, signature: twilioSignature(TOKEN, afterUrl, answered) }, { getClient });
    assert.match(done.xml, /<Hangup\/>/, 'Daniel talked to them: nothing more');
    const missed = { CallSid: 'CA9', From: '+1', DialCallStatus: 'no-answer' };
    const ai = await processVoice({ params: missed, url: afterUrl, signature: twilioSignature(TOKEN, afterUrl, missed) }, { getClient });
    assert.match(ai.xml, /What lane are you looking for/, 'missed: the AI answers');
  } finally {
    for (const [name, value] of [['TWILIO_AUTH_TOKEN', saved.token], ['FORWARD_TO_NUMBER', saved.forward], ['ANTHROPIC_API_KEY', saved.key]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test('after the call the driver gets a text with loads on their lane, without rates', async () => {
  const saved = { token: process.env.TWILIO_AUTH_TOKEN, sid: process.env.TWILIO_ACCOUNT_SID, key: process.env.ANTHROPIC_API_KEY, forward: process.env.FORWARD_TO_NUMBER };
  process.env.TWILIO_AUTH_TOKEN = TOKEN;
  process.env.TWILIO_ACCOUNT_SID = 'AC1';
  process.env.ANTHROPIC_API_KEY = 'test';
  delete process.env.FORWARD_TO_NUMBER;
  try {
    const db = fakeDb();
    const texts = [];
    const loadOrders = async () => ({ 'R X O 2429200 - VAN': [
      { id: '24808328', landstarLoadId: '191000123', status: 'OPEN', origCity: 'LAREDO', origSt: 'TX', destCity: 'EDISON', destSt: 'NJ', pickupTime: '12/01/2026 0800 - 1000', rateInput: '3500' }
    ] });
    const agent = async () => ({ turn: { reply: 'Thanks, bye.', done: true, driverName: '', company: '', truck: '', mc: '', callbackNumber: '', lanes: [{ origin: 'Laredo, TX', destination: 'New Jersey', available: '', equipment: '' }], offers: [], summary: '' } });
    await processVoice(signed({ CallSid: 'CA5', From: '+15555550100', To: '+15555550199', SpeechResult: 'Laredo to Jersey' }), { getClient: () => db, agent, loadOrders, text: async message => { texts.push(message); return { sent: true }; } });
    assert.equal(texts.length, 1);
    assert.equal(texts[0].to, '+15555550100');
    assert.equal(texts[0].from, '+15555550199', 'from the number they called');
    assert.match(texts[0].body, /Landstar #191000123 Laredo, TX -> Edison, NJ \(picks up 12\/01\)/, "drivers know Landstar's number");
    assert.doesNotMatch(texts[0].body, /24808328/, "not the customer's order #");
    assert.doesNotMatch(texts[0].body, /3500|\$/, 'never a rate');
    assert.equal(db.rows.get('CA5').transcript.at(-1).who, 'text');
  } finally {
    for (const [name, value] of [['TWILIO_AUTH_TOKEN', saved.token], ['TWILIO_ACCOUNT_SID', saved.sid], ['ANTHROPIC_API_KEY', saved.key], ['FORWARD_TO_NUMBER', saved.forward]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test('what the caller hears is safe XML', () => {
  assert.match(twiml('A & B <test>', { done: true }), /A &amp; B &lt;test&gt;/);
});
