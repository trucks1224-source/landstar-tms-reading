import crypto from 'node:crypto';
import { sendPaperworkLinkText } from './_lib/paperworkUpload.js';
import { getServiceClient, secretsMatch } from './_lib/server.js';
import { waitUntil } from '@vercel/functions';
import { greeting, nextCallTurn, nextCallReply } from './_lib/callAgent.js';
import { loadSharedOrders } from './assistant.js';
import { TMS_OWNER_ID } from '../src/lib/teamAdmin.js';
import { loadOwnerOrders, buildDriverText, sendSms, findDriverLoad, laneMatchesForCall, loadNumbersIn, findLoadByNumber, lanesFromSpeech } from './_lib/driverText.js';
import { dueCheckins, checkinText, isUrgentText, loadKey } from './_lib/checkins.js';
import { laneTextsDue, laneText, sentKey } from '../src/lib/laneTexts.js';
import { textKind } from '../src/lib/textDelivery.js';
import { isTmsOwner, isTeammateList } from '../src/lib/teamAdmin.js';

// 📞 The AI phone line (Daniel 2026-11-28): calls Daniel misses forward to a Twilio number, Twilio
// calls this webhook, and the AI (api/_lib/callAgent.js) asks the driver for the lane they want,
// their truck, and any offer on a load. Each call is saved in the call_leads table
// (supabase/call-leads.sql) and shows in the TMS's 📞 Calls section. Only Twilio may call this:
// every request is checked against TWILIO_AUTH_TOKEN (Vercel settings).
// Daniel 2026-11-29: "I don't like that voice ... wanted to sound more real": Google's Chirp3-HD
// voice (Twilio beta). TWILIO_VOICE in Vercel can swap it, e.g. Google.en-US-Chirp3-HD-Charon (male).
const VOICE = String(process.env.TWILIO_VOICE || '').trim() || 'Google.en-US-Chirp3-HD-Aoede';

const AI_LIMIT_MS = 11000;

