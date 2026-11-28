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

test('what the caller hears is safe XML', () => {
  assert.match(twiml('A & B <test>', { done: true }), /A &amp; B &lt;test&gt;/);
});
