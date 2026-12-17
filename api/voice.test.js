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
    assert.match(hello.xml, /Which load are you calling about/);
    assert.match(hello.xml, /voice="Google.en-US-Chirp3-HD-Aoede"/, "the more natural voice");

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
    assert.match(ai.xml, /Which load are you calling about/, 'missed: the AI answers');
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

test('a driver on a booked load is greeted by name; an urgent issue is saved with the load', async () => {
  const saved = { token: process.env.TWILIO_AUTH_TOKEN, key: process.env.ANTHROPIC_API_KEY, forward: process.env.FORWARD_TO_NUMBER };
  process.env.TWILIO_AUTH_TOKEN = TOKEN;
  process.env.ANTHROPIC_API_KEY = 'test';
  delete process.env.FORWARD_TO_NUMBER;
  try {
    const db = fakeDb();
    const loadOrders = async () => ({ 'R X O 2429200 - Panels': [
      { id: '24763776', landstarLoadId: '191000777', status: 'BOOKED', bookedAt: '2026-11-27T10:00:00Z', driver: 'Rodney', driverPhone: '(555) 555-0100', truck: '427767', origCity: 'LUCKEY', origSt: 'OH', destCity: 'WARREN', destSt: 'AR' }
    ] });
    const hello = await processVoice(signed({ CallSid: 'CA7', From: '+15555550100' }), { getClient: () => db, loadOrders });
    assert.match(hello.xml, /Hi Rodney, thanks for calling Landstar\. Are you calling about the Luckey to Warren load/);
    assert.doesNotMatch(hello.xml, /another (call|line)/, "never says Daniel is busy");
    assert.equal(db.rows.get('CA7').known_load.loadId, '24763776');
    let seenKnown = null;
    const agent = async (transcript, options) => {
      seenKnown = options.known;
      return { turn: { reply: 'Are you safe? Daniel will call you right away. Bye now.', done: true, callType: 'issue', urgent: true, driverName: 'Rodney', company: '', truck: '427767', mc: '', callbackNumber: '', lanes: [], offers: [],
        issue: { kind: 'breakdown', loadId: '', location: 'I-30 near Texarkana', safe: 'yes', canMove: 'no', newEta: '', charges: '', details: 'Blown tire, waiting on road service.' }, summary: 'Rodney broke down near Texarkana' } };
    };
    await processVoice(signed({ CallSid: 'CA7', From: '+15555550100', SpeechResult: 'I blew a tire on I-30' }), { getClient: () => db, loadOrders, agent });
    assert.equal(seenKnown.truck, '427767', 'the AI is told which load this driver is on');
    const lead = db.rows.get('CA7');
    assert.equal(lead.call_type, 'issue');
    assert.equal(lead.urgent, true);
    assert.equal(lead.issue.kind, 'breakdown');
    assert.equal(lead.issue.loadId, '191000777', 'the known load fills in the load number');
  } finally {
    for (const [name, value] of [['TWILIO_AUTH_TOKEN', saved.token], ['ANTHROPIC_API_KEY', saved.key], ['FORWARD_TO_NUMBER', saved.forward]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test('once a driver names a lane, the AI is told the matching loads on Landstar with their posted rate', async () => {
  const saved = { token: process.env.TWILIO_AUTH_TOKEN, key: process.env.ANTHROPIC_API_KEY, forward: process.env.FORWARD_TO_NUMBER };
  process.env.TWILIO_AUTH_TOKEN = TOKEN;
  process.env.ANTHROPIC_API_KEY = 'test';
  delete process.env.FORWARD_TO_NUMBER;
  try {
    const db = fakeDb();
    db.rows.set('CA20', { call_sid: 'CA20', transcript: [{ who: 'agent', text: 'Hi' }, { who: 'caller', text: 'Laredo to Jersey' }],
      lanes: [{ origin: 'Laredo, TX', destination: 'New Jersey', available: '', equipment: '' }] });
    const loadOrders = async () => ({ 'R X O 2429200 - VAN': [
      { id: '24808328', landstarLoadId: '191163714', status: 'OPEN', origCity: 'LAREDO', origSt: 'TX', destCity: 'EDISON', destSt: 'NJ', pickupTime: '12/01/2026 0800', eCode: 'V', rateInput: '3500' },
      { id: '24800000', status: 'OPEN', origCity: 'LAREDO', origSt: 'TX', destCity: 'NEWARK', destSt: 'NJ', pickupTime: '12/02/2026 0800' }
    ] });
    let given = null;
    const agent = async (transcript, options) => { given = options.matches; return { turn: { reply: 'I have a Laredo to Edison load picking up 12/01, Landstar 191163714. Want it?', done: false } }; };
    await processVoice(signed({ CallSid: 'CA20', From: '+1', SpeechResult: 'Dry van, empty tomorrow' }), { getClient: () => db, loadOrders, agent });
    assert.deepEqual(given, [{ landstarLoadId: '191163714', lane: 'Laredo, TX to Edison, NJ', pickupDay: '12/01', equipment: 'V', postedRate: 3500 }], 'only loads live on Landstar');
    // Daniel 2026-11-29: drivers call about the posted rate, so the AI is told it.
    const { matchesText } = await import('./_lib/callAgent.js');
    assert.match(matchesText(given), /posted rate \$3,500/);
    const { postedRate } = await import('./_lib/driverText.js');
    assert.equal(postedRate('AMERI18347ATZ', { rateInput: '2000' }), 0, 'AMERI posts no carrier amount');
    assert.equal(postedRate('R X O 2429200 - ATZ', { rateInput: '1500', rateSource: 'dat-api', eCode: 'V' }), 1400, 'the same RXO ATZ discount as the export');
  } finally {
    for (const [name, value] of [['TWILIO_AUTH_TOKEN', saved.token], ['ANTHROPIC_API_KEY', saved.key], ['FORWARD_TO_NUMBER', saved.forward]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test('a driver asks about a covered load: the AI is told it is covered and gets other loads near it', async () => {
  const saved = { token: process.env.TWILIO_AUTH_TOKEN, key: process.env.ANTHROPIC_API_KEY, forward: process.env.FORWARD_TO_NUMBER };
  process.env.TWILIO_AUTH_TOKEN = TOKEN;
  process.env.ANTHROPIC_API_KEY = 'test';
  delete process.env.FORWARD_TO_NUMBER;
  try {
    const db = fakeDb();
    db.rows.set('CA30', { call_sid: 'CA30', transcript: [{ who: 'agent', text: 'Which load are you calling about?' }] });
    const loadOrders = async () => ({ 'R X O 2429200 - VAN': [
      { id: '24808328', landstarLoadId: '191163714', status: 'BOOKED', origCity: 'LAREDO', origSt: 'TX', destCity: 'EDISON', destSt: 'NJ', pickupTime: '12/01/2026 0800' },
      { id: '24808400', landstarLoadId: '191163800', status: 'OPEN', origCity: 'LAREDO', origSt: 'TX', destCity: 'ATLANTA', destSt: 'GA', pickupTime: '12/02/2026 0800', eCode: 'V' }
    ] });
    let options = null;
    const agent = async (transcript, given) => { options = given; return { turn: { reply: 'That one is covered. Want to hear about others?', done: false } }; };
    await processVoice(signed({ CallSid: 'CA30', From: '+15551234567', SpeechResult: 'Load 191 163 714, my cell is 555 123 4567' }), { getClient: () => db, loadOrders, agent });
    assert.equal(options.asked.length, 1, 'the phone number is not treated as a load');
    assert.equal(options.asked[0].covered, true);
    assert.deepEqual(options.matches.map(item => item.landstarLoadId), ['191163800'], 'other open loads near the covered one');
    const { askedText } = await import('./_lib/callAgent.js');
    assert.match(askedText(options.asked), /191163714.*COVERED/);
  } finally {
    for (const [name, value] of [['TWILIO_AUTH_TOKEN', saved.token], ['ANTHROPIC_API_KEY', saved.key], ['FORWARD_TO_NUMBER', saved.forward]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test('a driver with no load number searches by pickup and delivery city: the AI answers with the load in the same reply', async () => {
  const saved = { token: process.env.TWILIO_AUTH_TOKEN, key: process.env.ANTHROPIC_API_KEY, forward: process.env.FORWARD_TO_NUMBER };
  process.env.TWILIO_AUTH_TOKEN = TOKEN;
  process.env.ANTHROPIC_API_KEY = 'test';
  delete process.env.FORWARD_TO_NUMBER;
  try {
    const db = fakeDb();
    db.rows.set('CA40', { call_sid: 'CA40', transcript: [{ who: 'agent', text: 'Which load are you calling about?' }] });
    const loadOrders = async () => ({ 'R X O 2429200 - VAN': [
      { id: '24808328', landstarLoadId: '191163714', status: 'OPEN', origCity: 'LAREDO', origSt: 'TX', destCity: 'EDISON', destSt: 'NJ', pickupTime: '12/01/2026 0800', eCode: 'V' }
    ] });
    const calls = [];
    const agent = async (transcript, given) => {
      calls.push(given.matches);
      return { turn: { reply: given.matches.length ? 'I have Laredo to Edison picking up 12/01, Landstar 191163714. That one?' : 'Let me look.', done: false } };
    };
    const result = await processVoice(signed({ CallSid: 'CA40', From: '+15551234567', SpeechResult: 'The one from Laredo to Edison.' }), { getClient: () => db, loadOrders, agent });
    assert.equal(calls.length, 1, 'one AI call only (Twilio hangs up after 15 seconds)');
    assert.deepEqual(calls[0].map(item => item.landstarLoadId), ['191163714'], 'the cities just said are looked up before the AI answers');
    assert.match(result.xml, /191163714/);
    const { lanesFromSpeech } = await import('./_lib/driverText.js');
    assert.deepEqual(lanesFromSpeech('Ohio to Salem, Virginia.'), [{ origin: 'ohio', destination: 'salem virginia' }]);
    // Daniel 2026-11-29: the phone heard "Ashtabula, Ohio to Salem, Virginia" as this; a load marked OFFER still counts.
    const { laneMatchesForCall } = await import('./_lib/driverText.js');
    const board = { X: [{ id: '2287730', landstarLoadId: '191162544', status: 'OFFER', origCity: 'ASHTABULA', origSt: 'OH', destCity: 'SALEM', destSt: 'VA', pickupTime: '11/30/2026 0800' },
      { id: '9', landstarLoadId: '191000001', status: 'BOOKED', origCity: 'TOLEDO', origSt: 'OH', destCity: 'SALEM', destSt: 'VA' }] };
    assert.deepEqual(laneMatchesForCall(lanesFromSpeech('As the Bulow Ohio, the Salem Virginia.'), board).map(item => item.landstarLoadId), ['191162544']);
  } finally {
    for (const [name, value] of [['TWILIO_AUTH_TOKEN', saved.token], ['ANTHROPIC_API_KEY', saved.key], ['FORWARD_TO_NUMBER', saved.forward]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test('the caller hears the fast reply right away; the details are saved afterwards in the background', async () => {
  const saved = { token: process.env.TWILIO_AUTH_TOKEN, key: process.env.ANTHROPIC_API_KEY, forward: process.env.FORWARD_TO_NUMBER };
  process.env.TWILIO_AUTH_TOKEN = TOKEN;
  process.env.ANTHROPIC_API_KEY = 'test';
  delete process.env.FORWARD_TO_NUMBER;
  try {
    const db = fakeDb();
    db.rows.set('CA50', { call_sid: 'CA50', transcript: [{ who: 'agent', text: 'What rate do you need on it?' }] });
    const agent = async () => ({ turn: { reply: 'Okay Mike, 2,400 on load 1 9 1 1 6 2 5 4 4. Sending that to Daniel now. Bye!', done: true } });
    let seen = null;
    const extract = async transcript => { seen = transcript; await new Promise(resolve => setTimeout(resolve, 20)); return { turn: { driverName: 'Mike', offers: [{ loadId: '191162544', rate: '2400', emptyLocation: 'Ashtabula today' }], lanes: [], callType: 'offer', summary: 'Mike, 2400 on 191162544' } }; };
    const pending = [];
    const result = await processVoice(signed({ CallSid: 'CA50', From: '+15551234567', SpeechResult: '2400' }), { getClient: () => db, agent, extract, later: work => pending.push(work), loadOrders: async () => ({}) });
    assert.match(result.xml, /2,400 on load/);
    assert.equal(db.rows.get('CA50').status, 'done', 'transcript and status saved before answering');
    assert.equal(db.rows.get('CA50').offers, undefined, 'details not waited for');
    await Promise.all(pending);
    assert.equal(seen.at(-1).text.startsWith('Okay Mike'), true, 'details read from the whole call, reply included');
    assert.deepEqual(db.rows.get('CA50').offers, [{ loadId: '191162544', rate: '2400', emptyLocation: 'Ashtabula today' }]);
    assert.equal(db.rows.get('CA50').driver_name, 'Mike');
  } finally {
    for (const [name, value] of [['TWILIO_AUTH_TOKEN', saved.token], ['ANTHROPIC_API_KEY', saved.key], ['FORWARD_TO_NUMBER', saved.forward]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test('what the caller hears is safe XML', () => {
  assert.match(twiml('A & B <test>', { done: true }), /A &amp; B &lt;test&gt;/);
});

test('morning check-ins: only Vercel\'s timer may start them; each driver on the road gets one text', async () => {
  const { processCheckins } = await import('./voice.js');
  const saved = { secret: process.env.CRON_SECRET, from: process.env.TWILIO_FROM_NUMBER, sid: process.env.TWILIO_ACCOUNT_SID };
  process.env.CRON_SECRET = 'cron';
  process.env.TWILIO_FROM_NUMBER = '+15555550199';
  process.env.TWILIO_ACCOUNT_SID = 'AC1';
  try {
    const rows = new Map();
    const db = { from: () => ({
      select: () => ({ eq: (_, key) => ({ maybeSingle: async () => ({ data: rows.get(key) || null }) }) }),
      upsert: async row => { rows.set(row.key, row); return {}; }
    }) };
    const loadOrders = async () => ({ 'R X O 2429200 - Panels': [{ id: '24763776', status: 'BOOKED', driver: 'Rodney', driverPhone: '5555550100', pickupTime: '11/28/2026 0800', deliveryTime: '11/30/2026 1500' }] });
    const texts = [];
    const text = async message => { texts.push(message); return { sent: true }; };
    const now = new Date(2026, 10, 29, 8, 0);
    assert.equal((await processCheckins({ authorization: 'Bearer nope' }, { getClient: () => db, loadOrders, text, now })).status, 401);
    const first = await processCheckins({ authorization: 'Bearer cron' }, { getClient: () => db, loadOrders, text, now });
    assert.equal(first.body.sent, 1);
    assert.equal(texts[0].to, '+15555550100');
    assert.match(texts[0].body, /location and ETA/);
    const again = await processCheckins({ authorization: 'Bearer cron' }, { getClient: () => db, loadOrders, text, now });
    assert.equal(again.body.sent, 0, 'once a day');
  } finally {
    for (const [name, value] of [['CRON_SECRET', saved.secret], ['TWILIO_FROM_NUMBER', saved.from], ['TWILIO_ACCOUNT_SID', saved.sid]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test("a driver's text reply is saved for the load note; urgent words are flagged", async () => {
  const { processSms } = await import('./voice.js');
  const saved = process.env.TWILIO_AUTH_TOKEN;
  process.env.TWILIO_AUTH_TOKEN = TOKEN;
  try {
    const db = fakeDb();
    const url = `${URL}?mode=sms`;
    const params = { MessageSid: 'SM1', From: '+15555550100', Body: 'Broke down near Memphis, waiting on tow' };
    const loadOrders = async () => ({ A: [{ id: '9', status: 'BOOKED', driver: 'Rodney', driverPhone: '5555550100', landstarLoadId: '191000777' }] });
    const reply = await processSms({ params, url, signature: twilioSignature(TOKEN, url, params) }, { getClient: () => db, loadOrders });
    assert.match(reply.xml, /Thanks, got it/);
    const row = db.rows.get('SM1');
    assert.equal(row.call_type, 'text');
    assert.equal(row.urgent, true);
    assert.equal(row.known_load.loadId, '9');
    assert.equal(row.issue.loadId, '191000777');
    const forged = await processSms({ params, url, signature: 'nope' }, { getClient: () => db, loadOrders });
    assert.equal(forged.status, 403);
  } finally {
    if (saved === undefined) delete process.env.TWILIO_AUTH_TOKEN; else process.env.TWILIO_AUTH_TOKEN = saved;
  }
});

test('lane texts: only the TMS owner may start them; approved drivers get each live load once', async () => {
  const { processLaneTexts } = await import('./voice.js');
  const { TMS_OWNER_ID } = await import('../src/lib/teamAdmin.js');
  const saved = { from: process.env.TWILIO_FROM_NUMBER, sid: process.env.TWILIO_ACCOUNT_SID };
  process.env.TWILIO_FROM_NUMBER = '+15555550199';
  process.env.TWILIO_ACCOUNT_SID = 'AC1';
  try {
    const rows = new Map();
    const db = {
      auth: { getUser: async token => ({ data: { user: { id: token === 'owner' ? TMS_OWNER_ID : 'someone-else' } } }) },
      from: () => ({
        select: () => ({ eq: (_, key) => ({ maybeSingle: async () => ({ data: rows.get(key) || null }) }) }),
        upsert: async row => { rows.set(row.key, row); return {}; }
      })
    };
    const loadOrders = async () => ({ A: [
      { id: '1', status: 'BOOKED', driver: 'Mike', driverPhone: '5555550100', origSt: 'TX', destSt: 'NJ' },
      { id: '2', status: 'OPEN', landstarLoadId: '1901', origCity: 'LAREDO', origSt: 'TX', destCity: 'EDISON', destSt: 'NJ', pickupTime: '11/30/2026 0800', rateInput: '3000' }
    ] });
    const texts = [];
    const text = async message => { texts.push(message); return { sent: true }; };
    const now = new Date(2026, 10, 28, 10, 0);
    const body = { approved: { 5555550100: 'Mike' } };
    assert.equal((await processLaneTexts({ authorization: 'Bearer teammate', body }, { getClient: () => db, loadOrders, text, now })).status, 401);
    const first = await processLaneTexts({ authorization: 'Bearer owner', body }, { getClient: () => db, loadOrders, text, now });
    assert.equal(first.body.sent, 1, JSON.stringify(first));
    assert.equal(texts[0].to, '+15555550100');
    assert.match(texts[0].body, /Landstar #1901/);
    assert.doesNotMatch(texts[0].body, /3000/);
    const again = await processLaneTexts({ authorization: 'Bearer owner', body }, { getClient: () => db, loadOrders, text, now });
    assert.equal(again.body.sent, 0, 'each load once per driver');
  } finally {
    for (const [name, value] of [['TWILIO_FROM_NUMBER', saved.from], ['TWILIO_ACCOUNT_SID', saved.sid]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test("the caller's name is said at most twice in a call (Daniel 2026-11-29)", async () => {
  const { withoutRepeatedName } = await import('./_lib/callAgent.js');
  const said = [{ who: 'agent', text: 'Hi Rodney, thanks for calling Landstar.' }, { who: 'agent', text: 'Thanks, Rodney.' }];
  assert.equal(withoutRepeatedName('Sorry to hear that, Rodney. What happened?', 'Rodney', said), 'Sorry to hear that. What happened?');
  assert.equal(withoutRepeatedName('Rodney, when can they load you?', 'Rodney', said), 'When can they load you?');
  assert.equal(withoutRepeatedName('Thanks, Rodney.', 'Rodney', said.slice(0, 1)), 'Thanks, Rodney.', 'second time is fine');
  assert.equal(withoutRepeatedName('Okay.', '', said), 'Okay.');
});

test('a caller can ask about every account Daniel works, never Ivan\'s SNB list (12/10)', async () => {
  const { loadCallOrders } = await import('./voice.js');
  const orders = await loadCallOrders({}, {
    own: async () => ({ 'Para 1522166 - HAZ': [{ id: '1' }] }),
    shared: async () => ({ 'AMERI 18347- ATZ': [{ id: '2' }], 'COOLM 2698845 - FLAT': [{ id: '3' }], 'R X O 2429200 - VAN': [{ id: '4' }], 'R X O 2429200 - SNB': [{ id: '5' }] })
  });
  assert.deepEqual(Object.keys(orders).sort(), ['AMERI 18347- ATZ', 'COOLM 2698845 - FLAT', 'Para 1522166 - HAZ', 'R X O 2429200 - VAN']);
  const down = await loadCallOrders({}, { own: async () => ({ A: [] }), shared: async () => { throw new Error('down'); } });
  assert.deepEqual(Object.keys(down), ['A'], 'shared accounts down: his own list still answers');
});

test('morning check-in texts and text replies: his own list, his AMERI and Coolmore accounts, and his own bookings in RXO VAN (12/13)', async () => {
  const { loadCheckinOrders } = await import('./voice.js');
  const orders = await loadCheckinOrders({}, {
    own: async () => ({ 'Para 1522166 - HAZ': [{ id: '1' }], 'R X O 2429200 - Flat': [{ id: '9' }] }),
    shared: async () => ({
      'AMERI 18347- ATZ': [{ id: '2' }], 'AMERI 18347- ATZ - HAZ': [{ id: '6' }], 'COOLM 2698845 - FLAT': [{ id: '3' }],
      'R X O 2429200 - VAN': [{ id: '4' }, { id: '44' }], 'R X O 2429200 - SNB': [{ id: '5' }], 'R X O 2429200 - AHP': [{ id: '7' }]
    }),
    bookings: async () => new Set(['R X O 2429200 - VAN|4', 'R X O 2429200 - SNB|5'])
  });
  assert.deepEqual(Object.keys(orders).sort(), ['AMERI 18347- ATZ', 'AMERI 18347- ATZ - HAZ', 'COOLM 2698845 - FLAT', 'Para 1522166 - HAZ', 'R X O 2429200 - Flat', 'R X O 2429200 - VAN'],
    'teammates\' own lists (SNB, AHP) never');
  assert.deepEqual(orders['R X O 2429200 - VAN'].map(load => load.id), ['4'], 'in RXO VAN only the loads he booked (Olga books there too)');
  const down = await loadCheckinOrders({}, { own: async () => ({ A: [] }), shared: async () => { throw new Error('down'); } });
  assert.deepEqual(Object.keys(down), ['A'], 'shared accounts down: his own list still gets its texts');
  const noLog = await loadCheckinOrders({}, { own: async () => ({}), shared: async () => ({ 'R X O 2429200 - VAN': [{ id: '4' }], 'AMERI 18347- ATZ': [{ id: '2' }] }), bookings: async () => { throw new Error('down'); } });
  assert.deepEqual(Object.keys(noLog), ['AMERI 18347- ATZ'], 'bookings record unreadable: nobody in RXO VAN is texted by mistake');
});

// Daniel 2026-12-15: "add delivery tracking for the driver texts". A text was only ever known as "Twilio
// took it"; 12 morning texts had gone out and no driver had answered by text in two weeks.
test('text deliveries: only the TMS owner may ask; Twilio\'s list comes back without the words, newer than "since"', async () => {
  const { processTextStatus } = await import('./voice.js');
  const { TMS_OWNER_ID } = await import('../src/lib/teamAdmin.js');
  const saved = { from: process.env.TWILIO_FROM_NUMBER, sid: process.env.TWILIO_ACCOUNT_SID, token: process.env.TWILIO_AUTH_TOKEN };
  process.env.TWILIO_FROM_NUMBER = '+15555550199';
  process.env.TWILIO_ACCOUNT_SID = 'AC1';
  process.env.TWILIO_AUTH_TOKEN = 'secret';
  try {
    const now = new Date('2026-12-15T18:00:00Z');
    const since = Date.parse('2026-12-15T06:00:00Z');
    const rows = new Map([['checkinRefused', { value: JSON.stringify({
      'AMERI 18347- ATZ|2555983': { day: '2026-12-15', code: 21610, message: 'Attempt to send to unsubscribed recipient', at: Date.parse('2026-12-15T13:00:05Z') },
      'Para 1522166 - HAZ|1': { day: '2026-12-12', code: 21614, message: 'old', at: Date.parse('2026-12-12T13:00:05Z') }
    }) }]]);
    const db = {
      auth: { getUser: async token => ({ data: { user: { id: token === 'owner' ? TMS_OWNER_ID : 'someone-else' } } }) },
      from: () => ({ select: () => ({ eq: (_, key) => ({ maybeSingle: async () => ({ data: rows.get(key) || null }) }) }) })
    };
    const asked = [];
    const pages = {
      first: { messages: [
        { direction: 'outbound-api', to: '+15555550100', status: 'delivered', error_code: null, date_sent: 'Tue, 15 Dec 2026 13:00:03 +0000', body: 'Good morning Pat, Daniel with Landstar here. Are you good to go for today\'s pickup in Dallas, TX (load 1)? Please reply with your ETA to the shipper. Thank you! Reply STOP to stop texts.' },
        { direction: 'outbound-api', to: '+15555550101', status: 'undelivered', error_code: 30007, error_message: 'Carrier violation', date_sent: 'Tue, 15 Dec 2026 13:00:04 +0000', body: 'Good morning Sam, Daniel with Landstar here. Please reply with your location and ETA for load 2. Thank you! Reply STOP to stop texts.' },
        { direction: 'inbound', to: '+15555550199', status: 'received', date_sent: 'Tue, 15 Dec 2026 13:05:00 +0000', body: 'On my way' }
      ], next_page_uri: '/2010-04-01/Accounts/AC1/Messages.json?Page=1&PageToken=abc' },
      second: { messages: [
        { direction: 'outbound-api', to: '+15555550102', status: 'failed', error_code: 30006, date_sent: null, date_created: 'Tue, 15 Dec 2026 16:22:30 +0000', body: 'Upload your paperwork here: https://landstar-tms-reading-cffe.vercel.app/p/AbC123xyz_9' },
        { direction: 'outbound-api', to: '+15555550103', status: 'delivered', date_sent: 'Tue, 15 Dec 2026 02:00:00 +0000', body: 'Hi Lee, Daniel with Landstar here. New loads on your lanes:\nLandstar #1' }
      ], next_page_uri: null }
    };
    const fetchImpl = async (url, options) => {
      asked.push({ url, auth: options.headers.Authorization });
      return { ok: true, json: async () => (/PageToken=abc/.test(url) ? pages.second : pages.first) };
    };
    assert.equal((await processTextStatus({ authorization: 'Bearer teammate', body: { since } }, { getClient: () => db, fetchImpl, now })).status, 401);
    assert.equal(asked.length, 0, 'nobody else even reaches Twilio');
    const result = await processTextStatus({ authorization: 'Bearer owner', body: { since } }, { getClient: () => db, fetchImpl, now });
    assert.equal(result.status, 200);
    assert.match(asked[0].url, /Accounts\/AC1\/Messages\.json\?From=%2B15555550199&PageSize=200$/);
    assert.equal(asked[0].auth, `Basic ${Buffer.from('AC1:secret').toString('base64')}`);
    assert.equal(asked[1].url, 'https://api.twilio.com/2010-04-01/Accounts/AC1/Messages.json?Page=1&PageToken=abc');
    assert.deepEqual(result.body.messages.map(item => `${item.to} ${item.kind} ${item.status} ${item.errorCode}`), [
      '+15555550100 checkin delivered 0',
      '+15555550101 checkin undelivered 30007',
      '+15555550102 paperwork failed 30006'
    ], 'no texts from drivers, nothing from before "since" (the 2 AM lane text)');
    assert.equal(result.body.messages[0].at, Date.parse('2026-12-15T13:00:03Z'));
    assert.ok(!JSON.stringify(result.body).includes('Good morning'), 'the words of the texts stay with Twilio');
    assert.deepEqual(result.body.refused, [{ customer: 'AMERI 18347- ATZ', loadId: '2555983', code: 21610, message: 'Attempt to send to unsubscribed recipient', at: Date.parse('2026-12-15T13:00:05Z') }]);
    // Twilio not answering is said, not shown as "no texts".
    const down = await processTextStatus({ authorization: 'Bearer owner', body: { since } }, { getClient: () => db, fetchImpl: async () => ({ ok: false, status: 503 }), now });
    assert.equal(down.status, 502);
    // Never further back than two days, whatever is asked.
    const far = await processTextStatus({ authorization: 'Bearer owner', body: { since: 1 } }, { getClient: () => db, fetchImpl, now });
    assert.equal(far.body.since, now.getTime() - 2 * 86400000);
    assert.equal(far.body.messages.length, 4, 'the 2 AM text is within two days');
    // Newest first: a page that reaches back past "since" is the last one read.
    asked.length = 0;
    const reversed = async url => { asked.push(url); return { ok: true, json: async () => ({ messages: pages.second.messages, next_page_uri: '/2010-04-01/Accounts/AC1/Messages.json?Page=1&PageToken=abc' }) }; };
    const short = await processTextStatus({ authorization: 'Bearer owner', body: { since } }, { getClient: () => db, fetchImpl: reversed, now });
    assert.equal(asked.length, 1);
    assert.deepEqual(short.body.messages.map(item => item.kind), ['paperwork']);
  } finally {
    for (const [name, value] of [['TWILIO_FROM_NUMBER', saved.from], ['TWILIO_ACCOUNT_SID', saved.sid], ['TWILIO_AUTH_TOKEN', saved.token]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test('morning check-ins: a text Twilio refuses is kept with its reason, and does not stop the other drivers', async () => {
  const { processCheckins } = await import('./voice.js');
  const saved = { secret: process.env.CRON_SECRET, from: process.env.TWILIO_FROM_NUMBER, sid: process.env.TWILIO_ACCOUNT_SID };
  process.env.CRON_SECRET = 'cron';
  process.env.TWILIO_FROM_NUMBER = '+15555550199';
  process.env.TWILIO_ACCOUNT_SID = 'AC1';
  try {
    const rows = new Map();
    const db = { from: () => ({
      select: () => ({ eq: (_, key) => ({ maybeSingle: async () => ({ data: rows.get(key) || null }) }) }),
      upsert: async row => { rows.set(row.key, row); return {}; }
    }) };
    const on = (id, driver, phone) => ({ id, status: 'BOOKED', driver, driverPhone: phone, pickupTime: '12/15/2026 0800', deliveryTime: '12/16/2026 1500' });
    const loadOrders = async () => ({ A: [on('1', 'Stopped', '5555550100'), on('2', 'Slow', '5555550101'), on('3', 'Fine', '5555550102')] });
    const text = async message => {
      if (message.to === '+15555550100') return { sent: false, reason: 'Twilio 400', code: 21610, message: 'Attempt to send to unsubscribed recipient' };
      if (message.to === '+15555550101') { const error = new Error('The operation was aborted due to timeout'); error.name = 'TimeoutError'; throw error; }
      return { sent: true, sid: 'SM3' };
    };
    const now = new Date(2026, 11, 15, 13, 0);
    const result = await processCheckins({ authorization: 'Bearer cron' }, { getClient: () => db, loadOrders, text, now });
    assert.deepEqual(result.body, { sent: 1, refused: 2 });
    assert.deepEqual(Object.keys(JSON.parse(rows.get('checkinSent').value)), ['A|3']);
    const refused = JSON.parse(rows.get('checkinRefused').value);
    assert.equal(refused['A|1'].code, 21610);
    assert.match(refused['A|1'].message, /unsubscribed/);
    assert.equal(refused['A|2'].message, 'the texting service did not answer');
    assert.equal(refused['A|1'].at, now.getTime());
    // A clean morning writes no such record.
    rows.clear();
    await processCheckins({ authorization: 'Bearer cron' }, { getClient: () => db, loadOrders, text: async () => ({ sent: true }), now });
    assert.equal(rows.has('checkinRefused'), false);
  } finally {
    for (const [name, value] of [['CRON_SECRET', saved.secret], ['TWILIO_FROM_NUMBER', saved.from], ['TWILIO_ACCOUNT_SID', saved.sid]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test('sending a text: Twilio\'s reason for a refusal and the message id are kept', async () => {
  const { sendSms } = await import('./_lib/driverText.js');
  const saved = { sid: process.env.TWILIO_ACCOUNT_SID, token: process.env.TWILIO_AUTH_TOKEN };
  process.env.TWILIO_ACCOUNT_SID = 'AC1';
  process.env.TWILIO_AUTH_TOKEN = 'secret';
  try {
    const message = { to: '+15555550100', from: '+15555550199', body: 'hello' };
    assert.deepEqual(await sendSms({ ...message, fetchImpl: async () => ({ ok: true, json: async () => ({ sid: 'SM123', status: 'queued' }) }) }), { sent: true, sid: 'SM123' });
    assert.deepEqual(await sendSms({ ...message, fetchImpl: async () => ({ ok: false, status: 400, json: async () => ({ code: 21610, message: 'Attempt to send to unsubscribed recipient', status: 400 }) }) }),
      { sent: false, reason: 'Twilio 400', code: 21610, message: 'Attempt to send to unsubscribed recipient' });
    assert.deepEqual(await sendSms({ ...message, fetchImpl: async () => ({ ok: false, status: 502, json: async () => { throw new Error('not JSON'); } }) }),
      { sent: false, reason: 'Twilio 502', code: 0, message: '' });
  } finally {
    for (const [name, value] of [['TWILIO_ACCOUNT_SID', saved.sid], ['TWILIO_AUTH_TOKEN', saved.token]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});
