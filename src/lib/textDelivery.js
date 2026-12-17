// 📱 Did a driver's text reach the phone? (Daniel 2026-12-15: "add delivery tracking for the driver texts".
// Until then a text was only ever known as "the texting service took it": that morning 12 check-in texts
// went out at 7 AM and not one driver had answered by text in two weeks.) The texting service (Twilio)
// keeps what became of every message; api/voice.js ?mode=textstatus reads the day's messages, and the TMS
// shows the result on the booked load and in one notice each morning. Nothing here sends anything.
//
// delivery: { since, checkedAt, messages: [{ to, status, errorCode, errorMessage, at, kind }],
//             refused: [{ customer, loadId, code, message, at }] }
//   messages: what the texting service has for each text sent since `since`;
//   refused: morning texts it would not even take (the driver replied STOP, not a mobile number...).

// A phone number as the 10 digits both sides can compare ("+1 (555) 555-0100" -> "5555550100").
export const phoneKey = phone => {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
};

// Which of the TMS's texts a message is, told from its words (the texting service does not keep that): the
// 7 AM check-in, new loads on a driver's lanes, the paperwork link, or anything else.
export function textKind(body) {
  const text = String(body || '');
  if (/^Good morning\b/i.test(text) && /Daniel with Landstar here/i.test(text)) return 'checkin';
  if (/New loads on your lanes/i.test(text)) return 'lane';
  if (/\/p\/[A-Za-z0-9_-]{6,}/.test(text)) return 'paperwork';
  return 'other';
}

// Why a text was not delivered, in plain words (Twilio's error codes). An unknown code is shown with
// Twilio's own words for it.
const WHY = {
  30003: 'the phone was off or out of reach',
  30004: "the driver's phone company blocked it",
  30005: 'that number is not in service',
  30006: 'that number is a landline or cannot get texts',
  30007: "the driver's phone company filtered it as spam",
  30008: 'the phone company gave no reason',
  30034: 'the texting number is not registered for business texts yet (A2P 10DLC)',
  21211: 'that phone number is not valid',
  21610: 'the driver replied STOP to this number',
  21614: 'that number cannot get texts (not a mobile number)'
};
export function whyNotDelivered(errorCode, errorMessage = '') {
  const code = Number(errorCode) || 0;
  if (WHY[code]) return WHY[code];
  const said = String(errorMessage || '').trim().replace(/\.$/, '');
  if (code) return `error ${code}${said ? ` (${said})` : ''}`;
  return said || 'no reason was given';
}

// One message -> its state: 'delivered' (the phone confirmed it), 'failed', 'sent' (handed to the phone
// company, which never confirmed the phone got it) or 'waiting' (still going out).
export function textState(message) {
  const status = String(message?.status || '').toLowerCase();
  if (status === 'delivered') return 'delivered';
  if (status === 'undelivered' || status === 'failed') return 'failed';
  if (status === 'sent') return 'sent';
  return 'waiting';
}

const KIND_WORDS = { checkin: 'Morning text', paperwork: 'Paperwork link text', lane: 'New-loads text' };
export const kindWords = kind => KIND_WORDS[kind] || 'Text';

const clockText = at => new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

// One message in a few words: "Morning text delivered 7:00 AM".
export function textLine(message, { timeText = clockText } = {}) {
  const state = textState(message);
  const what = kindWords(message?.kind);
  const time = Number(message?.at) > 0 ? ` ${timeText(Number(message.at))}` : '';
  if (state === 'delivered') return `${what} delivered${time}`;
  if (state === 'failed') return `${what} NOT delivered: ${whyNotDelivered(message.errorCode, message.errorMessage)}`;
  if (state === 'sent') return `${what} sent${time}, but the phone has not confirmed it`;
  return `${what} on its way`;
}