const escapeXml = text => String(text || '').replace(/[<>&'"]/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[char]));

// Twilio's signature: HMAC-SHA1 of the full URL plus every POST field (sorted by name, name+value).
export function twilioSignature(authToken, url, params) {
  const data = Object.keys(params || {}).sort().reduce((text, key) => text + key + params[key], url);
  return crypto.createHmac('sha1', authToken).update(Buffer.from(data, 'utf8')).digest('base64');
}

export function isFromTwilio(authToken, url, params, signature) {
  if (!authToken || !signature) return false;
  const expected = Buffer.from(twilioSignature(authToken, url, params));
  const actual = Buffer.from(String(signature));
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

// What the caller hears next: say + listen, or say + hang up.
export function twiml(reply, { done = false, action = '/api/voice' } = {}) {
  const say = `<Say voice="${VOICE}">${escapeXml(reply)}</Say>`;
  if (done) return `<?xml version="1.0" encoding="UTF-8"?><Response>${say}<Hangup/></Response>`;
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Gather input="speech" action="${action}" method="POST" speechTimeout="auto" timeout="6" language="en-US">${say}</Gather>`
    + `<Say voice="${VOICE}">Sorry, I did not catch that. Daniel will call you back. Bye now.</Say><Hangup/></Response>`;
}

// Ring Daniel's own phone first (FORWARD_TO_NUMBER in Vercel, e.g. +15551234567); the AI answers
// only if he doesn't pick up within RING_SECONDS (Daniel 2026-11-28: "only the calls I miss").
const RING_SECONDS = 20;
export function ringFirstTwiml(number) {
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Dial timeout="${RING_SECONDS}" answerOnBridge="true" action="/api/voice?stage=after-ring" method="POST"><Number>${escapeXml(number)}</Number></Dial></Response>`;
}

// agent: the fast spoken reply. extract: the call details (name, offer, lanes), read after the reply
// is sent (later = Vercel's waitUntil), so the caller never waits for them. Tests pass their own agent,
// which returns the details itself.
// The loads a caller can ask about (Daniel 2026-12-10, "do these three ideas": "Phone line knows every
// account"): his own list plus the shared accounts he owns or is in (AMERI, COOLM, RXO VAN...), but
// never Ivan's SNB list. Check-in and lane texts still use his own list only.
export async function loadCallOrders(db, { own = loadOwnerOrders, shared = loadSharedOrders } = {}) {
  const mine = await own(db);
  let others = {};
  try { others = await shared(db, TMS_OWNER_ID); } catch { others = {}; }
  const notSnb = Object.fromEntries(Object.entries(others || {}).filter(([name]) => !/\bSNB\b/i.test(name)));
  return { ...notSnb, ...mine };
}

export async function processVoice({ params, url, signature }, { getClient = getServiceClient, agent = nextCallReply, extract = agent === nextCallReply ? nextCallTurn : null, later = waitUntil, text = sendSms, loadOrders = loadCallOrders } = {}) {
  if (!isFromTwilio(process.env.TWILIO_AUTH_TOKEN, url, params, signature)) return { status: 403, xml: '<Response><Reject/></Response>' };
  const forwardTo = String(process.env.FORWARD_TO_NUMBER || '').trim();
  const afterRing = /[?&]stage=after-ring\b/.test(url);
  // A new call: ring Daniel first. After the ring: he talked to them -> done; otherwise the AI.
  if (forwardTo && !afterRing && !params.SpeechResult && !params.DialCallStatus) {
    const { data } = await (getClient()?.from('call_leads').select('call_sid').eq('call_sid', String(params.CallSid || '')).maybeSingle() || Promise.resolve({ data: null }));
    if (!data) return { status: 200, xml: ringFirstTwiml(forwardTo) };
  }
  if (afterRing && String(params.DialCallStatus || '') === 'completed') {
    return { status: 200, xml: '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>' };
  }
  const callSid = String(params.CallSid || '');
  const from = String(params.From || '');
  const speech = String(params.SpeechResult || '').trim();
  const db = getClient();
  const now = new Date().toISOString();
  let lead = null;
  if (db && callSid) {
    const { data } = await db.from('call_leads').select('*').eq('call_sid', callSid).maybeSingle();
    lead = data;
  }
  const transcript = Array.isArray(lead?.transcript) ? lead.transcript : [];
  const save = async patch => {
    if (!db || !callSid) return;
    await db.from('call_leads').upsert({ call_sid: callSid, from_number: from, updated_at: now, ...patch }, { onConflict: 'call_sid' });
  };
  // First request of the call: is this a driver on one of Daniel's booked loads? Then the greeting.
  if (!speech && !transcript.length) {
    let known = null;
    try { known = findDriverLoad(await loadOrders(db), from); } catch { known = null; }
    const hello = greeting(known);
    await save({ transcript: [{ who: 'agent', text: hello }], status: 'in_progress', created_at: now, known_load: known || {} });
    return { status: 200, xml: twiml(hello) };
  }
  const known = lead?.known_load && lead.known_load.loadId ? lead.known_load : null;
  const withCaller = speech ? [...transcript, { who: 'caller', text: speech }] : transcript;
  let turn;
  let context = { from, known, matches: [], asked: [], turns: 0 };
  try {
    if (!process.env.ANTHROPIC_API_KEY) throw new Error('no AI key');
    // Load numbers the caller said: open or covered. A driver who named a lane, or asked about a
    // covered load: the open loads on Landstar that fit (near the covered load's pickup), for the AI to mention.
    let matches = [];
    let asked = [];
    let orders = null;
    const numbers = loadNumbersIn(withCaller.filter(line => line.who === 'caller').map(line => line.text).join(' '));
    // Daniel 2026-11-29: drivers can search by pickup and delivery city instead of a load number.
    // Cities just said come first, so the AI can read the load back in this same reply.
    const lanes = [...lanesFromSpeech(speech), ...(Array.isArray(lead?.lanes) ? lead.lanes : [])];
    const findMatches = (laneList, skip) => laneMatchesForCall(laneList, orders, 5).filter(item => !skip.has(item.landstarLoadId)).slice(0, 3);
    let skip = new Set();
    if (numbers.length || lanes.length) {
      try {
        orders = await loadOrders(db);
        asked = numbers.slice(0, 3).map(number => findLoadByNumber(orders, number))
          // A 10-digit number we don't know is a phone number, not a load.
          .filter(item => item && !(item.notFound && item.number.length >= 10));
        const near = asked.filter(item => item.covered && item.origSt).map(item => ({ origin: `${item.origCity}, ${item.origSt}`, destination: '' }));
        skip = new Set(asked.map(item => item.landstarLoadId).filter(Boolean));
        matches = findMatches([...lanes, ...near], skip);
      } catch { matches = []; }
    }
    const turns = withCaller.filter(line => line.who === 'caller').length;
    context = { from, known, matches, asked, turns };
    // Twilio says "application error" and hangs up after 15 seconds: give up on the AI at 11.
    let timer;
    const tooSlow = new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('AI took too long')), AI_LIMIT_MS); });
    try {
      ({ turn } = await Promise.race([agent(withCaller, context), tooSlow]));
    } finally { clearTimeout(timer); }
  } catch (error) {
    console.error('Call helper failed:', error?.message || error);
    turn = { reply: 'Thanks for calling. Daniel will call you back shortly. Bye now.', done: true, summary: speech ? `Said: ${speech}` : 'Call ended early' };
  }
  const finalTranscript = [...withCaller, { who: 'agent', text: turn.reply }];
  // The transcript is saved before answering: the caller's next words come in a few seconds.
  await save({ transcript: finalTranscript, status: turn.done ? 'done' : 'in_progress', ...(turn.summary && !extract ? { summary: String(turn.summary).slice(0, 300) } : {}) });

  // The details: name, offers, lanes, problem; then, when the call is over and the driver named a
  // lane, a text with up to 3 loads that fit (no rates).
  const saveDetails = async () => {
    let details = turn;
    if (extract && process.env.ANTHROPIC_API_KEY) {
      try { details = { ...(await extract(finalTranscript, context)).turn, reply: turn.reply, done: turn.done }; } catch (error) {
        console.error('Call details failed:', error?.message || error);
        return;
      }
    }
    const patch = {
      ...(details.summary ? { summary: String(details.summary).slice(0, 300) } : {}),
      ...(details.driverName !== undefined ? {
        driver_name: details.driverName || '', company: details.company || '', truck: details.truck || '', mc: details.mc || '',
        callback_number: details.callbackNumber || '', lanes: details.lanes || [], offers: details.offers || [],
        call_type: details.callType || 'lane', urgent: Boolean(details.urgent),
        issue: details.issue && details.issue.kind ? { ...details.issue, loadId: details.issue.loadId || known?.landstarLoadId || known?.loadId || '' } : {}
      } : {})
    };
    if (turn.done && (details.lanes || []).length && process.env.TWILIO_ACCOUNT_SID) {
      try {
        const body = buildDriverText(details.lanes, await loadOrders(db));
        if (body) {
          const result = await text({ to: from, from: String(params.To || ''), body });
          patch.transcript = [...finalTranscript, { who: 'text', text: result.sent ? body : `Text not sent (${result.reason})` }];
        }
      } catch (error) {
        console.error('Driver text failed:', error?.message || error);
      }
    }
    if (Object.keys(patch).length) await save(patch);
  };
  if (extract) later(saveDetails().catch(error => console.error('Call details failed:', error?.message || error)));
  else await saveDetails();
  return { status: 200, xml: twiml(turn.reply, { done: turn.done }) };
}