// What to show on a booked load: a morning text the service refused for it, then its driver's texts of
// the day (newest first, one per kind, at most `limit`). -> [{ state, line }]
export function loadTextLines(delivery, customer, load, { limit = 2, timeText = clockText } = {}) {
  if (!delivery) return [];
  const lines = [];
  const refused = (delivery.refused || []).find(item => item.customer === customer && String(item.loadId) === String(load?.id));
  if (refused) lines.push({ state: 'failed', line: `Morning text NOT sent: ${whyNotDelivered(refused.code, refused.message)}` });
  const phone = phoneKey(load?.driverPhone);
  if (phone.length !== 10) return lines;
  const seen = new Set();
  const mine = (delivery.messages || []).filter(message => phoneKey(message.to) === phone)
    .sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
  for (const message of mine) {
    const kind = message.kind || 'other';
    if (seen.has(kind)) continue;
    seen.add(kind);
    lines.push({ state: textState(message), line: textLine(message, { timeText }) });
    if (lines.length >= limit) break;
  }
  return lines.slice(0, limit);
}

const firstName = name => String(name || '').trim().split(/\s+/)[0] || '';
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

// The once-a-morning notice about the check-in texts. entries: [{ customer, load }] booked loads, to name
// the load behind a phone number. -> null while there is nothing to say (no check-in texts today, or they
// are still going out), else { day, tone: 'auto' | 'warn', text }.
// A text is given SETTLE_MS to be confirmed before the notice is written, so "on its way" is not news.
export const SETTLE_MS = 10 * 60 * 1000;
export function morningTextReport(delivery, entries = [], { now = Date.now(), settleMs = SETTLE_MS } = {}) {
  if (!delivery) return null;
  const checkins = (delivery.messages || []).filter(message => message.kind === 'checkin');
  const refused = delivery.refused || [];
  if (!checkins.length && !refused.length) return null;
  // The newest check-in to each phone.
  const byPhone = new Map();
  for (const message of checkins) {
    const phone = phoneKey(message.to);
    const known = byPhone.get(phone);
    if (!known || (Number(message.at) || 0) > (Number(known.at) || 0)) byPhone.set(phone, message);
  }
  const texts = [...byPhone.values()];
  const newest = Math.max(0, ...texts.map(message => Number(message.at) || 0), ...refused.map(item => Number(item.at) || 0));
  const moving = texts.some(message => textState(message) === 'waiting');
  if (moving && now - newest < settleMs) return null;
  const nameOf = phone => {
    const entry = entries.find(item => phoneKey(item?.load?.driverPhone) === phone);
    if (!entry) return `the phone ending ${phone.slice(-4)}`;
    const driver = firstName(entry.load.driver);
    return `#${entry.load.id}${driver ? ` ${driver}` : ''}`;
  };
  const count = state => texts.filter(message => textState(message) === state).length;
  const failed = texts.filter(message => textState(message) === 'failed');
  const parts = [];
  if (count('delivered')) parts.push(`${count('delivered')} delivered`);
  if (count('sent')) parts.push(`${count('sent')} sent but not confirmed by the phone`);
  if (count('waiting')) parts.push(`${count('waiting')} still on the way`);
  if (failed.length) parts.push(`${failed.length} NOT delivered`);
  if (refused.length) parts.push(`${refused.length} not sent at all`);
  let text = `📱 Morning driver texts (${plural(texts.length + refused.length, 'driver', 'drivers')}): ${parts.join(', ')}.`;
  const problems = [
    ...failed.map(message => ({ who: nameOf(phoneKey(message.to)), why: whyNotDelivered(message.errorCode, message.errorMessage) })),
    ...refused.map(item => ({ who: `#${item.loadId}`, why: whyNotDelivered(item.code, item.message) }))
  ];
  if (problems.length) {
    const reasons = [...new Set(problems.map(item => item.why))];
    // Every one failed the same way: that is about the texting number, not about one driver's phone.
    if (reasons.length === 1 && problems.length > 1) text += ` All ${problems.length} for the same reason: ${reasons[0]} (${problems.slice(0, 8).map(item => item.who).join(', ')}).`;
    else text += ` ${problems.slice(0, 8).map(item => `${item.who}: ${item.why}`).join('; ')}.`;
    text += problems.length === 1 ? ' That driver did not get the text.' : ' Those drivers did not get the text.';
  }
  const day = new Date(newest || now).toDateString();
  return { day, tone: problems.length ? 'warn' : 'auto', text };
}