// The loads whose drivers get the morning check-in text, and whose text replies are read: his own list
// plus his AMERI and Coolmore accounts, which are shared ones (Daniel 2026-12-11: "the drivers that are
// doing loads for AMERI need to still be tracked"; AMERI #2555768 and COOLM #45 got no text that
// morning). Other shared accounts (RXO VAN with ANP, Ivan's SNB) hold other agents' bookings: left out.
// 12/13 ("also include RXO account ... AMERI drivers should also be getting the text messages"): in his
// other shared accounts (RXO VAN, where Olga books too) the loads HE booked get the text as well, told
// by his own bookings record; a teammate's own list (SNB, AHP, HJK) never.
export async function loadOwnerBookings(db) {
  const { data } = await db.from('app_data').select('value').eq('user_id', TMS_OWNER_ID).eq('key', 'landstar_bookingLog').maybeSingle();
  let log = [];
  try { log = JSON.parse(data?.value || '[]') || []; } catch { log = []; }
  return new Set(log.filter(entry => entry && !entry.removed).map(entry => `${entry.customer}|${entry.loadId}`));
}
export async function loadCheckinOrders(db, { own = loadOwnerOrders, shared = loadSharedOrders, bookings = loadOwnerBookings } = {}) {
  const mine = await own(db);
  let others = {};
  try { others = await shared(db, TMS_OWNER_ID); } catch { others = {}; }
  const his = {};
  let booked = null;
  for (const [name, loads] of Object.entries(others || {})) {
    if (isTeammateList(name)) continue;
    if (/^(AMERI|COOLM)\b/i.test(name)) { his[name] = loads; continue; }
    if (booked === null) { try { booked = await bookings(db); } catch { booked = new Set(); } }
    const bookedByHim = (loads || []).filter(load => booked.has(`${name}|${load?.id}`));
    if (bookedByHim.length) his[name] = bookedByHim;
  }
  return { ...his, ...mine };
}

// 📱 Morning check-ins (GET /api/voice?mode=checkin, Vercel's daily timer with CRON_SECRET): each
// driver on the road gets one text asking for location and ETA (api/_lib/checkins.js).
export async function processCheckins({ authorization }, { getClient = getServiceClient, loadOrders = loadCheckinOrders, text = sendSms, now = new Date() } = {}) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !secretsMatch(authorization, `Bearer ${secret}`)) return { status: 401, body: { error: 'Not allowed.' } };
  const from = process.env.TWILIO_FROM_NUMBER;
  if (!from || !process.env.TWILIO_ACCOUNT_SID) return { status: 200, body: { sent: 0, note: 'Texting is not set up (TWILIO_FROM_NUMBER, TWILIO_ACCOUNT_SID).' } };
  const db = getClient();
  if (!db) return { status: 503, body: { error: 'No database.' } };
  const { data } = await db.from('team_data').select('value').eq('key', 'checkinSent').maybeSingle();
  let sent = {};
  try { sent = JSON.parse(data?.value || '{}') || {}; } catch { sent = {}; }
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString().slice(0, 10);
  let count = 0;
  // A text the service would not take (the driver replied STOP, not a mobile number, no answer) used to
  // leave no trace: on 12/15 a pickup-day load with a phone had no mark and nobody could say why. Each is
  // kept with its reason for the TMS (?mode=textstatus), and one bad send no longer stops the rest.
  const refused = {};
  for (const item of dueCheckins(await loadOrders(db), sent, now)) {
    let result;
    try {
      result = await text({ to: item.to, from, body: checkinText(item.load, now) });
    } catch (error) {
      result = { sent: false, message: error?.name === 'TimeoutError' ? 'the texting service did not answer' : String(error?.message || error).slice(0, 200) };
    }
    const key = loadKey(item.customer, item.load);
    if (result.sent) { sent[key] = today; count += 1; }
    else refused[key] = { day: today, code: Number(result.code) || 0, message: String(result.message || result.reason || '').slice(0, 200), at: now.getTime() };
  }
  // Keep only this week's marks.
  const weekAgo = new Date(now.getTime() - 7 * 86400000).toISOString().slice(0, 10);
  sent = Object.fromEntries(Object.entries(sent).filter(([, day]) => day >= weekAgo));
  await db.from('team_data').upsert({ key: 'checkinSent', value: JSON.stringify(sent), updated_at: now.toISOString() }, { onConflict: 'key' });
  if (Object.keys(refused).length) {
    const { data: earlier } = await db.from('team_data').select('value').eq('key', 'checkinRefused').maybeSingle();
    let all = {};
    try { all = JSON.parse(earlier?.value || '{}') || {}; } catch { all = {}; }
    all = Object.fromEntries(Object.entries({ ...all, ...refused }).filter(([, item]) => String(item?.day || '') >= weekAgo));
    await db.from('team_data').upsert({ key: 'checkinRefused', value: JSON.stringify(all), updated_at: now.toISOString() }, { onConflict: 'key' });
  }
  return { status: 200, body: { sent: count, refused: Object.keys(refused).length } };
}

// 📱 What became of the texts (POST /api/voice?mode=textstatus, the owner's TMS; Daniel 2026-12-15: "add
// delivery tracking for the driver texts"). A text was only ever known as "Twilio took it"; Twilio itself
// keeps every message with what happened to it (delivered, or not and why). This reads the messages sent
// from the texting number since `since` and hands them back without their words, plus the morning texts
// Twilio refused outright. It sends nothing.
const TEXT_STATUS_PAGES = 3; // 200 messages a page
export async function processTextStatus({ authorization, body }, { getClient = getServiceClient, fetchImpl = fetch, now = new Date() } = {}) {
  const db = getClient();
  if (!db) return { status: 503, body: { error: 'No database.' } };
  const token = String(authorization || '').replace(/^Bearer\s+/i, '').trim();
  const { data: caller } = token ? await db.auth.getUser(token) : { data: null };
  if (!caller?.user || !isTmsOwner(caller.user.id)) return { status: 401, body: { error: 'Only the TMS owner can see the text deliveries.' } };
  const from = process.env.TWILIO_FROM_NUMBER;
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const secret = process.env.TWILIO_AUTH_TOKEN;
  // At most the last two days (the TMS asks from midnight).
  const asked = Number(body?.since) || 0;
  const since = Math.max(asked > 0 ? asked : now.getTime() - 86400000, now.getTime() - 2 * 86400000);
  if (!from || !sid || !secret) return { status: 200, body: { since, checkedAt: now.getTime(), messages: [], refused: [], note: 'Texting is not set up (Twilio).' } };
  const headers = { Authorization: `Basic ${Buffer.from(`${sid}:${secret}`).toString('base64')}` };
  // Twilio lists the newest first. No date filter: one that goes by the day a text was SENT could leave out
  // a text that failed before it was sent, the very kind this is for. Reading stops at the first page that
  // reaches back past `since`.
  let url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json?From=${encodeURIComponent(from)}&PageSize=200`;
  const messages = [];
  let reachedOlder = false;
  for (let page = 0; url && page < TEXT_STATUS_PAGES; page += 1) {
    const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(8000) });
    if (!response.ok) return { status: 502, body: { error: `The texting service did not answer (Twilio ${response.status}).` } };
    const answer = await response.json();
    for (const item of answer?.messages || []) {
      const at = Date.parse(item.date_sent || item.date_created || '') || 0;
      if (at && at < since) { reachedOlder = true; continue; }
      if (!/^outbound/i.test(String(item?.direction || ''))) continue;
      messages.push({
        to: String(item.to || ''), status: String(item.status || ''), errorCode: Number(item.error_code) || 0,
        errorMessage: String(item.error_message || '').slice(0, 160), at, kind: textKind(item.body)
      });
    }
    url = !reachedOlder && answer?.next_page_uri ? `https://api.twilio.com${answer.next_page_uri}` : '';
  }
  const { data } = await db.from('team_data').select('value').eq('key', 'checkinRefused').maybeSingle();
  let kept = {};
  try { kept = JSON.parse(data?.value || '{}') || {}; } catch { kept = {}; }
  const refused = Object.entries(kept).filter(([, item]) => Number(item?.at) >= since).map(([key, item]) => {
    const cut = key.lastIndexOf('|');
    return { customer: key.slice(0, cut), loadId: key.slice(cut + 1), code: Number(item.code) || 0, message: String(item.message || ''), at: Number(item.at) || 0 };
  });
  return { status: 200, body: { since, checkedAt: now.getTime(), messages, refused } };
}

// 📱 A text a driver sends to the Twilio number (POST /api/voice?mode=sms): saved like a call
// (call_type 'text') so the TMS adds it to that driver's load as a note; urgent words alert Daniel.
export async function processSms({ params, url, signature }, { getClient = getServiceClient, loadOrders = loadCheckinOrders } = {}) {
  if (!isFromTwilio(process.env.TWILIO_AUTH_TOKEN, url, params, signature)) return { status: 403, xml: '<Response/>' };
  const db = getClient();
  const from = String(params.From || '');
  const body = String(params.Body || '').trim().slice(0, 1000);
  const sid = String(params.MessageSid || params.SmsSid || '');
  if (db && sid && body) {
    let known = null;
    try { known = findDriverLoad(await loadOrders(db), from); } catch { known = null; }
    const urgent = isUrgentText(body);
    const now = new Date().toISOString();
    await db.from('call_leads').upsert({
      call_sid: sid, from_number: from, transcript: [{ who: 'caller', text: body }], driver_name: known?.driver || '', truck: known?.truck || '',
      summary: body, status: 'done', call_type: 'text', urgent, known_load: known || {},
      issue: urgent ? { kind: 'other', loadId: known?.landstarLoadId || known?.loadId || '', location: '', safe: '', canMove: '', newEta: '', charges: '', details: `Text: ${body}` } : {},
      created_at: now, updated_at: now
    }, { onConflict: 'call_sid' });
  }
  return { status: 200, xml: '<?xml version="1.0" encoding="UTF-8"?><Response><Message>Thanks, got it. Daniel will see this.</Message></Response>' };
}

// 📱 Texts to regular drivers about new loads on their lanes (POST /api/voice?mode=notify, Daniel
// 2026-11-28). Daniel's TMS calls this every 10 minutes with his sign-in and the drivers he approved;
// the website finds live Landstar loads on their past lanes (src/lib/laneTexts.js) and texts each
// load once per driver (marks kept a week in team_data 'laneTextSent'). Never a rate.
export async function processLaneTexts({ authorization, body }, { getClient = getServiceClient, loadOrders = loadOwnerOrders, text = sendSms, now = new Date() } = {}) {
  const db = getClient();
  if (!db) return { status: 503, body: { error: 'No database.' } };
  const token = String(authorization || '').replace(/^Bearer\s+/i, '').trim();
  const { data: caller } = token ? await db.auth.getUser(token) : { data: null };
  if (!caller?.user || !isTmsOwner(caller.user.id)) return { status: 401, body: { error: 'Only the TMS owner can send lane texts.' } };
  const from = process.env.TWILIO_FROM_NUMBER;
  if (!from || !process.env.TWILIO_ACCOUNT_SID) return { status: 200, body: { sent: 0, note: 'Texting is not set up yet (Twilio).' } };
  const approved = body?.approved && typeof body.approved === 'object' ? body.approved : {};
  const { data } = await db.from('team_data').select('value').eq('key', 'laneTextSent').maybeSingle();
  let sent = {};
  try { sent = JSON.parse(data?.value || '{}') || {}; } catch { sent = {}; }
  const today = now.toISOString().slice(0, 10);
  const texted = [];
  for (const item of laneTextsDue(await loadOrders(db), approved, sent, now)) {
    const result = await text({ to: item.to, from, body: laneText(item.name, item.loads) });
    if (!result.sent) continue;
    for (const load of item.loads) sent[sentKey(item.phone, load)] = today;
    texted.push({ name: item.name, loads: item.loads.map(load => String(load.landstarLoadId)) });
  }
  if (texted.length) {
    const weekAgo = new Date(now.getTime() - 7 * 86400000).toISOString().slice(0, 10);
    sent = Object.fromEntries(Object.entries(sent).filter(([, day]) => day >= weekAgo));
    await db.from('team_data').upsert({ key: 'laneTextSent', value: JSON.stringify(sent), updated_at: now.toISOString() }, { onConflict: 'key' });
  }
  return { status: 200, body: { sent: texted.length, texted } };
}

const NOTIFY_ORIGINS = ['http://127.0.0.1:5173', 'http://localhost:5173', 'https://landstar-tms-reading-cffe.vercel.app'];

function readParams(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  return Object.fromEntries(new URLSearchParams(String(req.body || '')));
}

export default async function handler(req, res) {
  const mode = new URL(req.url, 'https://x').searchParams.get('mode') || '';
  if (mode === 'checkin') {
    try {
      const result = await processCheckins({ authorization: req.headers.authorization });
      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('Check-in texts failed:', error);
      return res.status(500).json({ error: 'Check-in texts failed.' });
    }
  }
  // 📎 The paperwork link by text (api/_lib/paperworkUpload.js): the owner's TMS asks, once per link.
  if (mode === 'podlink') {
    const origin = String(req.headers.origin || '');
    if (NOTIFY_ORIGINS.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    }
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
    try {
      const host = req.headers['x-forwarded-host'] || req.headers.host;
      const result = await sendPaperworkLinkText({ authorization: req.headers.authorization, body: readParams(req), site: `https://${host}` }, { db: getServiceClient(), text: sendSms });
      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('Paperwork link text failed:', error);
      return res.status(500).json({ error: 'The text was not sent.' });
    }
  }
  if (mode === 'notify') {
    const origin = String(req.headers.origin || '');
    if (NOTIFY_ORIGINS.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    }
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
    try {
      const result = await processLaneTexts({ authorization: req.headers.authorization, body: readParams(req) });
      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('Lane texts failed:', error);
      return res.status(500).json({ error: 'Lane texts failed.' });
    }
  }
  // 📱 What became of the day's texts: the owner's TMS asks every few minutes. Nothing is sent.
  if (mode === 'textstatus') {
    const origin = String(req.headers.origin || '');
    if (NOTIFY_ORIGINS.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    }
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
    try {
      const result = await processTextStatus({ authorization: req.headers.authorization, body: readParams(req) });
      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('Text deliveries failed:', error);
      return res.status(500).json({ error: 'The text deliveries could not be read.' });
    }
  }
  res.setHeader('Content-Type', 'text/xml');
  if (req.method !== 'POST') return res.status(405).send('<Response/>');
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const url = `https://${host}${req.url}`;
  if (mode === 'sms') {
    try {
      const result = await processSms({ params: readParams(req), url, signature: req.headers['x-twilio-signature'] });
      return res.status(result.status).send(result.xml);
    } catch (error) {
      console.error('Text from driver failed:', error);
      return res.status(200).send('<Response/>');
    }
  }
  try {
    const result = await processVoice({ params: readParams(req), url, signature: req.headers['x-twilio-signature'] });
    return res.status(result.status).send(result.xml);
  } catch (error) {
    console.error('Phone line failed:', error);
    return res.status(200).send(twiml('Sorry, Daniel will call you back shortly. Bye now.', { done: true }));
  }
}
