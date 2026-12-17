// Paramount tracking emails: find the "Rate Confirmation for order: <order#>" thread in
// the connected Gmail account, reply-all inside it, and list replies from other people.
// Used by the local TMS server (vite.config.js -> /api/paramount-email).
import { pdfText, pdfTextFull, readTurvoRateCon } from './pdfText.js';
import { getAccessToken, getMessageText, getServiceClient } from './server.js';
import { findPaperworkLink, listUploadedPaperwork, downloadUploadedPaperwork } from './paperworkUpload.js';
import { isBlockedProspect, isProspectFollowUpExcluded } from '../../src/lib/prospects.js';
import JSZip from 'jszip';
import { odtXmlToText, parseSettlementText, mergeUnbilledText, IVAN_EMAIL as IVAN_SETTLEMENT_EMAIL } from '../../src/lib/settlement.js';
import { buildAlertHtml } from './alertEmailHtml.js';
import { checkCarrierMc } from './fmcsa.js';
import { pushTeamFuel } from './teamFuel.js';
import { createGmailMeter, createThreadCache, runAs } from './gmailUsage.js';
import { DISPATCH_QUERY, parseDispatchSubject, parseDispatchPdf, isAmeriDispatch, dispatchRecipients, buildDispatchNotice, sentKey, AMERI_DISPATCH_MARK,
  AMERI_POD_MARK, POD_DRAFTS_FIRST, buildPodReminder, findAmeriLoad, podDeliveryDay, podReminderDue,
  POD_FORWARD_DRAFTS_FIRST, buildPodForward, pickCarrierPodFiles } from './ameriDispatch.js';
import { TENDER_DRAFTS_FIRST, TENDER_REMINDERS_FROM, buildTenderReminder, dayStart, tenderReminderDue } from './tenderReminders.js';
import { parseCarrierInquiry, isCarrierInquiry, isAmeriLoadNumber, datReferenceOf, authoredText as carrierAuthoredText, findMcNumber, findCarrierRate, AMERI_CONTACTS, ameriContactKey } from '../../src/lib/carrierOffers.js';

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';
const oneLine = value => String(value || '').replace(/[\r\n]+/g, ' ').trim();

// "Heather Locke <heather.locke@rlglobal.com>, x@y.com" -> ["Heather Locke <heather.locke@rlglobal.com>", "x@y.com"]
export function splitAddresses(value) {
  const out = [];
  let current = '';
  let quoted = false;
  let angle = 0;
  for (const ch of String(value || '')) {
    if (ch === '"') quoted = !quoted;
    if (!quoted && ch === '<') angle += 1;
    if (!quoted && ch === '>') angle = Math.max(0, angle - 1);
    if (ch === ',' && !quoted && !angle) {
      if (current.trim()) out.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

export function emailOf(address) {
  const text = String(address || '');
  return (text.match(/<([^>]+)>/)?.[1] || text).trim().toLowerCase();
}

const header = (message, name) => (message?.payload?.headers || [])
  .find(item => item.name.toLowerCase() === name.toLowerCase())?.value || '';

// The thread must be Paramount's rate confirmation for exactly this order number.
export function isRateConfirmationSubject(subject, orderNumber) {
  const order = String(orderNumber || '').trim();
  if (!/^\d{4,}$/.test(order)) return false;
  const match = String(subject || '').match(/Rate Confirmation for order:?\s*#?\s*(\d+)/i);
  return Boolean(match && match[1] === order && /paramount/i.test(subject));
}

// Reply-all recipients for the newest message of the thread, never including my own address.
// To: whoever wrote the newest message that isn't mine (else that message's To);
// Cc: everyone else on it.
export function buildReplyAll(messages, myEmail) {
  const me = String(myEmail || '').toLowerCase();
  const list = (messages || []).filter(message => !header(message, 'X-TMS-RXO-Forward'));
  if (!list.length) return { to: [], cc: [] };
  const latest = list[list.length - 1];
  const latestOther = [...list].reverse().find(message => emailOf(header(message, 'From')) !== me) || latest;
  const seen = new Set([me]);
  const take = values => values.filter(address => {
    const email = emailOf(address);
    if (!email || !email.includes('@') || seen.has(email)) return false;
    seen.add(email);
    return true;
  });
  const fromLatest = emailOf(header(latest, 'From')) === me ? [] : splitAddresses(header(latest, 'From'));
  const to = take([...fromLatest, ...splitAddresses(header(latestOther, 'From')), ...splitAddresses(header(latest, 'Reply-To'))]);
  const cc = take([
    ...splitAddresses(header(latest, 'To')), ...splitAddresses(header(latest, 'Cc')),
    ...splitAddresses(header(latestOther, 'To')), ...splitAddresses(header(latestOther, 'Cc'))
  ]);
  if (!to.length && cc.length) to.push(cc.shift());
  return { to, cc };
}

// Messages from other people (not me) newer than `sinceMs`, for the TMS reply alerts.
// (The caller leaves out the rate confirmation itself, the thread's first message.)
export function findNewReplies(messages, myEmail, sinceMs = 0) {
  const me = String(myEmail || '').toLowerCase();
  return (messages || [])
    .filter(message => emailOf(header(message, 'From')) !== me && Number(message.internalDate) > Number(sinceMs || 0))
    .map(message => ({
      id: message.id,
      from: header(message, 'From'),
      at: new Date(Number(message.internalDate)).toISOString(),
      snippet: String(message.snippet || '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').slice(0, 300)
    }));
}

// Every email that goes to RXO also copies RXO's tracking desk (Daniel's rule, 2026-11-24).
export const RXO_TRACKING_COPY = 'chatracking2@rxo.com';
export function withRxoTrackingCopy({ to = [], cc = [], ...rest }) {
  const all = [...to, ...cc].map(emailOf);
  if (!all.some(email => /@rxo\.com$/i.test(email)) || all.includes(RXO_TRACKING_COPY)) return { to, cc, ...rest };
  return { to, cc: [...cc, RXO_TRACKING_COPY], ...rest };
}

export function buildReplyMessage(message) {
  const { to, cc, subject, inReplyTo, references, text, from } = withRxoTrackingCopy(message);
  const replySubject = /^re:/i.test(subject) ? subject : `RE: ${subject}`;
  const encodedSubject = `=?UTF-8?B?${Buffer.from(oneLine(replySubject), 'utf8').toString('base64')}?=`;
  const headers = [
    from ? `From: ${oneLine(from)}` : null,
    `To: ${to.map(oneLine).join(', ')}`,
    cc.length ? `Cc: ${cc.map(oneLine).join(', ')}` : null,
    `Subject: ${encodedSubject}`,
    inReplyTo ? `In-Reply-To: ${oneLine(inReplyTo)}` : null,
    inReplyTo || references ? `References: ${oneLine([references, inReplyTo].filter(Boolean).join(' '))}` : null,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64'
  ].filter(Boolean);
  return `${headers.join('\r\n')}\r\n\r\n${Buffer.from(String(text || ''), 'utf8').toString('base64')}`;
}

let gmailRetryAt = 0;
let gmailNextRequestAt = 0;
// What each check costs Gmail (action 'gmailUsage'), and unchanged threads served from their last copy.
const gmailMeter = createGmailMeter();
let threadCache = createThreadCache();
let threadCacheToken = '';
const gmailReads = new Map();
async function gmailJson(accessToken, url, options = {}) {
  if (Date.now() < gmailRetryAt) {
    throw new Error('Gmail quota limit reached. Email checks are paused briefly and will retry on the next poll.');
  }
  const isRead = !options.method || options.method === 'GET';
  if (!isRead) gmailReads.clear();
  const cached = gmailReads.get(url);
  if (isRead && cached?.accessToken === accessToken && cached.at + 30000 > Date.now()) { gmailMeter.cached(url); return cached.promise; }
  // A thread that has not changed since it was downloaded (its historyId in a list moments ago): the copy.
  const unchanged = isRead && accessToken === threadCacheToken ? threadCache.get(url) : null;
  if (unchanged) { gmailMeter.cached(url); return unchanged; }
  const promise = requestGmailJson(accessToken, url, options).then(result => {
    if (isRead) {
      // One account's threads only (the website serves teammates' own Gmail through this code too).
      if (accessToken !== threadCacheToken) { threadCacheToken = accessToken; threadCache = createThreadCache(); }
      threadCache.noteList(url, result);
      threadCache.noteThread(url, result);
    }
    return result;
  });
  if (isRead) {
    gmailReads.set(url, { at: Date.now(), accessToken, promise });
    for (const [key, item] of gmailReads) {
      if (item.at + 30000 <= Date.now()) gmailReads.delete(key);
    }
  }
  try {
    const result = await promise;
    if (!isRead) gmailReads.clear();
    return result;
  } catch (error) {
    if (gmailReads.get(url)?.promise === promise) gmailReads.delete(url);
    throw error;
  }
}

async function requestGmailJson(accessToken, url, options = {}) {
  const startAt = Math.max(Date.now(), gmailNextRequestAt);
  // Half a second between Gmail requests; tests set GMAIL_REQUEST_SPACING_MS=0 so they do not wait.
  const spacing = process.env.GMAIL_REQUEST_SPACING_MS ? Number(process.env.GMAIL_REQUEST_SPACING_MS) : 500;
  gmailNextRequestAt = startAt + (Number.isFinite(spacing) && spacing >= 0 ? spacing : 500);
  const delay = startAt - Date.now();
  if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
  if (Date.now() < gmailRetryAt) {
    throw new Error('Gmail quota limit reached. Email checks are paused briefly and will retry on the next poll.');
  }
  gmailMeter.request(url, options.method || 'GET');
  const response = await fetch(url, { ...options, headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', ...(options.headers || {}) } });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const reason = result.error?.message || `Gmail request failed (HTTP ${response.status})`;
    if (response.status === 401 && savedToken.token === accessToken) savedToken = { refreshToken: '', token: '', until: 0 };
    if (response.status === 429 || /quota exceeded|rate limit|userRateLimitExceeded/i.test(reason)) {
      gmailMeter.quota();
      const retrySeconds = Number(response.headers.get('Retry-After'));
      gmailRetryAt = Date.now() + Math.max(60, Number.isFinite(retrySeconds) ? retrySeconds : 60) * 1000;
      gmailNextRequestAt = gmailRetryAt;
      gmailReads.clear();
    }
    throw new Error(/insufficient|scope/i.test(reason)
      ? 'Gmail is not allowed to send yet. Reconnect Gmail once at /api/gmail-connect to add send permission.'
      : reason);
  }
  return result;
}

// Google's access token lasts an hour: kept 45 minutes instead of asking for a new one on every check (12/17: with a
// new token each time, the 30-second read cache and the thread copies never matched and every check re-read Gmail).
const TOKEN_KEEP_MS = 45 * 60 * 1000;
let savedToken = { refreshToken: '', token: '', until: 0 };
async function cachedAccessToken(refreshToken) {
  if (savedToken.refreshToken === refreshToken && savedToken.token && Date.now() < savedToken.until) return savedToken.token;
  const token = await getAccessToken(refreshToken);
  savedToken = { refreshToken, token, until: Date.now() + TOKEN_KEEP_MS };
  return token;
}

async function connect() {
  const supabase = getServiceClient();
  if (!supabase || !process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
    throw new Error('Gmail is not set up on this computer (.env needs SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET).');
  }
  const { data, error } = await supabase.from('gmail_connection').select('refresh_token, email').eq('id', 1).maybeSingle();
  if (error) throw error;
  if (!data?.refresh_token) throw new Error('Gmail is not connected yet.');
  const accessToken = await cachedAccessToken(data.refresh_token);
  let email = data.email;
  if (!email) email = (await gmailJson(accessToken, `${GMAIL}/profile`)).emailAddress;
  return { accessToken, myEmail: String(email || '').toLowerCase() };
}

// The newest Paramount rate-confirmation thread for the order, with its messages.
async function findThread(accessToken, orderNumber) {
  const query = `subject:"Rate Confirmation for order" "${orderNumber}" newer_than:30d`;
  const list = await gmailJson(accessToken, `${GMAIL}/threads?q=${encodeURIComponent(query)}&maxResults=10`);
  for (const { id } of list.threads || []) {
    const thread = await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(id)}?format=metadata`
      + '&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Reply-To'
      + '&metadataHeaders=Subject&metadataHeaders=Message-ID&metadataHeaders=References'
      + '&metadataHeaders=X-TMS-Driver-Update&metadataHeaders=X-TMS-Daily-Update');
    const messages = (thread.messages || []).sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
    if (messages.length && isRateConfirmationSubject(header(messages[0], 'Subject'), orderNumber)) {
      return { threadId: thread.id, messages };
    }
  }
  return null;
}

// No rate-confirmation email? Paramount updates may go on any Paramount (rlglobal.com)
// thread that mentions the load number (Daniel's rule, 2026-11-13): newest one wins.
async function findParamountThreadByOrder(accessToken, orderNumber) {
  const order = String(orderNumber || '').trim();
  if (!/^\d{4,}$/.test(order)) return null;
  const query = `"${order}" newer_than:30d`;
  const list = await gmailJson(accessToken, `${GMAIL}/threads?q=${encodeURIComponent(query)}&maxResults=20`);
  for (const { id } of list.threads || []) {
    const thread = await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(id)}?format=metadata`
      + '&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Reply-To'
      + '&metadataHeaders=Subject&metadataHeaders=Message-ID&metadataHeaders=References'
      + '&metadataHeaders=X-TMS-Driver-Update&metadataHeaders=X-TMS-Daily-Update');
    const messages = (thread.messages || []).sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
    if (!messages.length) continue;
    const subject = header(messages[0], 'Subject');
    const mentionsOrder = new RegExp(`\\b${order}\\b`).test(subject);
    const fromParamount = messages.some(message =>
      [header(message, 'From'), header(message, 'To'), header(message, 'Cc')]
        .flatMap(splitAddresses).some(address => /@rlglobal\.com$/i.test(emailOf(address))));
    if (mentionsOrder && fromParamount) return { threadId: thread.id, messages };
  }
  return null;
}

// RXO tracking asks for updates in emails like "Update Request - Order # 24474092 Coeymans, NY → Pittston, PA"
// Also accepts "Order # <order#> <lane>"; those messages must ask for an update in
// their body before they are treated as requests.
export function parseRxoRequestSubject(subject) {
  const text = String(subject || '');
  return text.match(/update\s*request\b[\s\S]*?order\s*#?\s*(\d{6,})/i)?.[1]
    || text.match(/^(?:(?:re|fw|fwd):\s*)*order\s*#\s*(\d{6,})\b/i)?.[1] || '';
}

const isRxoAddress = address => /@rxo\.com$/i.test(emailOf(address));

function isRxoUpdateRequest(message, threadSubject = '') {
  const subject = header(message, 'Subject') || threadSubject;
  if (!isRxoAddress(header(message, 'From')) || !parseRxoRequestSubject(subject)) return false;
  if (/update\s*request\b/i.test(subject)) return true;
  const text = getMessageText(message.payload || {});
  const authored = text.split(/(?:^|\n)\s*(?:On .+wrote:|From:|_{5,}|>{1,})/i)[0];
  return /\bplease\s+provide\b[\s\S]{0,100}\bupdates?\b|\b(?:please\s+)?(?:send|provide)\s+(?:us\s+)?(?:an?\s+|the\s+)?(?:status\s+)?update\b|\b(?:out|in)\s+time\s+from\s+(?:the\s+)?shipper\b/i.test(authored);
}

const RXO_REQUEST_SUBJECTS = '{subject:"Update Request" subject:Order}';

const IVAN_EMAIL = 'ivan.lopez@landstarmail.com';
const isSnb = postingCode => String(postingCode || '').trim().toUpperCase() === 'SNB';
export function withLoadIvanCopy({ to = [], cc = [] }, postingCode) {
  if (!isSnb(postingCode)) {
    return { to: to.filter(address => emailOf(address) !== IVAN_EMAIL), cc: cc.filter(address => emailOf(address) !== IVAN_EMAIL) };
  }
  const present = new Set([...to, ...cc].map(emailOf));
  return { to, cc: present.has(IVAN_EMAIL) ? cc : [...cc, IVAN_EMAIL] };
}

// Every Paramount (PARA) customer update also goes to these two, on top of the
// thread's own reply-all recipients (Daniel's rule, 2026-11-13).
export const PARAMOUNT_UPDATE_COPIES = ['litzy.torres@rlglobal.com', 'afterhours@rlglobal.com'];
export function withParamountCopies({ to = [], cc = [] }) {
  const present = new Set([...to, ...cc].map(emailOf));
  return { to, cc: [...cc, ...PARAMOUNT_UPDATE_COPIES.filter(email => !present.has(email))] };
}

// RXO update requests still waiting for an answer: the thread's newest message is from RXO.
export function findOpenRxoRequests(threads, myEmail, postingCodes = {}) {
  const me = String(myEmail || '').toLowerCase();
  return (threads || []).flatMap(({ id, messages }) => {
    const list = [...(messages || [])].filter(message => !header(message, 'X-TMS-RXO-Forward'))
      .sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
    if (!list.length) return [];
    const orderNumber = parseRxoRequestSubject(header(list[0], 'Subject'));
    const latest = list[list.length - 1];
    const from = header(latest, 'From');
    if (!orderNumber || !isRxoUpdateRequest(latest, header(list[0], 'Subject')) || emailOf(from) === me) return [];
    return [{
      threadId: id, messageId: latest.id, orderNumber, subject: header(list[0], 'Subject'), from,
      at: new Date(Number(latest.internalDate)).toISOString(),
      snippet: String(latest.snippet || '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').slice(0, 300),
      ...withLoadIvanCopy(buildReplyAll(list, me), postingCodes[orderNumber])
    }];
  });
}

const THREAD_HEADERS = '&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Reply-To'
  + '&metadataHeaders=Subject&metadataHeaders=Message-ID&metadataHeaders=References';

export function findRxoForwardRequests(threads, myEmail, now = Date.now()) {
  return (threads || []).flatMap(thread => {
    const sent = new Set((thread.messages || []).filter(message => emailOf(header(message, 'From')) === myEmail)
      .map(message => header(message, 'X-TMS-RXO-Forward')).filter(Boolean));
    return (thread.messages || []).filter(message => !sent.has(message.id)
      && Number(message.internalDate) <= now && now - Number(message.internalDate) <= 3 * 86400000
      && isRxoUpdateRequest(message, header(thread.messages[0], 'Subject')))
      .map(message => ({
        threadId: thread.id, messageId: message.id,
        orderNumber: parseRxoRequestSubject(header(message, 'Subject') || header(thread.messages[0], 'Subject'))
      }));
  });
}

async function handleRxoEmail({ action, threadId, messageId, text, postingCode, postingCodes = {} }) {
  if (action === 'rxoForward') {
    return { status: 409, body: { error: 'Separate forwards to Ivan are disabled. Reply-all with the available update for SNB loads instead.' } };
  }
  const { accessToken, myEmail } = await connect();
  if (action === 'rxoRequests') {
    const query = `from:rxo.com ${RXO_REQUEST_SUBJECTS} newer_than:3d`;
    const list = await gmailJson(accessToken, `${GMAIL}/threads?q=${encodeURIComponent(query)}&maxResults=25`);
    const threads = [];
    for (const { id } of list.threads || []) {
      threads.push(await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(id)}?format=full`));
    }
    return { status: 200, body: {
      requests: findOpenRxoRequests(threads, myEmail, postingCodes)
    } };
  }
  // rxoSend: reply-all in an RXO update-request thread (checked again before sending).
  const body = String(text || '').trim();
  if (!/^[0-9a-f]{8,}$/i.test(String(threadId || ''))) return { status: 400, body: { error: 'Missing email thread.' } };
  if (!body || body.length > 20000) return { status: 400, body: { error: 'The email text is empty or too long.' } };
  const thread = await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(threadId)}?format=full`);
  const messages = (thread.messages || []).sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
  if (!messages.length || !parseRxoRequestSubject(header(messages[0], 'Subject'))
    || !messages.some(message => isRxoUpdateRequest(message))) {
    return { status: 409, body: { error: 'That email is not an RXO update request.' } };
  }
  const recipients = withLoadIvanCopy(buildReplyAll(messages, myEmail), postingCode);
  if (!recipients.to.length) return { status: 409, body: { error: 'Nobody to reply to on that email thread.' } };
  const latest = messages[messages.length - 1];
  const raw = buildReplyMessage({
    to: recipients.to, cc: recipients.cc, subject: header(messages[0], 'Subject'),
    inReplyTo: header(latest, 'Message-ID'), references: header(latest, 'References'), text: body
  });
  const sent = await gmailJson(accessToken, `${GMAIL}/messages/send`, {
    method: 'POST', body: JSON.stringify({ raw: Buffer.from(raw, 'utf8').toString('base64url'), threadId: thread.id })
  });
  return { status: 200, body: { ok: true, id: sent.id, threadId: thread.id, ...recipients } };
}

// ---------- AMERI carrier emails from DAT (2026-12-08) ----------
// Carriers email "<Origin>, ST to <Dest>, ST for MM/DD" ("From load posted on DAT") to Daniel's
// Landstar address, which reaches trucks1224@gmail.com. The TMS answers in the thread (To the
// carrier, Cc his Landstar address) and reports what the carrier answers.
export const LANDSTAR_CC = 'daniel.gomez@landstarmail.com';
// DAT's inquiries, plus carriers' own emails naming a lane in an AMERI state (Daniel 2026-12-09).
const CARRIER_INQUIRY_QUERY = 'newer_than:3d -from:me -from:mineralstech.com -from:landstarmail.com -from:landstar.com -from:rxo.com -from:rlglobal.com'
  + ' ("posted on DAT" OR subject:(WY OR SD OR TX OR PA OR WA OR CO))';

// ...plus emails whose subject holds one of the TMS's AMERI load numbers (12/10: Habeck Trucking's
// "1214BEA1" has no state in its subject and was never found).
export function carrierInquiryQuery(loadIds = []) {
  // DAT-made loads as DAT shows them to carriers ("DAT-K7EDOK" -> "DATK7EDO", 12/17).
  const asSearched = id => (/^DAT-/.test(id) ? datReferenceOf(id) : id);
  const ids = [...new Set((Array.isArray(loadIds) ? loadIds : []).map(id => asSearched(String(id || '').toUpperCase().trim()))
    .filter(id => isAmeriLoadNumber(id) || (/^DAT[A-Z0-9]{3,5}$/.test(id) && /\d/.test(id))))].slice(0, 150);
  return ids.length ? CARRIER_INQUIRY_QUERY.replace(/\)$/, ' OR subject:(' + ids.join(' OR ') + '))') : CARRIER_INQUIRY_QUERY;
}

export function summarizeCarrierThreads(threads, myEmail, landstarCc = LANDSTAR_CC) {
  const me = String(myEmail || '').toLowerCase();
  return (threads || []).flatMap(({ id, messages }) => {
    const list = [...(messages || [])].sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
    const first = list[0];
    if (!first) return [];
    const subject = header(first, 'Subject');
    if (emailOf(header(first, 'From')) === me || !isCarrierInquiry(subject, getMessageText(first.payload || {}), header(first, 'From'))) return [];
    const mine = list.filter(message => emailOf(header(message, 'From')) === me);
    const lastMine = mine[mine.length - 1];
    const carrierTexts = list.filter(message => emailOf(header(message, 'From')) !== me)
      .map(message => carrierAuthoredText(getMessageText(message.payload || {})));
    const answers = lastMine ? list.filter(message => Number(message.internalDate) > Number(lastMine.internalDate)
      && emailOf(header(message, 'From')) !== me) : [];
    const latest = list[list.length - 1];
    const recipients = buildReplyAll(list, me);
    if (landstarCc && ![...recipients.to, ...recipients.cc].map(emailOf).includes(landstarCc)) recipients.cc.push(landstarCc);
    return [{
      threadId: id, subject, inquiry: parseCarrierInquiry(subject, getMessageText(first.payload || {})), carrier: header(first, 'From'),
      firstMessageId: first.id, latestMessageId: latest.id, replied: mine.length > 0,
      askedAt: new Date(Number(first.internalDate) || 0).toISOString(),
      // When Daniel last answered in this email: a second email the carrier sent before that needs no answer.
      repliedAt: lastMine ? new Date(Number(lastMine.internalDate) || 0).toISOString() : '',
      mc: carrierTexts.map(findMcNumber).find(Boolean) || '',
      inquiryText: carrierTexts[0]?.slice(0, 400) || '',
      answers: answers.map(message => {
        const text = carrierAuthoredText(getMessageText(message.payload || {}));
        return {
          id: message.id, from: header(message, 'From'), at: new Date(Number(message.internalDate)).toISOString(),
          text: text.slice(0, 600), rate: findCarrierRate(text), mc: findMcNumber(text)
        };
      }),
      ...recipients
    }];
  });
}

// connectGmail / landstarCc: Daniel's by default; a teammate's own through api/prospect-email.js.
export async function handleCarrierOffers({ action, threadId, text, loadIds }, { connectGmail = connect, landstarCc = LANDSTAR_CC } = {}) {
  const { accessToken, myEmail } = await connectGmail();
  if (action === 'carrierInquiries') {
    const list = await gmailJson(accessToken, `${GMAIL}/threads?q=${encodeURIComponent(carrierInquiryQuery(loadIds))}&maxResults=40`);
    const threads = [];
    for (const { id } of list.threads || []) {
      threads.push(await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(id)}?format=full`));
    }
    const summaries = summarizeCarrierThreads(threads, myEmail, landstarCc);
    // A carrier's load question filed under Promotions or archived (Daniel 2026-12-11: "Any email that
    // they're asking for load information should not be going in my promotions folder"): back to the
    // inbox, Primary. Labels only. Needs the gmail.modify permission (reconnect Gmail once); without it
    // nothing happens.
    // Only questions not answered yet and filed under Promotions: an email Daniel archived himself stays archived.
    const asked = new Set(summaries.filter(item => !item.replied).map(item => item.threadId));
    for (const thread of threads) {
      if (!asked.has(thread.id)) continue;
      const labels = new Set((thread.messages || []).flatMap(message => message.labelIds || []));
      if (!labels.has('CATEGORY_PROMOTIONS')) continue;
      await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(thread.id)}/modify`, {
        method: 'POST', body: JSON.stringify({ addLabelIds: ['INBOX', 'CATEGORY_PERSONAL'], removeLabelIds: ['CATEGORY_PROMOTIONS'] })
      }).catch(() => null);
    }
    return { status: 200, body: { threads: summaries } };
  }
  // carrierOfferSend: reply in a carrier's DAT inquiry thread (checked again before sending).
  const body = String(text || '').trim();
  if (!/^[0-9a-f]{8,}$/i.test(String(threadId || ''))) return { status: 400, body: { error: 'Missing email thread.' } };
  if (!body || body.length > 20000) return { status: 400, body: { error: 'The email text is empty or too long.' } };
  const thread = await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(threadId)}?format=full`);
  const [summary] = summarizeCarrierThreads([thread], myEmail, landstarCc);
  if (!summary) return { status: 409, body: { error: 'That email is not a carrier\'s DAT load inquiry.' } };
  if (!summary.to.length) return { status: 409, body: { error: 'Nobody to reply to on that email thread.' } };
  const messages = (thread.messages || []).sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
  const latest = messages[messages.length - 1];
  const raw = buildReplyMessage({
    to: summary.to, cc: summary.cc, subject: summary.subject,
    inReplyTo: header(latest, 'Message-ID'), references: header(latest, 'References'), text: body
  });
  const sent = await gmailJson(accessToken, `${GMAIL}/messages/send`, {
    method: 'POST', body: JSON.stringify({ raw: Buffer.from(raw, 'utf8').toString('base64url'), threadId: thread.id })
  });
  return { status: 200, body: { ok: true, id: sent.id, threadId: thread.id, to: summary.to, cc: summary.cc } };
}

// "Is this load still available?" to the AMERICO contact who sent the list (Teresa or Tego only).
export async function sendAmeriAvailability({ contact, subject, text }, { connectGmail = connect } = {}) {
  const person = AMERI_CONTACTS[ameriContactKey(contact)];
  const body = String(text || '').trim();
  if (!person) return { status: 400, body: { error: 'Pick Teresa or Tego for this AMERI list.' } };
  if (!body || body.length > 5000) return { status: 400, body: { error: 'The email text is empty or too long.' } };
  if (/\$\s*\d/.test(body)) return { status: 400, body: { error: 'AMERICO emails never include a rate. Take the $ amount out.' } };
  const { accessToken } = await connectGmail();
  const raw = buildSettlementMime({ to: person.email, subject: oneLine(subject) || 'Load availability', text: body });
  const sent = await gmailJson(accessToken, `${GMAIL}/messages/send`, {
    method: 'POST', body: JSON.stringify({ raw: Buffer.from(raw, 'utf8').toString('base64url') })
  });
  return { status: 200, body: { ok: true, id: sent.id, to: person.email } };
}

// ---------- Driver emails (BCO Load Detail threads) ----------
// Daniel dispatches drivers with "BCO Load Detail for load: - <freight bill>" from his
// @landstarmail.com address (to himself and the driver). Driver emails reply in that
// thread: To the driver, Cc his Landstar address.
export function parseBcoSubject(subject) {
  return String(subject || '').match(/BCO Load Detail for(?: load)?:?\s*-?\s*(\d{5,})/i)?.[1] || '';
}

const isLandstarAddress = address => /@landstarmail\.com$/i.test(emailOf(address));

export function buildDriverRecipients(message, myEmail) {
  const me = String(myEmail || '').toLowerCase();
  const all = [...splitAddresses(header(message, 'To')), ...splitAddresses(header(message, 'Cc'))];
  const seen = new Set([me]);
  const keep = address => {
    const email = emailOf(address);
    if (!email.includes('@') || seen.has(email)) return false;
    seen.add(email);
    return true;
  };
  const drivers = all.filter(address => !isLandstarAddress(address) && keep(address));
  const landstar = [header(message, 'From'), ...all].filter(address => isLandstarAddress(address) && keep(address));
  return { to: drivers, cc: landstar };
}

// Replies in a driver thread from anyone but Daniel (his Gmail or Landstar address).
export function findDriverReplies(messages, myEmail, sinceMs = 0) {
  return findNewReplies(messages, myEmail, sinceMs).filter(reply => !isLandstarAddress(reply.from))
    .map(reply => {
      const message = messages.find(item => item.id === reply.id);
      return { ...reply, status: findDriverStatus(getMessageText(withoutDriverQuotes(message.payload || {}))) };
    });
}

function withoutDriverQuotes(part) {
  const clean = { ...part, parts: (part.parts || []).map(withoutDriverQuotes) };
  if (part.mimeType === 'text/html' && part.body?.data) {
    const html = Buffer.from(part.body.data, 'base64url').toString('utf8')
      .split(/<blockquote\b|<div\b[^>]*\bclass=["'][^"']*\bgmail_quote\b/i)[0];
    clean.body = { ...part.body, data: Buffer.from(html).toString('base64url') };
  }
  return clean;
}

// Deliberately narrow: questions, future plans, negatives and quoted dispatch text
// must never become customer confirmations.
export function findDriverStatus(text) {
  const own = String(text || '').replace(/\r/g, '').replace(/[\u2018\u2019]/g, "'").split(
    /(?:\bOn\b[^\n]{0,200}\bwrote:|-{2,}\s*(?:Original|Forwarded) Message|(?:^|\n)\s*(?:From:|>|Sent from my|Get Outlook for))/i
  )[0].trim();
  const lines = own.split(/[\n.!]+/).map(line => line.trim().replace(/,?\s*(?:thanks|thank you|sir)$/i, '').trim());
  const patterns = [
    ['delivered', /^(?:delivered|(?:i|we)\s+(?:have\s+)?delivered(?:\s+(?:the\s+)?load)?|the receiver\s+(?:has\s+)?unloaded\s+(?:me|us))$/i],
    ['departed', /^(?:i|we)\s+(?:have\s+)?left\s+(?:the\s+)?shipper$/i],
    ['loaded', /^(?:loaded|(?:i(?:'m| am)|we(?:'re| are)|(?:the\s+)?truck is)\s+(?:now\s+)?(?:fully\s+)?loaded|(?:they(?:'ve| have)?|the shipper)\s+(?:have\s+)?loaded\s+(?:me|us))$/i],
    ['arrived', /^(?:(?:i(?:'m| am)|we(?:'re| are))\s+(?:now\s+)?at\s+(?:the\s+)?shipper|(?:i|we)\s+(?:have\s+)?arrived\s+at\s+(?:the\s+)?shipper|at\s+(?:the\s+)?shipper)$/i]
  ];
  for (const [status, pattern] of patterns) {
    if (lines.some(line => pattern.test(line))) return status;
  }
  return '';
}

export function buildDriverStatusEmail(order, status, at) {
  const descriptions = {
    arrived: 'The driver reports being at the shipper.',
    loaded: 'The driver reports that loading is complete. Departure has not been confirmed.',
    departed: 'The driver reports having left the shipper.',
    delivered: 'The driver reports that delivery is complete.'
  };
  if (!descriptions[status]) throw new Error('No confirmed driver status to send.');
  return `Hello team,\n\nUpdate on order ${order}: ${descriptions[status]}\n\nDriver report received: ${at}.\n\nThank you!`;
}

// Which BCO thread driver emails go to: the newest one that has a driver on it. A newer copy
// sent only to Daniel's own addresses (a re-send to himself) would otherwise leave nobody to email.
export function pickDriverThread(threads, myEmail) {
  const sorted = [...(threads || [])].sort((a, b) => Number(b.messages[0].internalDate) - Number(a.messages[0].internalDate));
  return sorted.find(thread => buildDriverRecipients(thread.messages[0], myEmail).to.length) || sorted[0] || null;
}

async function findBcoThread(accessToken, freightBill, myEmail = '') {
  const query = `subject:"BCO Load Detail for" "${freightBill}" newer_than:30d`;
  const list = await gmailJson(accessToken, `${GMAIL}/threads?q=${encodeURIComponent(query)}&maxResults=10`);
  const threads = [];
  for (const { id } of list.threads || []) {
    const thread = await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(id)}?format=full`);
    const messages = (thread.messages || []).sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
    if (messages.length && parseBcoSubject(header(messages[0], 'Subject')) === freightBill) threads.push({ id: thread.id, messages });
  }
  // A reassigned (or re-sent) load has several threads: emails go to the newest one with a
  // driver on it (see pickDriverThread), but drivers may answer on any of them, so all are returned too.
  const sorted = threads.sort((a, b) => Number(b.messages[0].internalDate) - Number(a.messages[0].internalDate));
  const chosen = pickDriverThread(sorted, myEmail);
  return chosen ? { ...chosen, all: sorted } : null;
}

async function handleDriverEmail({ action, freightBill, since, text, postingCode }) {
  const bill = String(freightBill || '').trim();
  if (!/^\d{5,}$/.test(bill)) return { status: 400, body: { error: 'A Landstar freight bill number is needed.' } };
  const { accessToken, myEmail } = await connect();
  const found = await findBcoThread(accessToken, bill, myEmail);
  if (!found) return { status: 404, body: { error: `No "BCO Load Detail" email for freight bill ${bill} found in Gmail.` } };
  const { id: threadId, messages } = found;
  const driverRecipients = buildDriverRecipients(messages[0], myEmail);
  const recipients = isSnb(postingCode) ? driverRecipients : withLoadIvanCopy(driverRecipients, postingCode);
  if (action === 'driverThread') {
    // Replies on every BCO email for this freight bill, each with the thread it is in. The first
    // email counts too when the driver wrote it (a driver forwarding the BCO email with the BOL);
    // Daniel's own dispatch emails are left out by findDriverReplies.
    const replies = found.all.flatMap(thread => findDriverReplies(thread.messages, myEmail, Date.parse(since) || 0)
      .map(reply => ({ ...reply, threadId: thread.id })));
    return { status: 200, body: { threadId, ...recipients, replies: replies.sort((a, b) => a.at.localeCompare(b.at)) } };
  }
  const body = String(text || '').trim();
  if (!body || body.length > 20000) return { status: 400, body: { error: 'The email text is empty or too long.' } };
  if (!recipients.to.length) return { status: 409, body: { error: 'No driver email address on that BCO Load Detail email.' } };
  const latest = messages[messages.length - 1];
  const raw = buildReplyMessage({
    to: recipients.to, cc: recipients.cc, subject: header(messages[0], 'Subject'),
    inReplyTo: header(latest, 'Message-ID'), references: header(latest, 'References'), text: body
  });
  const sent = await gmailJson(accessToken, `${GMAIL}/messages/send`, {
    method: 'POST', body: JSON.stringify({ raw: Buffer.from(raw, 'utf8').toString('base64url'), threadId })
  });
  return { status: 200, body: { ok: true, id: sent.id, threadId, ...recipients } };
}

// ---------- Paperwork (POD) from the driver -> the customer's tracking thread ----------
// Files a driver attaches when answering in the BCO thread: PDFs and photos/scans. Tiny
// images (email signature logos) are left out.
const PAPERWORK_FILE = /\.(pdf|jpe?g|png|heic|heif|tiff?|gif|webp)$/i;
export function findPaperworkParts(payload) {
  const parts = [];
  const walk = part => { if (part) { parts.push(part); (part.parts || []).forEach(walk); } };
  walk(payload);
  return parts.filter(part => PAPERWORK_FILE.test(part.filename || '') && part.body?.attachmentId
    && (/\.pdf$/i.test(part.filename) || Number(part.body.size || 0) >= 20000));
}

export function isStandalonePaperworkSubject(subject, freightBill) {
  const number = String(subject || '').match(/^(?:(?:re|fw|fwd):\s*)*load\s*(?:number|no\.?)?\s*[:#-]?\s*(\d{5,})\s*$/i)?.[1];
  return Boolean(number && number === String(freightBill));
}

// A driver saying the paperwork is already in (Daniel 2026-12-07: drivers were asked for
// paperwork again after sending it, often to Landstar's app instead of by email): "sent the POD",
// "BOL uploaded", "paperwork submitted". Questions and plans ("will send it tomorrow", "where do
// I send the paperwork?") do not count. Only stops the reminders; nothing is forwarded on it.
export function driverSaysPaperworkSent(text) {
  const own = String(text || '').replace(/\r/g, '').split(/(?:\bOn\b[^\n]{0,200}\bwrote:|-{2,}\s*(?:Original|Forwarded) Message|(?:^|\n)\s*(?:From:|>))/i)[0];
  const done = /\b(re-?sent|sent|re-?uploaded|uploaded|updated|submitted|turned\s+(?:it\s+|them\s+)?in|scanned(?:\s+in)?|emailed|faxed|dropped\s+off)\b/i;
  const papers = /\b(pod|pods|bol|bols|paper\s*work|papers|docs?|documents?|bills?\s+of\s+lading|receipts?)\b/i;
  // Where drivers turn paperwork in besides email (2026-12-10: "it was updated to Lanstar the same time it
  // was delivered", "turned it in on the app" got three more reminders): Landstar's app, Transflo, TripPak.
  const landstar = /\b(land?star|the\s+app|portal|maximizer|transflo|trip\s*pak|imaging)\b/i;
  // "The paperwork is in the portal", "it is in Landstar already" (not "tracking is on in the app").
  const papersAreIn = /\b(?:pod|pods|bol|bols|paper\s*work|papers|docs?|documents?)\b[^.!?\n]{0,40}\b(?:is|are|was|were)\s+(?:already\s+)?(?:in|on)\b/i;
  const itIsIn = /\b(?:it|they)(?:'?s|'?re)?\s+(?:(?:is|are|was|were)\s+)?(?:already\s+)?in\b/i;
  return own.split(/(?<=[.!?\n])/).some(sentence => (done.test(sentence)
    ? (papers.test(sentence) || landstar.test(sentence))
    : ((papersAreIn.test(sentence) || itIsIn.test(sentence)) && landstar.test(sentence)))
    && !/\?|\b(will|gonna|going\s+to|tomorrow|later|tonight|soon|asap|when\s+i|where|how|can\s+(?:you|i)|could|should|need\s+to|have\s+to|not\s+yet|haven'?t|didn'?t|don'?t|can'?t|cannot|won'?t)\b/i.test(sentence));
}

// Separate "Load# ..." messages must come from the driver on the selected BCO dispatch.
// -> files (forwarded to the customer: exact matches only) and saidSent (stops the reminders):
// the driver wrote that it is sent, or mailed files under another subject that names the load.
async function findDriverPaperwork(accessToken, myEmail, freightBill, since) {
  const found = await findBcoThread(accessToken, freightBill, myEmail);
  if (!found) return { files: [], saidSent: false };
  const messages = new Map();
  const sinceMs = Date.parse(since) || 0;
  let saidSent = false;
  for (const thread of found.all) {
    for (const reply of findDriverReplies(thread.messages, myEmail, sinceMs)) {
      const full = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(reply.id)}?format=full`);
      messages.set(full.id, full);
      if (driverSaysPaperworkSent(getMessageText(withoutDriverQuotes(full.payload || {})))) saidSent = true;
    }
  }
  const drivers = new Set(buildDriverRecipients(found.messages[0], myEmail).to.map(emailOf));
  if (drivers.size) {
    const query = `subject:"${freightBill}" -subject:"BCO Load Detail" newer_than:30d`;
    let pageToken = '';
    do {
      const list = await gmailJson(accessToken, `${GMAIL}/messages?q=${encodeURIComponent(query)}&maxResults=50`
        + (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''));
      for (const { id } of list.messages || []) {
        const full = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(id)}?format=full`);
        const fromDriver = drivers.has(emailOf(header(full, 'From'))) && Number(full.internalDate) > sinceMs;
        if (fromDriver && isStandalonePaperworkSubject(header(full, 'Subject'), freightBill)) messages.set(id, full);
        // Files from the driver under another subject that names this load ("POD 4253383 Akron"):
        // not forwarded (it must be exact), but the paperwork is in, so no more reminders.
        else if (fromDriver && findPaperworkParts(full.payload).length) saidSent = true;
      }
      pageToken = list.nextPageToken || '';
    } while (pageToken);
  }
  const files = [];
  for (const full of messages.values()) {
    findPaperworkParts(full.payload).forEach(part => files.push({
      messageId: full.id, attachmentId: part.body.attachmentId, filename: part.filename,
      mimeType: part.mimeType || 'application/octet-stream', size: Number(part.body.size || 0),
      at: new Date(Number(full.internalDate)).toISOString(), from: header(full, 'From')
    }));
  }
  return { files: files.sort((a, b) => a.at.localeCompare(b.at)), saidSent };
}

// A reply-all with files attached (multipart/mixed); files: [{ filename, mimeType, data (base64) }].
export function buildReplyWithAttachments(message) {
  const { to, cc, subject, inReplyTo, references, text, files = [] } = withRxoTrackingCopy(message);
  const boundary = `pod_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
  const replySubject = /^re:/i.test(subject) ? subject : `RE: ${subject}`;
  const encodeName = name => `=?UTF-8?B?${Buffer.from(oneLine(name), 'utf8').toString('base64')}?=`;
  const wrap = value => String(value).replace(/.{1,76}/g, '$&\r\n').trimEnd();
  const headers = [
    `To: ${to.map(oneLine).join(', ')}`,
    cc.length ? `Cc: ${cc.map(oneLine).join(', ')}` : null,
    `Subject: =?UTF-8?B?${Buffer.from(oneLine(replySubject), 'utf8').toString('base64')}?=`,
    inReplyTo ? `In-Reply-To: ${oneLine(inReplyTo)}` : null,
    inReplyTo || references ? `References: ${oneLine([references, inReplyTo].filter(Boolean).join(' '))}` : null,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`
  ].filter(Boolean);
  const parts = [
    [`--${boundary}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
      wrap(Buffer.from(String(text || ''), 'utf8').toString('base64'))].join('\r\n'),
    ...files.map(file => [`--${boundary}`,
      `Content-Type: ${oneLine(file.mimeType || 'application/octet-stream')}; name="${encodeName(file.filename)}"`,
      `Content-Disposition: attachment; filename="${encodeName(file.filename)}"`,
      'Content-Transfer-Encoding: base64', '', wrap(file.data)].join('\r\n'))
  ];
  return `${headers.join('\r\n')}\r\n\r\n${parts.join('\r\n')}\r\n--${boundary}--`;
}

const RXO_FALLBACK_EMAIL = 'Dashawn.Cook@rxo.com';
const rxoFallbackSubject = order => `RXO - Order #${order} - Paperwork and Updates`;

function isRxoFallbackMessage(message, order, myEmail) {
  return header(message, 'Subject').replace(/^re:\s*/i, '').trim() === rxoFallbackSubject(order)
    && emailOf(header(message, 'From')) === myEmail.toLowerCase()
    && splitAddresses(header(message, 'To')).some(address => emailOf(address) === RXO_FALLBACK_EMAIL.toLowerCase());
}

function newRxoFallbackThread(order, myEmail) {
  return { messages: [{ payload: { headers: [
    { name: 'From', value: myEmail }, { name: 'To', value: RXO_FALLBACK_EMAIL },
    { name: 'Subject', value: rxoFallbackSubject(order) }
  ] } }] };
}

export function pickRxoPaperworkThread(threads, orderNumber, myEmail) {
  const order = String(orderNumber || '').trim();
  if (!/^\d{4,}$/.test(order)) return null;
  const candidates = (threads || []).map(thread => ({
    id: thread.id,
    messages: (thread.messages || []).filter(message => {
      const from = emailOf(header(message, 'From'));
      return !/^(?:do[._-]?not[._-]?reply|no[._-]?reply)@/i.test(from);
    }).sort((a, b) => Number(a.internalDate) - Number(b.internalDate))
  })).filter(thread => thread.messages.some(message => {
    if (isRxoFallbackMessage(message, order, myEmail)) return true;
    const subject = header(message, 'Subject');
    const number = subject.match(/\b(?:order|load)\s*(?:number|no\.?)?\s*[:#-]?\s*(\d+)/i)?.[1];
    return number === order && isRxoAddress(header(message, 'From'))
      && (isRxoUpdateRequest(message) || /rate\s*confirmation/i.test(subject));
  }) && buildReplyAll(thread.messages, myEmail).to.length);
  candidates.sort((a, b) => {
    const fallback = thread => thread.messages.some(message => isRxoFallbackMessage(message, order, myEmail));
    if (fallback(a) !== fallback(b)) return Number(fallback(a)) - Number(fallback(b));
    const priority = thread => Number(thread.messages.some(message => isRxoUpdateRequest(message)));
    return priority(b) - priority(a)
      || Number(b.messages[b.messages.length - 1].internalDate) - Number(a.messages[a.messages.length - 1].internalDate);
  });
  return candidates[0] || null;
}

// Prefer existing exact-order conversations; RXO alone has an authorized fallback.
async function findTrackingThread(accessToken, target, orderNumber, myEmail) {
  if (target === 'paramount') {
    const found = await findThread(accessToken, orderNumber) || await findParamountThreadByOrder(accessToken, orderNumber);
    return found ? { id: found.threadId, messages: found.messages } : null;
  }
  const query = `{from:rxo.com to:${RXO_FALLBACK_EMAIL}} "${orderNumber}"`;
  const list = await gmailJson(accessToken, `${GMAIL}/threads?q=${encodeURIComponent(query)}&maxResults=20`);
  const threads = [];
  for (const { id } of list.threads || []) {
    const thread = await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(id)}?format=full`);
    threads.push(thread);
  }
  return pickRxoPaperworkThread(threads, orderNumber, myEmail) || newRxoFallbackThread(orderNumber, myEmail);
}

// RXO's booking email: "RXO - Rate Confirmation - Load 24780780 - Linden, NJ ... - Tracking Required".
export function isRxoRateConSubject(subject, orderNumber) {
  const order = String(orderNumber || '').trim();
  if (!/^\d{4,}$/.test(order)) return false;
  const text = String(subject || '');
  return /\bRXO\b/i.test(text) && new RegExp(`Rate\\s*Confirmation\\s*-\\s*Load\\s*#?\\s*${order}(?!\\d)`, 'i').test(text);
}

// The RXO rate-confirmation thread for this load (newest first), where its tracking emails go.
async function findRxoRateConThread(accessToken, orderNumber) {
  const query = `from:rxo.com subject:"Rate Confirmation" "${orderNumber}" newer_than:45d`;
  const list = await gmailJson(accessToken, `${GMAIL}/threads?q=${encodeURIComponent(query)}&maxResults=10`);
  for (const { id } of list.threads || []) {
    const thread = await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(id)}?format=metadata${THREAD_HEADERS}`);
    const messages = (thread.messages || []).sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
    if (messages.length && isRxoRateConSubject(header(messages[0], 'Subject'), orderNumber)
      && isRxoAddress(header(messages[0], 'From'))) {
      return { threadId: thread.id, messages };
    }
  }
  return null;
}

// 🧾 RXO's page with the load's full rate confirmation (Daniel 2026-12-15: the delivery stop in MercuryGate).
// RXO's first email ("... - Tracking Required for Full Load Details") links to a PDF without street
// addresses; once tracking is accepted a second email comes, the same subject without those words, and
// its PDF has them. The page address is written out in the email ("https://carrier.rxoconnect.rxo.com/
// rate-confirmation?id=..."), so no tracking link is clicked.
// emails: [{ subject, from, internalDate, html }] -> { link } | { waiting, message } | null (no email).
const RXO_RATECON_LINK = /https:\/\/carrier\.rxoconnect\.rxo\.com\/rate-confirmation\?id=[\w-]+/;
export function pickRxoRateConLink(emails, orderNumber) {
  const own = (emails || [])
    .filter(email => isRxoRateConSubject(email.subject, orderNumber) && isRxoAddress(email.from) && RXO_RATECON_LINK.test(String(email.html || '')))
    .sort((a, b) => Number(b.internalDate) - Number(a.internalDate));
  if (!own.length) return null;
  const full = own.find(email => !/Tracking Required/i.test(email.subject));
  if (!full) return { waiting: true, message: `RXO has only sent the "Tracking Required for Full Load Details" rate confirmation for load ${orderNumber} so far.` };
  return { link: String(full.html).match(RXO_RATECON_LINK)[0] };
}

async function handleRxoRateConLink(request = {}, { connectGmail = connect } = {}) {
  const order = String(request.orderNumber || '').trim();
  if (!/^\d{5,}$/.test(order)) return { status: 400, body: { error: 'An RXO load number is needed.' } };
  const { accessToken } = await connectGmail();
  const query = `from:rxo.com subject:"Rate Confirmation" "${order}" newer_than:45d`;
  const list = await gmailJson(accessToken, `${GMAIL}/threads?q=${encodeURIComponent(query)}&maxResults=10`);
  const emails = [];
  for (const { id } of list.threads || []) {
    const thread = await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(id)}?format=full`);
    for (const message of thread.messages || []) {
      const texts = [];
      const walk = part => {
        if (!part) return;
        if (/^text\//i.test(part.mimeType || '') && part.body?.data) texts.push(Buffer.from(part.body.data, 'base64url').toString('utf8'));
        (part.parts || []).forEach(walk);
      };
      walk(message.payload);
      emails.push({ subject: header(message, 'Subject'), from: header(message, 'From'), internalDate: message.internalDate, html: texts.join('\n') });
    }
  }
  const found = pickRxoRateConLink(emails, order);
  if (!found) return { status: 404, body: { error: `No "RXO - Rate Confirmation - Load ${order}" email found in Gmail.` } };
  return { status: 200, body: found };
}

// 💬 A driver offer by email (Daniel 2026-12-15: Coolmore's Kevin gets offers by email, not chat;
// src/lib/offers.js buildOfferEmail). Only to the addresses in OFFER_EMAIL_ALLOWED. When Daniel already
// emailed that person about this lane and day (same subject), it goes as a reply there; otherwise a new
// email, like the ones he writes by hand.
const OFFER_EMAIL_ALLOWED = new Set(['kevin@coolmorelogistics.com']);
export function pickOfferThread(threads, subject, to, myEmail) {
  const want = oneLine(subject).toLowerCase();
  const me = String(myEmail || '').toLowerCase();
  return (threads || []).find(thread => {
    const messages = thread.messages || [];
    const first = messages[0];
    const same = oneLine(header(first, 'Subject')).replace(/^\s*(?:(?:re|fw|fwd)\s*:\s*)+/i, '').toLowerCase() === want;
    const people = messages.flatMap(message => [header(message, 'From'), header(message, 'To'), header(message, 'Cc')].flatMap(splitAddresses)).map(emailOf);
    return same && people.includes(to) && people.includes(me);
  }) || null;
}
async function sendOfferEmail({ to, subject, text } = {}, { connectGmail = connect } = {}) {
  const address = String(to || '').trim().toLowerCase();
  if (!OFFER_EMAIL_ALLOWED.has(address)) return { status: 400, body: { error: 'Offer emails go only to the customer contacts set in the TMS.' } };
  const body = String(text || '').trim();
  const title = oneLine(subject).slice(0, 250);
  if (!title || !body || body.length > 5000) return { status: 400, body: { error: 'The offer email is empty or too long.' } };
  const { accessToken, myEmail } = await connectGmail();
  const query = `to:${address} subject:"${title.replace(/"/g, '')}" newer_than:14d`;
  const list = await gmailJson(accessToken, `${GMAIL}/threads?q=${encodeURIComponent(query)}&maxResults=5`);
  const threads = [];
  for (const { id } of list.threads || []) {
    const thread = await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(id)}?format=metadata${THREAD_HEADERS}`);
    threads.push({ ...thread, messages: (thread.messages || []).sort((a, b) => Number(a.internalDate) - Number(b.internalDate)) });
  }
  const thread = pickOfferThread(threads, title, address, myEmail);
  let raw;
  if (thread) {
    const latest = thread.messages[thread.messages.length - 1];
    raw = buildReplyMessage({ to: [address], cc: [], subject: header(thread.messages[0], 'Subject'), inReplyTo: header(latest, 'Message-ID'), references: header(latest, 'References'), text: body });
  } else {
    raw = buildSettlementMime({ to: address, subject: title, text: body });
  }
  const sent = await gmailJson(accessToken, `${GMAIL}/messages/send`, {
    method: 'POST', body: JSON.stringify({ raw: Buffer.from(raw, 'utf8').toString('base64url'), ...(thread ? { threadId: thread.id } : {}) })
  });
  return { status: 200, body: { ok: true, id: sent.id, threadId: sent.threadId || thread?.id || '', to: address, reply: Boolean(thread) } };
}

// ---------- Customers tracked on the load's own email conversation (Coolmore) ----------
// Daniel 2026-12-10: "COOLM tracked just like Paramount and RXO". Coolmore (coolmorelogistics.com)
// sends no rate confirmation with a load number, and its loads have short numbers ("45") or DAT
// ones, so its tracking emails go on the email conversation about the load: the newest thread with
// a Coolmore address whose subject names the load's two cities, e.g.
// "45 BLYTHEVILLE, AR → GRAPELAND, TX | PU: 12/11/2026 0800 - 1600 | DEL: 12/14/2026 0800 - 1600".
export const LANE_THREAD_DOMAINS = { coolm: 'coolmorelogistics.com', ntg: 'ntgfreight.com' };
const LANE_THREAD_NAMES = { coolm: 'Coolmore', ntg: 'Nolan' };
const laneWords = text => ` ${String(text || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim()} `;
const monthDay = (month, day) => `${Number(month)}/${Number(day)}`;

// How surely a thread subject names this load; 0 = not this load. Both cities must be in it. Dates
// in it ("PU: 12/11/2026", or any dates) must include the load's pickup day, and a load number at
// its start must be the load's. A matching number or date makes it surer.
export function laneThreadScore(subject, { order = '', origCity = '', destCity = '', pickupDay = '' } = {}) {
  const raw = String(subject || '').replace(/^(?:\s*(?:re|fw|fwd)\s*:\s*|\s*\[external\]\s*)+/i, '').trim();
  const words = laneWords(raw);
  const from = laneWords(origCity);
  const to = laneWords(destCity);
  if (from.trim().length < 3 || to.trim().length < 3 || !words.includes(from) || !words.includes(to)) return 0;
  let score = 1;
  const wanted = String(pickupDay || '').match(/^(\d{1,2})\/(\d{1,2})/);
  const pickupInSubject = raw.match(/\bPU\b\s*:?\s*(\d{1,2})\/(\d{1,2})/i);
  const dates = [...raw.matchAll(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?(?![\d/])/g)].map(match => monthDay(match[1], match[2]));
  if (pickupInSubject || dates.length) {
    if (!wanted) return 0;
    const day = monthDay(wanted[1], wanted[2]);
    if (pickupInSubject ? monthDay(pickupInSubject[1], pickupInSubject[2]) !== day : !dates.includes(day)) return 0;
    score += 2;
  }
  const id = String(order || '').trim().toUpperCase();
  const lead = raw.match(/^#?\s*((?:[A-Za-z]{1,5}-)?\d[\w-]*)(?![\w/-])/);
  if (lead) {
    const number = lead[1].toUpperCase();
    if (number === id) score += 4;
    else if (id && number === id.replace(/-ALT[A-Z]+$/, '')) score += 1;
    else return 0;
  } else if (/^\d{4,}$/.test(id) && words.includes(` ${id} `)) {
    score += 4;
  }
  return score;
}

const isNoReply = address => /^(?:do[._-]?not[._-]?reply|no[._-]?reply)@/i.test(emailOf(address));

// Reply-all on a lane thread: only when the customer is on it and nobody is a no-reply address.
// dropNoReply (Nolan, 12/11): NTG's rate confirmation comes from no-reply@ntgfreight.com with their
// rep and tracking desks on it; the no-reply address is left out and everyone else gets the email.
export function laneRecipients(messages, myEmail, domain, { dropNoReply = false } = {}) {
  const replyAll = buildReplyAll(messages, myEmail);
  const keep = dropNoReply ? { to: replyAll.to.filter(address => !isNoReply(address)), cc: replyAll.cc.filter(address => !isNoReply(address)) } : replyAll;
  if (dropNoReply && !keep.to.length && keep.cc.length) { keep.to = [keep.cc[0]]; keep.cc = keep.cc.slice(1); }
  const all = [...keep.to, ...keep.cc];
  if (!all.some(address => emailOf(address).endsWith(`@${domain}`)) || all.some(isNoReply)) return { to: [], cc: [] };
  return keep;
}

// The newest email conversation with the customer (broker 'coolm') that names this load.
// lane: { origCity, destCity, pickupDay 'MM/DD/YYYY' } (src/lib/trackingEmails.js trackingLane).
async function findLaneThread(accessToken, broker, orderNumber, lane = {}) {
  const domain = LANE_THREAD_DOMAINS[broker];
  const wanted = {
    order: String(orderNumber || '').trim(), origCity: String(lane?.origCity || '').trim(),
    destCity: String(lane?.destCity || '').trim(), pickupDay: String(lane?.pickupDay || '').trim(),
    reference: String(lane?.reference || '').trim()
  };
  if (!domain || !wanted.origCity || !wanted.destCity) return null;
  const quote = text => `"${text.replace(/"/g, '')}"`;
  const query = `{from:${domain} to:${domain} cc:${domain}} subject:(${quote(wanted.origCity)} ${quote(wanted.destCity)}) newer_than:21d`;
  const list = await gmailJson(accessToken, `${GMAIL}/threads?q=${encodeURIComponent(query)}&maxResults=15`);
  const found = [];
  for (const { id } of list.threads || []) {
    const thread = await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(id)}?format=metadata${THREAD_HEADERS}`);
    const messages = (thread.messages || []).sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
    if (!messages.length) continue;
    const withCustomer = messages.some(message => [header(message, 'From'), header(message, 'To'), header(message, 'Cc')]
      .flatMap(splitAddresses).some(address => emailOf(address).endsWith(`@${domain}`)));
    const score = withCustomer ? laneThreadScore(header(messages[0], 'Subject'), wanted) : 0;
    if (score) found.push({ threadId: thread.id, messages, score, at: Number(messages[messages.length - 1].internalDate) || 0 });
  }
  // Nolan: NTG's rate confirmation names the load # ("NTG Rate confirmation: Load # 9901774 ..."), the
  // load's DAT reference or its own number. Its cities can be spelled differently (RANCHO DOMINGZ).
  if (broker === 'ntg') {
    const numbers = [...new Set([wanted.reference, wanted.order].map(value => String(value || '').replace(/\D/g, '')).filter(value => value.length >= 6))];
    for (const number of numbers) {
      const list = await gmailJson(accessToken, `${GMAIL}/threads?q=${encodeURIComponent(`from:${domain} subject:("Load # ${number}") newer_than:30d`)}&maxResults=5`);
      for (const { id } of list.threads || []) {
        const thread = await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(id)}?format=metadata${THREAD_HEADERS}`);
        const messages = (thread.messages || []).sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
        if (messages.length && new RegExp(`Load\\s*#\\s*${number}\\b`, 'i').test(header(messages[0], 'Subject'))) {
          found.push({ threadId: id, messages, score: 12, at: Number(messages[messages.length - 1].internalDate) || 0 });
        }
      }
    }
  }
  // Coolmore's own rate confirmation for this lane and pickup day comes first (score 10).
  if (broker === 'coolm' && wanted.pickupDay) {
    const rateCons = await gmailJson(accessToken, `${GMAIL}/threads?q=${encodeURIComponent(`from:${domain} subject:"Rate confirmation" newer_than:21d`)}&maxResults=15`);
    for (const { id } of rateCons.threads || []) {
      const read = await readRateConThread(accessToken, id);
      if (!read || !rateConMatches(read.info, wanted)) continue;
      const thread = await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(id)}?format=metadata${THREAD_HEADERS}`);
      const messages = (thread.messages || []).sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
      if (messages.length) found.push({ threadId: id, messages, score: 10, at: Number(messages[messages.length - 1].internalDate) || 0 });
    }
  }
  found.sort((a, b) => b.score - a.score || b.at - a.at);
  return found[0] ? { threadId: found[0].threadId, messages: found[0].messages } : null;
}

// Coolmore's rate confirmations (Daniel 2026-12-11: "Why wasn't there an email reply back with the
// driver's information and the tracking link"): the subject is "Rate confirmation for Reference # :
// 66077106" and the lane is only in the attached PDF. The PDF is read once per email (cached) and
// the thread counts when its pickup city, delivery city and pickup day are the load's.
const rateConCache = new Map();
export function rateConMatches(info, { origCity = '', destCity = '', pickupDay = '' } = {}) {
  if (!info?.text) return false;
  const words = laneWords(info.text);
  const from = laneWords(origCity);
  const to = laneWords(destCity);
  if (from.trim().length < 3 || to.trim().length < 3 || !words.includes(from) || !words.includes(to)) return false;
  const wanted = String(pickupDay || '').match(/^(\d{1,2})\/(\d{1,2})/);
  return Boolean(wanted && info.pickupDay && monthDay(wanted[1], wanted[2]) === info.pickupDay);
}
async function readRateConThread(accessToken, id) {
  if (rateConCache.has(id)) return rateConCache.get(id);
  let result = null;
  try {
    const thread = await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(id)}?format=full`);
    const messages = (thread.messages || []).sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
    const first = messages[0];
    const parts = [];
    const walk = part => { if (!part) return; parts.push(part); (part.parts || []).forEach(walk); };
    walk(first?.payload);
    const pdf = parts.find(part => /\.pdf$/i.test(part.filename || '') && part.body?.attachmentId);
    if (pdf) {
      const attachment = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(first.id)}/attachments/${encodeURIComponent(pdf.body.attachmentId)}`);
      const data = Buffer.from(String(attachment.data || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64');
      const info = readTurvoRateCon(pdfText(data));
      if (info) result = { info, messages };
    }
  } catch { result = null; }
  if (rateConCache.size > 200) rateConCache.clear();
  rateConCache.set(id, result);
  return result;
}

const laneThreadMissing = (broker, lane = {}) => `No email conversation with ${LANE_THREAD_NAMES[broker]} about `
  + `${String(lane?.origCity || '?').trim()} → ${String(lane?.destCity || '?').trim()} found in Gmail `
  + '(an email to or from them whose subject names both cities).';

// ---------- Any customer asking for an update on a booked load ----------
// Daniel's rule (2026-11-20): when a customer emails about a load number asking for an update,
// the TMS answers on that thread with the Clarity update. RXO "Update Request" emails keep their
// own flow (rxoRequests); drivers' BCO threads, Landstar addresses, no-reply senders and the
// carrier's first rate-confirmation / tender email are not requests.
const UPDATE_ASK = /\b(?:updates?|status|e\.?t\.?a\.?|where(?:'s|\s+is|\s+are)\s+(?:the\s+|your\s+)?(?:truck|driver|load|shipment|freight|it|we)|current\s+location|location\s+of|check\s*-?\s*calls?|any\s+news|tracking\s+(?:link|update|info))\b/i;

const authoredText = message => getMessageText(message.payload || {})
  .split(/(?:^|\n)\s*(?:On .+wrote:|From:|-{2,}\s*Original Message|_{5,}|>{1,})/i)[0];

const mentionsOrder = (text, order) => new RegExp(`(?:^|\\D)${order}(?!\\d)`).test(String(text || ''));

export function findCustomerUpdateRequests(threads, myEmail, postingCodes = {}) {
  const me = String(myEmail || '').toLowerCase();
  const orders = Object.keys(postingCodes).filter(order => /^\d{4,}$/.test(order));
  return (threads || []).flatMap(({ id, messages }) => {
    const list = [...(messages || [])].sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
    if (!list.length) return [];
    const latest = list[list.length - 1];
    const from = header(latest, 'From');
    const firstSubject = header(list[0], 'Subject');
    const latestSubject = header(latest, 'Subject') || firstSubject;
    if (emailOf(from) === me || isLandstarAddress(from) || /^(?:do[._-]?not[._-]?reply|no[._-]?reply)@/i.test(emailOf(from))) return [];
    if (/BCO Load Detail/i.test(firstSubject) || isRxoUpdateRequest(latest, firstSubject)) return [];
    // A carrier's own first booking / tender email is not someone asking for an update.
    if (list.length === 1 && /rate\s*con|tender|load\s*(?:offer|confirmation)|tracking\s+required/i.test(firstSubject)) return [];
    const authored = authoredText(latest);
    const order = orders.find(item => mentionsOrder(`${latestSubject} ${firstSubject} ${authored}`, item));
    if (!order) return [];
    const freshSubject = list.length === 1 ? latestSubject : '';
    if (!UPDATE_ASK.test(authored) && !UPDATE_ASK.test(freshSubject)) return [];
    const replyAll = withLoadIvanCopy(buildReplyAll(list, me), postingCodes[order]);
    return [{
      threadId: id, messageId: latest.id, orderNumber: order, subject: firstSubject, from,
      at: new Date(Number(latest.internalDate)).toISOString(),
      snippet: String(latest.snippet || '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').slice(0, 300),
      ...(/@rlglobal\.com$/i.test(emailOf(from)) ? withParamountCopies(replyAll) : replyAll)
    }];
  });
}

async function handleCustomerRequests({ action, threadId, messageId, orderNumber, text, postingCode, postingCodes = {} }) {
  const { accessToken, myEmail } = await connect();
  if (action === 'customerRequests') {
    const orders = Object.keys(postingCodes).filter(order => /^\d{4,}$/.test(order)).slice(0, 120);
    const found = [];
    for (let start = 0; start < orders.length; start += 20) {
      const numbers = orders.slice(start, start + 20).map(order => `"${order}"`).join(' ');
      const query = `newer_than:2d -from:me {${numbers}}`;
      const list = await gmailJson(accessToken, `${GMAIL}/threads?q=${encodeURIComponent(query)}&maxResults=25`);
      for (const { id } of list.threads || []) {
        // Cheap look first: only threads whose newest message is someone else's are read in full.
        const meta = await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From`);
        const newest = [...(meta.messages || [])].sort((a, b) => Number(a.internalDate) - Number(b.internalDate)).pop();
        if (!newest || emailOf(header(newest, 'From')) === myEmail) continue;
        found.push(await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(id)}?format=full`));
      }
    }
    return { status: 200, body: { requests: findCustomerUpdateRequests(found, myEmail, postingCodes) } };
  }
  // customerSend: reply-all on that thread, only while the request is still its newest message.
  const body = String(text || '').trim();
  if (!/^[0-9a-f]{8,}$/i.test(String(threadId || ''))) return { status: 400, body: { error: 'Missing email thread.' } };
  if (!body || body.length > 20000) return { status: 400, body: { error: 'The email text is empty or too long.' } };
  if (!/^\d{4,}$/.test(String(orderNumber || ''))) return { status: 400, body: { error: 'The load number is missing.' } };
  const thread = await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(threadId)}?format=full`);
  const [request] = findCustomerUpdateRequests([thread], myEmail, { [String(orderNumber)]: postingCode });
  if (!request || request.messageId !== messageId) {
    return { status: 409, body: { error: 'That update request was already answered (or is no longer the newest email). Not sent.' } };
  }
  const messages = (thread.messages || []).sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
  if (!request.to.length) return { status: 409, body: { error: 'Nobody to reply to on that email thread.' } };
  const latest = messages[messages.length - 1];
  const raw = buildReplyMessage({
    to: request.to, cc: request.cc, subject: header(messages[0], 'Subject'),
    inReplyTo: header(latest, 'Message-ID'), references: header(latest, 'References'), text: body
  });
  const sent = await gmailJson(accessToken, `${GMAIL}/messages/send`, {
    method: 'POST', body: JSON.stringify({ raw: Buffer.from(raw, 'utf8').toString('base64url'), threadId: thread.id })
  });
  return { status: 200, body: { ok: true, id: sent.id, threadId: thread.id, to: request.to, cc: request.cc } };
}

const MAX_PAPERWORK_BYTES = 20 * 1024 * 1024; // Gmail's limit is 25 MB per email

export function matchesDailyCustomerThread(thread, order, customer) {
  const words = String(customer || '').toLowerCase().match(/[a-z]+/g) || [];
  const names = words.filter(word => word.length >= 4 && !['capacity', 'solutions', 'logistics', 'transportation', 'customer'].includes(word));
  return (thread.messages || []).some(message => {
    const subject = header(message, 'Subject');
    const number = subject.match(/\b(?:order|load|reference|ref)\s*(?:number|no\.?)?\s*[:#-]?\s*(\d+)/i)?.[1];
    const from = emailOf(header(message, 'From'));
    return number === order && !/^(?:do[._-]?not[._-]?reply|no[._-]?reply)@/i.test(from)
      && !isLandstarAddress(from) && !/BCO Load Detail/i.test(subject)
      && names.some(name => `${subject} ${from}`.toLowerCase().includes(name));
  });
}

const dailySends = new Set();
async function handleDailyCustomerUpdate({ orderNumber, customer, day, text, postingCode, checkCallAt, broker, lane }, driverUpdate = null) {
  const order = String(orderNumber || '').trim();
  const checkCall = checkCallAt !== undefined;
  const laneBroker = LANE_THREAD_DOMAINS[broker] ? broker : '';
  if ((laneBroker ? !order || order.length > 60 : !/^\d{4,}$/.test(order)) || (checkCall ? !Number.isFinite(Date.parse(checkCallAt))
    : !driverUpdate && !/^\d{4}-\d{2}-\d{2}$/.test(day || '')) || !String(customer || '').trim()
    || !String(text || '').trim() || String(text).length > 20000) {
    return { status: 400, body: { error: 'Daily update requires an order, customer, date and message.' } };
  }
  const key = `${customer}|${order}|${checkCall ? checkCallAt : driverUpdate ? driverUpdate.messageId : day}`;
  const marker = checkCall ? 'X-TMS-Check-Call' : driverUpdate ? 'X-TMS-Driver-Update' : 'X-TMS-Daily-Update';
  const updateName = checkCall ? 'Check call update' : driverUpdate ? 'Driver status update' : 'Daily update';
  if (dailySends.has(key)) return { status: 409, body: { error: 'This daily customer update is already being processed.' } };
  dailySends.add(key);
  try {
    const { accessToken, myEmail } = driverUpdate?.connection || await connect();
    const threads = [];
    if (laneBroker) {
      const found = await findLaneThread(accessToken, laneBroker, order, lane);
      if (found) {
        // Read in full: the "already sent" marks below are in the messages' headers.
        const full = await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(found.threadId)}?format=full`);
        full.messages = (full.messages || []).sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
        threads.push(full);
      }
    } else if (driverUpdate && /^(para|paramount)\b/i.test(customer)) {
      const found = await findThread(accessToken, order);
      if (found) threads.push({ id: found.threadId, messages: found.messages });
    } else {
      const query = /\br\s*x\s*o\b/i.test(customer) ? `"${order}"` : `"${order}" newer_than:30d`;
      const list = await gmailJson(accessToken, `${GMAIL}/threads?q=${encodeURIComponent(query)}&maxResults=50`);
      for (const { id } of list.threads || []) {
        const thread = await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(id)}?format=full`);
        thread.messages = (thread.messages || []).sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
        threads.push(thread);
      }
    }
    if (!checkCall && threads.some(thread => thread.messages.some(message => header(message, marker) === key
      && emailOf(header(message, 'From')) === myEmail.toLowerCase()))) {
      return { status: 200, body: { ok: true, alreadySent: true } };
    }
    let thread;
    if (laneBroker) {
      thread = threads[0];
    } else if (/^(para|paramount)\b/i.test(customer)) {
      thread = threads.find(item => isRateConfirmationSubject(header(item.messages[0], 'Subject'), order));
    } else if (/\br\s*x\s*o\b/i.test(customer)) {
      thread = pickRxoPaperworkThread(threads, order, myEmail) || newRxoFallbackThread(order, myEmail);
    } else {
      const matches = threads.filter(item => matchesDailyCustomerThread(item, order, customer));
      if (matches.length === 1) thread = matches[0];
    }
    if (!thread) return { status: 404, body: { error: `No unambiguous customer email chain for ${customer}, order ${order}. ${updateName} not sent.` } };
    const targets = checkCall && /\br\s*x\s*o\b/i.test(customer) && thread.id
      ? threads.map(item => pickRxoPaperworkThread([item], order, myEmail)).filter(Boolean)
        .sort((a, b) => Number(/rate\s*confirmation/i.test(header(b.messages[0], 'Subject')))
          - Number(/rate\s*confirmation/i.test(header(a.messages[0], 'Subject'))))
      : [thread];
    let sentResult = { ok: true, alreadySent: true };
    for (const thread of targets) {
    if (checkCall && thread.messages.some(message => header(message, marker) === key
      && emailOf(header(message, 'From')) === myEmail)) continue;
    const replyAll = buildReplyAll(thread.messages, myEmail);
    const baseRecipients = withLoadIvanCopy(replyAll, postingCode);
    const recipients = laneBroker
      ? laneRecipients(thread.messages, myEmail, LANE_THREAD_DOMAINS[laneBroker], { dropNoReply: laneBroker === 'ntg' })
      : /^(para|paramount)\b/i.test(customer) ? withParamountCopies(baseRecipients) : baseRecipients;
    if (!recipients.to.length || [...recipients.to, ...recipients.cc].some(address =>
      /^(?:do[._-]?not[._-]?reply|no[._-]?reply)@/i.test(emailOf(address)))) {
      return { status: 409, body: { error: `Customer chain has no safe reply-all recipients. ${updateName} not sent.` } };
    }
    const latest = thread.messages[thread.messages.length - 1];
    const raw = `${marker}: ${oneLine(key)}\r\n` + buildReplyMessage({
      ...recipients, subject: header(thread.messages[0], 'Subject'),
      inReplyTo: header(latest, 'Message-ID'), references: header(latest, 'References'), text
    });
    const sent = await gmailJson(accessToken, `${GMAIL}/messages/send`, {
      method: 'POST', body: JSON.stringify({ raw: Buffer.from(raw, 'utf8').toString('base64url'), threadId: thread.id })
    });
    sentResult = { ok: true, id: sent.id, threadId: sent.threadId || thread.id };
    }
    return { status: 200, body: sentResult };
  } finally {
    dailySends.delete(key);
  }
}

async function handleDriverStatusUpdate(request) {
  const { freightBill, messageId, since, orderNumber } = request;
  if (!/^\d{5,}$/.test(String(freightBill || '')) || !/^[a-zA-Z0-9_-]+$/.test(String(messageId || ''))
    || !(LANE_THREAD_DOMAINS[request.broker] ? String(orderNumber || '').trim() : /^\d{4,}$/.test(String(orderNumber || '')))
    || !Number.isFinite(Date.parse(since))) {
    return { status: 400, body: { error: 'Driver update requires the exact freight bill, order, message and booking date.' } };
  }
  const connection = await connect();
  const message = await gmailJson(connection.accessToken, `${GMAIL}/messages/${encodeURIComponent(messageId)}?format=full`);
  const reply = findDriverReplies([message], connection.myEmail, Date.parse(since))[0];
  if (parseBcoSubject(header(message, 'Subject')) !== String(freightBill) || !reply?.status
    || Date.now() - Date.parse(reply.at) > 24 * 3600000 || Date.parse(reply.at) > Date.now()) {
    return { status: 409, body: { error: 'No recent, confirmed driver status on the matching freight bill. Customer update not sent.' } };
  }
  return handleDailyCustomerUpdate({
    ...request, text: buildDriverStatusEmail(String(orderNumber), reply.status, reply.at)
  }, { messageId, connection });
}

// Sends a full email (with attachments) through Gmail's upload endpoint, inside the thread.
export function buildUploadBody(raw, threadId, boundary = `up_${Date.now().toString(36)}`) {
  const body = [
    `--${boundary}`, 'Content-Type: application/json; charset=UTF-8', '', JSON.stringify({ threadId }),
    `--${boundary}`, 'Content-Type: message/rfc822', '', raw, `--${boundary}--`, ''
  ].join('\r\n');
  return { body, contentType: `multipart/related; boundary=${boundary}` };
}
async function sendLargeMessage(accessToken, raw, threadId) {
  const { body, contentType } = buildUploadBody(raw, threadId);
  gmailMeter.request('/messages/send', 'POST');
  const response = await fetch('https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=multipart', {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': contentType }, body
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error?.message || `Gmail could not send the paperwork (HTTP ${response.status})`);
  return result;
}

// Files the driver sent through the load's paperwork link (api/_lib/paperworkUpload.js), for that freight
// bill only. Nothing when the link or the storage cannot be read: emailed paperwork still works.
async function uploadedPaperwork(uploadToken, bill) {
  if (!uploadToken) return [];
  try {
    const db = getServiceClient();
    if (!db) return [];
    const link = await findPaperworkLink(db, uploadToken);
    if (!link || String(link.freight_bill) !== bill) return [];
    return await listUploadedPaperwork(db, link.token);
  } catch (error) {
    console.error('Uploaded paperwork could not be read:', error.message);
    return [];
  }
}

async function handlePaperwork({ action, freightBill, since, orderNumber, target, text, postingCode, lane, uploadToken }) {
  const bill = String(freightBill || '').trim();
  if (!/^\d{5,}$/.test(bill)) return { status: 400, body: { error: 'A Landstar freight bill number is needed.' } };
  const { accessToken, myEmail } = await connect();
  const emailed = await findDriverPaperwork(accessToken, myEmail, bill, since);
  const { saidSent } = emailed;
  const files = [...emailed.files, ...await uploadedPaperwork(String(uploadToken || ''), bill)];
  if (action === 'driverPaperwork') return { status: 200, body: { files, saidSent } };
  // sendPaperwork: reply-all on the customer's tracking thread with the driver's files.
  const order = String(orderNumber || '').trim();
  const laneTarget = LANE_THREAD_DOMAINS[target] ? target : '';
  if (laneTarget ? !order : !/^\d{4,}$/.test(order) || !['paramount', 'rxo'].includes(target)) return { status: 400, body: { error: 'Which customer thread to send the paperwork to is missing.' } };
  if (!files.length) return { status: 404, body: { error: `No paperwork from the driver for freight bill ${bill} in Gmail.` } };
  let thread;
  if (laneTarget) {
    const found = await findLaneThread(accessToken, laneTarget, order, lane);
    thread = found ? { id: found.threadId, messages: found.messages } : null;
    if (!thread) return { status: 404, body: { error: `${laneThreadMissing(laneTarget, lane)} Paperwork was not sent.` } };
  } else {
    thread = await findTrackingThread(accessToken, target, order, myEmail);
  }
  if (!thread) return { status: 404, body: { error: `No replyable ${target === 'rxo' ? 'RXO customer' : 'Paramount rate confirmation'} email thread for order ${order}: paperwork was not sent.` } };
  const replyAll = buildReplyAll(thread.messages, myEmail);
  const baseRecipients = withLoadIvanCopy(replyAll, postingCode);
  const recipients = laneTarget
    ? laneRecipients(thread.messages, myEmail, LANE_THREAD_DOMAINS[laneTarget], { dropNoReply: laneTarget === 'ntg' })
    : target === 'paramount' ? withParamountCopies(baseRecipients) : baseRecipients;
  if (!recipients.to.length) return { status: 409, body: { error: 'Nobody to reply to on the customer email thread.' } };
  let total = 0;
  const attachments = [];
  for (const file of files) {
    let data;
    if (file.uploadPath) {
      data = await downloadUploadedPaperwork(getServiceClient(), file.uploadPath);
    } else {
      const attachment = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(file.messageId)}/attachments/${encodeURIComponent(file.attachmentId)}`);
      data = Buffer.from(String(attachment.data || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    }
    total += data.length;
    if (total > MAX_PAPERWORK_BYTES) return { status: 413, body: { error: 'The paperwork files are too big for one email (over 20 MB): send them by hand.' } };
    attachments.push({ filename: file.filename, mimeType: file.mimeType, data: data.toString('base64') });
  }
  // Recognize a manual forward too, but never trust filename/size alone.
  const fullThread = thread.id
    ? await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(thread.id)}?format=full`)
    : { messages: [] };
  const sentFiles = (fullThread.messages || [])
    .filter(message => emailOf(header(message, 'From')) === myEmail)
    .flatMap(message => findPaperworkParts(message.payload).map(part => ({ messageId: message.id, part })));
  const pending = [];
  for (const file of attachments) {
    const data = Buffer.from(file.data, 'base64');
    let alreadySent = false;
    for (const sent of sentFiles.filter(({ part }) => part.filename === file.filename && Number(part.body.size) === data.length)) {
      const attachment = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(sent.messageId)}/attachments/${encodeURIComponent(sent.part.body.attachmentId)}`);
      if (data.equals(Buffer.from(String(attachment.data || ''), 'base64url'))) {
        alreadySent = true;
        break;
      }
    }
    if (!alreadySent) pending.push(file);
  }
  if (!pending.length) return { status: 200, body: { ok: true, alreadySent: true, threadId: thread.id, files: files.map(file => file.filename), ...recipients } };
  const latest = thread.messages[thread.messages.length - 1];
  const raw = buildReplyWithAttachments({
    to: recipients.to, cc: recipients.cc, subject: header(thread.messages[0], 'Subject'),
    inReplyTo: header(latest, 'Message-ID'), references: header(latest, 'References'),
    text: String(text || '').trim(), files: pending
  });
  // Phone photos are big (10 MB+): Gmail's upload endpoint takes up to 35 MB, the plain one doesn't.
  const sent = await sendLargeMessage(accessToken, raw, thread.id);
  return { status: 200, body: { ok: true, id: sent.id, threadId: sent.threadId || thread.id, files: files.map(file => file.filename), ...recipients } };
}

// Freight bills Daniel dispatched in the last few days (from "BCO Load Detail" subjects),
// newest first. The bot looks these up in Clarity when a booked load's truck isn't in
// Clarity's freight list yet.
// Approved carriers' loads (Daniel 2026-12-12: "their truck numbers can be single digit ... These will
// have to be tracked by the freight bill number"): Landstar's "Carrier Rate Confirmation - <freight
// bill>" emails of the last 10 days, with the Landstar load number from the PDF, so the TMS can put the
// freight bill on its load and Clarity follows it without a truck number.
const carrierBillCache = new Map();
async function listCarrierBills() {
  const { accessToken } = await connect();
  const query = 'from:landstarmail.com (subject:"Carrier Rate Confirmation" OR subject:"Load Tender") newer_than:10d';
  const list = await gmailJson(accessToken, `${GMAIL}/messages?q=${encodeURIComponent(query)}&maxResults=40`);
  const bills = [];
  for (const { id } of list.messages || []) {
    if (carrierBillCache.has(id)) { const known = carrierBillCache.get(id); if (known) bills.push(known); continue; }
    const message = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(id)}?format=full`);
    const dispatch = parseDispatchSubject(header(message, 'Subject'));
    if (!dispatch || dispatch.kind !== 'carrier') { carrierBillCache.set(id, null); continue; }
    const parts = [];
    const walk = part => { if (part) { parts.push(part); (part.parts || []).forEach(walk); } };
    walk(message.payload);
    const pdf = parts.find(part => part.body?.attachmentId && /\.pdf$/i.test(part.filename || ''));
    let info = {};
    if (pdf) {
      try {
        const file = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(pdf.body.attachmentId)}`);
        info = parseDispatchPdf(await pdfTextFull(Buffer.from(String(file.data || ''), 'base64url')));
      } catch { info = {}; }
    }
    const bill = { freightBill: dispatch.freightBill, loadNumber: info.loadNumber || '', city: info.city || '', state: info.state || '', pickupDate: info.pickupDate || '', deliveryDate: info.deliveryDate || '' };
    carrierBillCache.set(id, bill);
    bills.push(bill);
  }
  return { status: 200, body: { bills } };
}

async function listBcoBills() {
  const { accessToken } = await connect();
  const query = 'subject:"BCO Load Detail for" newer_than:5d';
  const list = await gmailJson(accessToken, `${GMAIL}/messages?q=${encodeURIComponent(query)}&maxResults=30`);
  const bills = [];
  for (const { id } of list.messages || []) {
    const message = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=Subject`);
    const bill = parseBcoSubject(header(message, 'Subject'));
    if (bill && !bills.includes(bill)) bills.push(bill);
  }
  return { status: 200, body: { bills: bills.slice(0, 20) } };
}

// ---------- Jorge's weekly settlement (Daniel 2026-11-28) ----------
// "Settlement" emails from Jorge Farinhas with a "... Settlement MM.DD.YYYY.odt" file: the newest
// few, each read with src/lib/settlement.js. [{ messageId, date, paid, totals, unbilled }]
// Jorge's two addresses (teammates may get theirs from his Landstar one).
export const SETTLEMENT_QUERY = 'from:(trucks0221@live.com OR jorge.farinhas@landstarmail.com) subject:Settlement has:attachment';
// days/max: how far back and how many (the weekly check reads the newest 4; the paid history
// looks back further so loads paid on older settlements are marked paid too).
async function listSettlements({ days = 60, max = 4 } = {}, { connectGmail = connect } = {}) {
  const { accessToken, myEmail } = await connectGmail();
  const list = await gmailJson(accessToken, `${GMAIL}/messages?q=${encodeURIComponent(`${SETTLEMENT_QUERY} newer_than:${Math.min(Math.max(Number(days) || 60, 7), 400)}d`)}&maxResults=${Math.min(Math.max(Number(max) || 4, 1), 30)}`);
  const settlements = [];
  for (const { id } of list.messages || []) {
    const message = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(id)}?format=full`);
    const parts = [];
    const walk = part => { if (part) { parts.push(part); (part.parts || []).forEach(walk); } };
    walk(message.payload);
    const file = parts.find(part => /\.odt$/i.test(part.filename || '') && part.body?.attachmentId);
    if (!file) continue;
    const attachment = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(file.body.attachmentId)}`);
    const bytes = Buffer.from(String(attachment.data || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    const xml = await (await JSZip.loadAsync(bytes)).file('content.xml')?.async('string');
    if (!xml) continue;
    const fromName = String(file.filename).match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/);
    const date = fromName ? `${fromName[3]}-${fromName[1].padStart(2, '0')}-${fromName[2].padStart(2, '0')}` : '';
    let settlement = parseSettlementText(odtXmlToText(xml), { date });
    // Lists Jorge resent later in the same thread, typed in the email (11/28: Ivan's SNB trips).
    try {
      const thread = await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(message.threadId)}?format=full`);
      for (const reply of (thread.messages || []).filter(item => item.id !== id && Number(item.internalDate) > Number(message.internalDate))) {
        if (!/trucks0221@live\.com|jorge\.farinhas@landstarmail\.com/i.test(header(reply, 'From'))) continue;
        const replyText = getMessageText(reply.payload).split(/\n_{8,}|\nFrom: /)[0];
        if (/Unbilled Trips Report/i.test(replyText)) settlement = mergeUnbilledText(settlement, replyText);
      }
    } catch { /* the attachment alone is still good */ }
    // Only Daniel's own settlement (Daniel 2026-12-13: "why didn't my settlement come in"): Jorge's copy to
    // another agent (12/13: Zaden's ATC/ATK settlement, same day, same thread) is not his, and the same
    // settlement sent twice counts once.
    const to = `${header(message, 'To')} ${header(message, 'Cc')}`.toLowerCase();
    if (myEmail && to.trim() && !to.includes(String(myEmail).toLowerCase())) continue;
    const same = settlements.find(item => item.date === settlement.date && JSON.stringify(item.totals) === JSON.stringify(settlement.totals));
    if (same) continue;
    if (settlement.paid.length || settlement.unbilled.length) settlements.push({ messageId: id, filename: file.filename, ...settlement });
  }
  return { status: 200, body: { settlements } };
}

// Teammates (Daniel 2026-11-28): the settlements Jorge emails THEM, read from their own Gmail on
// the website (api/prospect-email.js, action 'settlements'). Fewer at once so it fits the website's time.
export function handleSettlementEmail(request = {}, { connectGmail = connect } = {}) {
  return listSettlements({ days: request.days || 60, max: Math.min(Number(request.max) || 4, 8) }, { connectGmail });
}

// ---------- Trucker Tools "Load Track has been started" (Paramount) ----------
// noreply@truckertools.com sends "TT App - Load Track has been started - Load Number: 2282980"
// once the driver starts tracking in the app. The load number is Paramount's order number.
export function parseTruckerToolsSubject(subject) {
  return String(subject || '').match(/Load Track has been started\b\D*?Load Number:?\s*#?\s*(\d{5,})/i)?.[1] || '';
}

// Every "tracking started" email of the last two weeks: [{ loadNumber, at }], the first one per load.
async function listTruckerToolsStarts() {
  const { accessToken } = await connect();
  const query = 'from:noreply@truckertools.com subject:"Load Track has been started" newer_than:14d';
  const list = await gmailJson(accessToken, `${GMAIL}/messages?q=${encodeURIComponent(query)}&maxResults=60`);
  const starts = {};
  for (const { id } of list.messages || []) {
    const message = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=Subject`);
    const loadNumber = parseTruckerToolsSubject(header(message, 'Subject'));
    const at = new Date(Number(message.internalDate)).toISOString();
    if (loadNumber && (!starts[loadNumber] || at < starts[loadNumber].at)) starts[loadNumber] = { loadNumber, at, messageId: message.id };
  }
  return { status: 200, body: { starts: Object.values(starts) } };
}

// ---------- Weekly fuel surcharge email ----------
// "Fw: 11/3/2026   East .86  Midwest .88   West 1.03 New England .89" (Ryan Huber, forwarded
// by Jorge Farinhas). Returns the newest one's subject and text; the TMS reads the rates.
async function findFuelEmail() {
  const { accessToken } = await connect();
  const query = 'subject:(East Midwest West "New England") newer_than:30d';
  const list = await gmailJson(accessToken, `${GMAIL}/messages?q=${encodeURIComponent(query)}&maxResults=5`);
  const first = (list.messages || [])[0];
  if (!first) return { status: 404, body: { error: 'No fuel surcharge email in the last 30 days.' } };
  const message = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(first.id)}?format=full`);
  return {
    status: 200,
    body: {
      messageId: message.id, subject: header(message, 'Subject'), from: header(message, 'From'),
      at: new Date(Number(message.internalDate)).toISOString(), text: getMessageText(message.payload || {}).slice(0, 4000)
    }
  };
}

// ---------- Broker prospects (new-customer outreach) ----------
// "prospectSend": one fresh email (new thread) to a broker found on DAT.
// "prospectReplies": the newest reply from each given address since `since`,
// so the TMS Prospects panel can mark leads that answered.
// "prospectThreadReply": reply inside the thread of a given prospect message
// (the automatic apology when a broker says they cannot work with Landstar).
// connectGmail: the office Gmail by default (local TMS); the website passes the signed-in
// teammate's own Gmail (api/prospect-email.js), so each person emails from their own address.
export async function handleProspectEmail(request, { connectGmail = connect } = {}) {
  const { action, to, subject, text, addresses, since, messageId } = request;
  const blocked = { status: 403, body: { error: 'This recipient is on the prospect do-not-email list. Prospect email not sent.' } };
  if (['prospectSend', 'prospectThreadReply'].includes(action)
    && isBlockedProspect({ company: request.company, email: to })) return blocked;
  // Older open tabs identify automatic follow-ups by the RE: subject, not a kind field.
  if (action === 'prospectSend' && isProspectFollowUpExcluded({ email: emailOf(to) })
    && (request.kind === 'followUp' || (!request.kind && /^\s*re\s*:/i.test(String(subject || ''))))) {
    return { status: 403, body: { error: 'Prospecting follow-ups are disabled for this recipient.' } };
  }
  const { accessToken } = await connectGmail();
  if (action === 'prospectThreadReply') {
    // Reply inside the prospect's own thread (the automatic "sorry other agents were
    // horrible" answer when a broker turns Landstar down).
    const id = String(messageId || '').trim();
    const body = String(text || '').trim();
    if (!id) return { status: 400, body: { error: 'The Gmail message to reply to is missing.' } };
    if (!body || body.length > 20000) return { status: 400, body: { error: 'The email text is empty or too long.' } };
    const original = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Message-ID&metadataHeaders=References`);
    const from = header(original, 'From');
    if (isBlockedProspect({ company: request.company, email: from })) return blocked;
    if (!emailOf(from).includes('@')) return { status: 409, body: { error: 'Nobody to reply to on that message.' } };
    const raw = buildReplyMessage({
      to: [from], cc: [], subject: header(original, 'Subject'),
      inReplyTo: header(original, 'Message-ID'), references: header(original, 'References'), text: body
    });
    const sent = await gmailJson(accessToken, `${GMAIL}/messages/send`, {
      method: 'POST', body: JSON.stringify({ raw: Buffer.from(raw, 'utf8').toString('base64url'), threadId: original.threadId })
    });
    return { status: 200, body: { ok: true, id: sent.id, threadId: sent.threadId } };
  }
  if (action === 'prospectSend') {
    const address = emailOf(to);
    if (!address.includes('@')) return { status: 400, body: { error: 'A valid prospect email address is needed.' } };
    const body = String(text || '').trim();
    if (!body || body.length > 20000) return { status: 400, body: { error: 'The email text is empty or too long.' } };
    const encodedSubject = `=?UTF-8?B?${Buffer.from(oneLine(subject) || 'Truck capacity - Landstar agent MC# 166960', 'utf8').toString('base64')}?=`;
    const headers = [
      `To: ${oneLine(to)}`,
      `Subject: ${encodedSubject}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64'
    ];
    const raw = `${headers.join('\r\n')}\r\n\r\n${Buffer.from(body, 'utf8').toString('base64')}`;
    const sent = await gmailJson(accessToken, `${GMAIL}/messages/send`, {
      method: 'POST', body: JSON.stringify({ raw: Buffer.from(raw, 'utf8').toString('base64url') })
    });
    return { status: 200, body: { ok: true, id: sent.id, threadId: sent.threadId } };
  }
  const list = [...new Set((Array.isArray(addresses) ? addresses : []).map(emailOf).filter(item => item.includes('@')))].slice(0, 200);
  if (!list.length) return { status: 200, body: { replies: [] } };
  const sinceMs = Date.parse(since) || 0;
  const replies = {};
  for (let start = 0; start < list.length; start += 20) {
    const batch = list.slice(start, start + 20);
    const query = `from:(${batch.join(' OR ')}) newer_than:30d`;
    const found = await gmailJson(accessToken, `${GMAIL}/messages?q=${encodeURIComponent(query)}&maxResults=50`);
    for (const { id } of found.messages || []) {
      const message = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`);
      if (Number(message.internalDate) <= sinceMs) continue;
      const from = emailOf(header(message, 'From'));
      if (!batch.includes(from)) continue;
      const at = new Date(Number(message.internalDate)).toISOString();
      if (replies[from] && replies[from].at >= at) continue;
      replies[from] = {
        from, at, subject: header(message, 'Subject'), id: message.id, threadId: message.threadId,
        snippet: String(message.snippet || '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').slice(0, 300)
      };
    }
  }
  return { status: 200, body: { replies: Object.values(replies) } };
}

// action "thread": who a reply-all goes to, plus replies from others since `since`.
// action "send": reply-all inside the thread with `text`.
// action "rxoRequests" / "rxoSend": RXO update requests (see handleRxoEmail).
// An alert from the bots to Daniel himself (bot/alerts.js): a plain email to the connected
// Gmail account's own address. Never to anyone else, no copies.
async function sendAlertToSelf({ subject, text }) {
  const { accessToken, myEmail } = await connect();
  if (!myEmail) return { status: 409, body: { error: 'The connected Gmail address is unknown.' } };
  // An offer with no rate said "$0 on load" (an older bot still running may send that wording).
  const noRate = value => String(value || '').replace(/\$0 on load/g, 'no rate yet on load');
  const body = noRate(text).trim().slice(0, 8000);
  if (!body) return { status: 400, body: { error: 'The alert is empty.' } };
  // A styled HTML copy with the plain text (Daniel 2026-11-29: "make the emails look nicer").
  const raw = buildSettlementMime({ to: myEmail, subject: noRate(subject) || 'TMS alert', text: body, html: buildAlertHtml(body) });
  const sent = await gmailJson(accessToken, `${GMAIL}/messages/send`, {
    method: 'POST', body: JSON.stringify({ raw: Buffer.from(raw, 'utf8').toString('base64url') })
  });
  return { status: 200, body: { ok: true, id: sent.id } };
}

// 📧 Ivan's settlement (Daniel 2026-11-28): only after Daniel taps Send to Ivan on the Settlement
// tab; always to Ivan's address, never anyone else (src/lib/settlement.js IVAN_EMAIL).
// The branded HTML statement goes with a plain-text copy (multipart/alternative).
export function buildSettlementMime({ to, subject, text, html, boundary = `stl_${Date.now().toString(36)}` }) {
  const encodedSubject = `=?UTF-8?B?${Buffer.from(oneLine(subject || 'SNB settlement').slice(0, 200), 'utf8').toString('base64')}?=`;
  const part = (type, content) => [`--${boundary}`, `Content-Type: ${type}; charset=UTF-8`, 'Content-Transfer-Encoding: base64', '',
    Buffer.from(content, 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n')].join('\r\n');
  const headers = [`To: ${to}`, `Subject: ${encodedSubject}`, 'MIME-Version: 1.0'];
  if (!html) {
    return [...headers, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64'].join('\r\n')
      + `\r\n\r\n${Buffer.from(text, 'utf8').toString('base64')}`;
  }
  return [...headers, `Content-Type: multipart/alternative; boundary="${boundary}"`, '', part('text/plain', text), part('text/html', html), `--${boundary}--`, ''].join('\r\n');
}

async function sendSettlementToIvan({ subject, text, html }) {
  const body = String(text || '').trim().slice(0, 20000);
  if (!body) return { status: 400, body: { error: 'The settlement email is empty.' } };
  const { accessToken } = await connect();
  const raw = buildSettlementMime({ to: IVAN_SETTLEMENT_EMAIL, subject, text: body, html: String(html || '').slice(0, 60000) });
  const sent = await gmailJson(accessToken, `${GMAIL}/messages/send`, {
    method: 'POST', body: JSON.stringify({ raw: Buffer.from(raw, 'utf8').toString('base64url') })
  });
  return { status: 200, body: { ok: true, id: sent.id } };
}

// 💬 RXO offer counters (Daniel 2026-12-04; src/lib/rxoCounters.js, bot/rxo-counters.js).
// rxoCounters: the "Offer on Order <#> has been Countered" emails of the last 3 days (RXO's own, or
// forwarded by Dashawn). rxoCounterForward: sends one to the teammate who made the offer: only to
// a TMS user's email or Ivan's, never anyone else, and never with RXO's tracking copy.
async function handleRxoCounters({ action, to, subject, text }) {
  const { accessToken, myEmail } = await connect();
  if (action === 'rxoCounters') {
    const query = 'subject:"has been Countered" newer_than:3d';
    const list = await gmailJson(accessToken, `${GMAIL}/messages?q=${encodeURIComponent(query)}&maxResults=25`);
    const messages = [];
    for (const { id } of list.messages || []) {
      const message = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(id)}?format=full`);
      messages.push({
        id: message.id, threadId: message.threadId, subject: header(message, 'Subject') || '', from: header(message, 'From') || '',
        at: Number(message.internalDate) || 0, text: getMessageText(message.payload || {})
      });
    }
    return { status: 200, body: { messages } };
  }
  const address = emailOf(to);
  if (!address || address === myEmail) return { status: 400, body: { error: 'No teammate address to forward to.' } };
  const allowed = new Set([IVAN_EMAIL]);
  const supabase = getServiceClient();
  const { data } = await supabase.auth.admin.listUsers({ perPage: 200 });
  for (const user of data?.users || []) if (user.email) allowed.add(String(user.email).toLowerCase());
  if (!allowed.has(address)) return { status: 403, body: { error: `${address} is not a TMS teammate; counters are only forwarded to teammates.` } };
  const body = String(text || '').trim().slice(0, 20000);
  if (!body) return { status: 400, body: { error: 'The counter email is empty.' } };
  const raw = buildSettlementMime({ to: address, subject: subject || 'RXO counter', text: body });
  const sent = await gmailJson(accessToken, `${GMAIL}/messages/send`, {
    method: 'POST', body: JSON.stringify({ raw: Buffer.from(raw, 'utf8').toString('base64url') })
  });
  return { status: 200, body: { ok: true, id: sent.id, to: address } };
}

export async function handleParamountEmail(request = {}) {
  // What Gmail was asked for, by check, over the last minutes (Daniel 2026-12-17: the Gmail limit).
  if (request.action === 'gmailUsage') return { status: 200, body: { ...gmailMeter.report({ last: request.minutes }), threadsKept: threadCache.size() } };
  return runAs(request.action || 'tracking', () => handleParamountEmailAction(request));
}

async function handleParamountEmailAction(request = {}) {
  const { action, orderNumber, since, text } = request;
  if (action === 'alertSelf') return sendAlertToSelf(request);
  if (action === 'rxoRateConLink') return handleRxoRateConLink(request);
  if (action === 'offerEmailSend') return sendOfferEmail(request);
  if (action === 'rxoCounters' || action === 'rxoCounterForward') return handleRxoCounters(request);
  if (action === 'checkCallSend') {
    if (!request.checkCallAt) return { status: 400, body: { error: 'The logged check call timestamp is required.' } };
    return handleDailyCustomerUpdate(request);
  }
  if (action === 'driverStatusSend') return handleDriverStatusUpdate(request);
  if (action === 'dailyCustomerSend') return handleDailyCustomerUpdate(request);
  if (action === 'prospectSend' || action === 'prospectReplies' || action === 'prospectThreadReply') return handleProspectEmail(request);
  if (action === 'rxoRequests' || action === 'rxoSend' || action === 'rxoForward') return handleRxoEmail(request);
  if (action === 'carrierInquiries' || action === 'carrierOfferSend') return handleCarrierOffers(request);
  if (action === 'ameriAvailabilitySend') return sendAmeriAvailability(request);
  if (action === 'carrierCheck') return checkCarrierMc(request.mc);
  if (action === 'customerRequests' || action === 'customerSend') return handleCustomerRequests(request);
  if (action === 'driverThread' || action === 'driverSend') return handleDriverEmail(request);
  if (action === 'driverPaperwork' || action === 'sendPaperwork') return handlePaperwork(request);
  if (action === 'fuelRates') return findFuelEmail();
  // Daniel's TMS computer only (this handler is not on the website): the week's fuel to every teammate.
  if (action === 'teamFuel') return pushTeamFuel(request);
  if (action === 'bcoBills') return listBcoBills();
  if (action === 'carrierBills') return listCarrierBills();
  if (action === 'settlements') return listSettlements(request);
  if (action === 'settlementSend') return sendSettlementToIvan(request);
  if (action === 'truckerToolsStarts') return listTruckerToolsStarts();
  if (action === 'paraRateCons') return listParaRateCons();
  if (action === 'ameriRateCons') return listAmeriRateCons();
  if (action === 'trafficTechLoads') return listTrafficTechLoads();
  if (action === 'trafficTechImages') return trafficTechImages(request);
  return handleTrackingOrderEmail(request);
}

// Tracking emails on the load's rate-confirmation thread: 'thread' (who to reply to, new replies),
// 'send' (reply-all) and 'rateConPdf'. connectGmail says whose Gmail: Daniel's by default; a
// teammate's own through api/prospect-email.js (teammate tracking step 2, 2026-12-08), so the thread
// is found in, and the reply sent from, the signed-in person's own mailbox only.
export async function handleTrackingOrderEmail(request = {}, { connectGmail = connect } = {}) {
  const { action, orderNumber, since, text } = request;
  const order = String(orderNumber || '').trim();
  // Coolmore: the email conversation about the load (found by its lane), whatever its number.
  const laneBroker = LANE_THREAD_DOMAINS[request.broker] ? request.broker : '';
  if (laneBroker ? !order || order.length > 60 : !/^\d{4,}$/.test(order)) return { status: 400, body: { error: 'A Paramount order number is needed.' } };
  const { accessToken, myEmail } = await connectGmail();
  // Paramount's PDF comes on its "has been Accepted" email, which can be in another email conversation than the one the
  // tracking emails use (12/16: 2298548/2298550 had an "Expiration -" conversation without it): every email of the order
  // with a PDF is looked at, newest first.
  if (action === 'rateConPdf' && !laneBroker && request.broker !== 'rxo') {
    const query = `subject:("Rate Confirmation for order" ${order}) has:attachment filename:pdf`;
    const list = await gmailJson(accessToken, `${GMAIL}/messages?q=${encodeURIComponent(query)}&maxResults=10`);
    for (const { id } of list.messages || []) {
      const full = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(id)}?format=full`);
      if (!new RegExp(`Rate Confirmation for order:?\\s*${order}\\b`, 'i').test(header(full, 'Subject'))) continue;
      const parts = [];
      const walk = part => { if (part) { parts.push(part); (part.parts || []).forEach(walk); } };
      walk(full.payload);
      const pdf = parts.find(part => /\.pdf$/i.test(part.filename || '') && part.body?.attachmentId);
      if (!pdf) continue;
      const attachment = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(pdf.body.attachmentId)}`);
      const data = Buffer.from(String(attachment.data || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('base64');
      return { status: 200, body: { filename: pdf.filename, messageId: id, data } };
    }
  }
  // RXO loads: the tracking emails go on RXO's "RXO - Rate Confirmation - Load <order>" email.
  const rxo = request.broker === 'rxo';
  const found = laneBroker
    ? await findLaneThread(accessToken, laneBroker, order, request.lane)
    : rxo
      ? await findRxoRateConThread(accessToken, order)
      : await findThread(accessToken, order) || await findParamountThreadByOrder(accessToken, order);
  if (!found) {
    return { status: 404, body: { error: laneBroker
      ? laneThreadMissing(laneBroker, request.lane)
      : rxo
        ? `No "RXO - Rate Confirmation - Load ${order}" email found in Gmail.`
        : `No "Rate Confirmation for order: ${order}" email (or Paramount email mentioning ${order}) found in Gmail.` } };
  }
  const { threadId, messages } = found;
  const replyAll = withLoadIvanCopy(buildReplyAll(messages, myEmail), request.postingCode);
  const recipients = laneBroker
    ? laneRecipients(messages, myEmail, LANE_THREAD_DOMAINS[laneBroker], { dropNoReply: laneBroker === 'ntg' })
    : withRxoTrackingCopy(rxo ? replyAll : withParamountCopies(replyAll));
  const subject = header(messages[0], 'Subject');
  if (action === 'rateConPdf') {
    // The newest PDF attached in the thread (Paramount's "has been Accepted" email: semail.pdf).
    for (const message of [...messages].reverse()) {
      const full = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(message.id)}?format=full`);
      const parts = [];
      const walk = part => { if (part) { parts.push(part); (part.parts || []).forEach(walk); } };
      walk(full.payload);
      const pdf = parts.find(part => /\.pdf$/i.test(part.filename || '') && part.body?.attachmentId);
      if (!pdf) continue;
      const attachment = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(message.id)}/attachments/${encodeURIComponent(pdf.body.attachmentId)}`);
      const data = Buffer.from(String(attachment.data || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('base64');
      return { status: 200, body: { filename: pdf.filename, messageId: message.id, data } };
    }
    return { status: 404, body: { error: `No PDF in the "Rate Confirmation for order: ${order}" emails yet.` } };
  }
  if (action === 'thread') {
    return { status: 200, body: { threadId, subject, ...recipients, replies: findNewReplies(messages.slice(1), myEmail, Date.parse(since) || 0) } };
  }
  if (action === 'send') {
    const body = String(text || '').trim();
    if (!body || body.length > 20000) return { status: 400, body: { error: 'The email text is empty or too long.' } };
    if (!recipients.to.length) return { status: 409, body: { error: 'Nobody to reply to on that email thread.' } };
    const latest = messages[messages.length - 1];
    const raw = buildReplyMessage({
      to: recipients.to, cc: recipients.cc, subject,
      inReplyTo: header(latest, 'Message-ID'), references: header(latest, 'References'), text: body
    });
    const sent = await gmailJson(accessToken, `${GMAIL}/messages/send`, {
      method: 'POST', body: JSON.stringify({ raw: Buffer.from(raw, 'utf8').toString('base64url'), threadId })
    });
    return { status: 200, body: { ok: true, id: sent.id, threadId, ...recipients } };
  }
  return { status: 400, body: { error: 'Unknown action.' } };
}

// ---------- AMERI dispatch notice (Daniel 2026-12-09) ----------
// Landstar's dispatch emails of the last 2 days: for an AMERI load, reply in that thread to the
// carrier / driver with the notice in api/_lib/ameriDispatch.js. Run by the TMS server every 2
// minutes (vite.config.js). store: { startedAt, has(key), add(key) } so each goes out once and
// nothing older than the day this was turned on is answered. readPdfText(buffer) -> text.
// loadAmeriLoads() -> the AMERI loads' data. dryRun: report only, send nothing.
export async function runAmeriDispatchNotices({ store, readPdfText, loadAmeriLoads, dryRun = false }, { connectGmail = connect } = {}) {
  const { accessToken, myEmail } = await connectGmail();
  const list = await gmailJson(accessToken, `${GMAIL}/threads?q=${encodeURIComponent(DISPATCH_QUERY)}&maxResults=25`);
  const results = [];
  let ameriLoads = null;
  for (const { id } of list.threads || []) {
    const thread = await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(id)}?format=full`);
    const messages = (thread.messages || []).sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
    const first = messages[0];
    const dispatch = parseDispatchSubject(header(first, 'Subject'));
    if (!first || !dispatch || !/@landstarmail\.com/i.test(emailOf(header(first, 'From')))) continue;
    if (Number(first.internalDate) < Number(store.startedAt || 0)) continue;
    const already = messages.some(message => emailOf(header(message, 'From')) === myEmail
      && getMessageText(message.payload || {}).includes(AMERI_DISPATCH_MARK));
    if (already) continue;
    const recipients = dispatchRecipients({ to: header(first, 'To'), cc: header(first, 'Cc'), from: header(first, 'From') }, myEmail, LANDSTAR_CC);
    if (!recipients.to.length) continue;
    const key = sentKey(dispatch.freightBill, recipients.to);
    if (store.has(key)) continue;
    const parts = [];
    const walk = part => { if (part) { parts.push(part); (part.parts || []).forEach(walk); } };
    walk(first.payload);
    const pdf = parts.find(part => part.body?.attachmentId && /\.pdf$/i.test(part.filename || ''));
    if (!pdf?.body?.attachmentId) continue;
    const file = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(first.id)}/attachments/${encodeURIComponent(pdf.body.attachmentId)}`);
    let info = null;
    try {
      info = parseDispatchPdf(await readPdfText(Buffer.from(String(file.data || ''), 'base64url')));
    } catch (error) {
      results.push({ freightBill: dispatch.freightBill, error: `Could not read the PDF: ${error.message}` });
      continue;
    }
    if (ameriLoads === null) ameriLoads = await loadAmeriLoads();
    if (!isAmeriDispatch(info, ameriLoads)) { store.add(key); continue; }
    const result = { freightBill: dispatch.freightBill, kind: dispatch.kind, to: recipients.to, pickup: `${info.shipper}, ${info.city} ${info.state} ${info.pickupDate}` };
    if (!dryRun) {
      const raw = buildReplyMessage({
        to: recipients.to, cc: recipients.cc, subject: header(first, 'Subject'),
        inReplyTo: header(first, 'Message-ID'), references: header(first, 'References'), text: buildDispatchNotice()
      });
      await gmailJson(accessToken, `${GMAIL}/messages/send`, {
        method: 'POST', body: JSON.stringify({ raw: Buffer.from(raw, 'utf8').toString('base64url'), threadId: thread.id })
      });
      store.add(key);
      result.sent = true;
    }
    results.push(result);
  }
  return results;
}

// ---------- AMERI carrier POD follow-up (Daniel 2026-12-11) ----------
// Landstar's "Carrier Rate Confirmation" threads of the last 2 weeks that got the AMERI dispatch notice:
// from the morning after delivery, a daily POD reminder to the carrier in that thread (api/_lib/
// ameriDispatch.js) until the carrier sends an attachment. The first POD_DRAFTS_FIRST ever are saved as
// Gmail drafts for Daniel to send; after that they send. Run with the dispatch notices (vite.config.js).
// The delivery day and the AMERI load of a carrier's freight bill, from Landstar's rate confirmation PDF
// (read once per freight bill). null: no PDF, or it could not be read.
// exact: the load is known for sure, by the freight bill the TMS has on it or by Landstar's load number.
// Without that the load is a guess by pickup place and day (12/15 dry run: freight bill 6684862, order
// 2555805, was taken for 2555768, another Colony load picked up that day): good enough for when to remind
// the carrier, never for sending a POD to the customer.
const podInfo = new Map();
async function carrierDispatchInfo(accessToken, first, fb, readPdfText, getAmeriLoads) {
  if (!podInfo.has(fb)) {
    const parts = [];
    const walk = part => { if (part) { parts.push(part); (part.parts || []).forEach(walk); } };
    walk(first.payload);
    const pdf = parts.find(part => part.body?.attachmentId && /\.pdf$/i.test(part.filename || ''));
    if (!pdf) return null;
    const file = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(first.id)}/attachments/${encodeURIComponent(pdf.body.attachmentId)}`);
    try { podInfo.set(fb, parseDispatchPdf(await readPdfText(Buffer.from(String(file.data || ''), 'base64url')))); } catch { return null; }
  }
  const info = podInfo.get(fb);
  const loads = await getAmeriLoads();
  const exact = loads.find(load => String(load?.paramountTracking?.freightBill || '') === String(fb))
    || (info.loadNumber && loads.find(load => String(load?.landstarLoadId || load?.landstarAssignment?.landstarLoadId || '') === info.loadNumber))
    || null;
  const load = exact || findAmeriLoad(info, loads);
  return { deliveryDay: podDeliveryDay(info, load), load, exact: Boolean(exact) };
}

// 📎 The carrier's POD goes on to the customer (Daniel 2026-12-15, api/_lib/ameriDispatch.js): the files
// the carrier sent on Landstar's rate confirmation email from the delivery day on, as a reply on AMERICO's
// own "Rate Confirmation for order: <order#>" email. Never to anyone but that email's people, and only
// when AMERICO (mineralstech.com) is on it. The first POD_FORWARD_DRAFTS_FIRST are Gmail drafts and an
// alert email to Daniel; a POD he already sent there by hand counts as sent.
// -> null (nothing to send yet) or { freightBill, order, forwarded | forwardAlready | forwardNoThread, ... }.
// AMERICO's own email for the order: "Ameri-Co Logistics, Inc. Rate Confirmation for order: 2555805",
// sent from mineralstech.com (the Paramount finder above wants "Paramount" in the subject).
export function isAmeriOrderSubject(subject, orderNumber) {
  const order = String(orderNumber || '').trim();
  const match = String(subject || '').match(/Rate Confirmation for order:?\s*#?\s*(\d+)/i);
  return /^\d{7}$/.test(order) && Boolean(match && match[1] === order && /ameri-?\s?co\b/i.test(subject));
}
async function findAmeriOrderThread(accessToken, orderNumber) {
  const query = `subject:"Rate Confirmation for order" "${orderNumber}" newer_than:45d`;
  const list = await gmailJson(accessToken, `${GMAIL}/threads?q=${encodeURIComponent(query)}&maxResults=10`);
  for (const { id } of list.threads || []) {
    const thread = await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(id)}?format=metadata${THREAD_HEADERS}`);
    const messages = (thread.messages || []).sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
    if (messages.length && isAmeriOrderSubject(header(messages[0], 'Subject'), orderNumber)
      && /@mineralstech\.com$/i.test(emailOf(header(messages[0], 'From')))) return { threadId: thread.id, messages };
  }
  return null;
}

const podForwardTried = new Map();
const POD_FORWARD_RETRY_MS = 30 * 60 * 1000;
async function forwardCarrierPod({ accessToken, myEmail, messages, fb, info, store, dryRun }) {
  const order = String(info?.load?.id || '');
  if (!info?.exact || !/^\d{7}$/.test(order) || !Number.isFinite(info.deliveryDay)) return null;
  const from = message => emailOf(header(message, 'From'));
  const files = pickCarrierPodFiles(messages
    .filter(message => from(message) !== myEmail && !/@landstarmail\.com$/i.test(from(message)) && Number(message.internalDate) >= info.deliveryDay)
    .flatMap(message => findPaperworkParts(message.payload).map(part => ({ messageId: message.id, part }))));
  if (!files.length) return null;
  // The customer's email is looked for at most every half hour.
  if (Date.now() - (podForwardTried.get(fb) || 0) < POD_FORWARD_RETRY_MS) return null;
  podForwardTried.set(fb, Date.now());
  const found = await findAmeriOrderThread(accessToken, order);
  const people = found ? found.messages.flatMap(message => [header(message, 'From'), header(message, 'To'), header(message, 'Cc')].flatMap(splitAddresses)).map(emailOf) : [];
  const recipients = found ? buildReplyAll(found.messages, myEmail) : { to: [], cc: [] };
  if (!found || !people.some(email => /@mineralstech\.com$/i.test(email)) || !recipients.to.length) return { freightBill: fb, order, forwardNoThread: true };
  const full = await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(found.threadId)}?format=full`);
  if ((full.messages || []).some(message => from(message) === myEmail && findPaperworkParts(message.payload).length)) {
    if (!dryRun) store.add(`podForward|${fb}`);
    return { freightBill: fb, order, forwardAlready: true };
  }
  const attachments = [];
  let total = 0;
  for (const file of files) {
    const attachment = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(file.messageId)}/attachments/${encodeURIComponent(file.attachmentId)}`);
    const data = Buffer.from(String(attachment.data || ''), 'base64url');
    total += data.length;
    if (total > MAX_PAPERWORK_BYTES) return { freightBill: fb, order, forwardTooBig: true };
    attachments.push({ filename: file.filename, mimeType: file.mimeType, data: data.toString('base64') });
  }
  const latest = found.messages[found.messages.length - 1];
  const subject = header(found.messages[0], 'Subject');
  const raw = buildReplyWithAttachments({
    to: recipients.to, cc: recipients.cc, subject,
    inReplyTo: header(latest, 'Message-ID'), references: header(latest, 'References'), text: buildPodForward(info.load), files: attachments
  });
  const slot = Array.from({ length: POD_FORWARD_DRAFTS_FIRST }, (_, index) => `podForwardDraft|${index + 1}`).find(key => !store.has(key));
  const result = { freightBill: fb, order, forwarded: true, drafted: Boolean(slot), to: recipients.to, files: attachments.map(file => file.filename) };
  if (dryRun) return result;
  if (slot) {
    const { body, contentType } = buildUploadBody(raw, found.threadId);
    gmailMeter.request('/drafts', 'POST');
    const response = await fetch('https://gmail.googleapis.com/upload/gmail/v1/users/me/drafts?uploadType=multipart', {
      method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': contentType },
      // A draft's thread is named inside its message ({ message: { threadId } }).
      body: body.replace(JSON.stringify({ threadId: found.threadId }), JSON.stringify({ message: { threadId: found.threadId } }))
    });
    const saved = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(saved.error?.message || `Gmail could not save the POD draft for order ${order} (HTTP ${response.status})`);
    store.add(slot);
    const alert = buildSettlementMime({
      to: myEmail, subject: `POD ready to send to the customer: order ${order}`,
      text: `The carrier sent the paperwork for order ${order} (freight bill ${fb}): ${result.files.join(', ')}.\n\nA reply with it attached is saved as a draft on "${subject}", to ${recipients.to.join(', ')}. Open that email in Gmail, check the attachment is the signed POD, and press Send.\n\nThe first ${POD_FORWARD_DRAFTS_FIRST} wait for you like this; after that they are sent by themselves.`
    });
    await gmailJson(accessToken, `${GMAIL}/messages/send`, { method: 'POST', body: JSON.stringify({ raw: Buffer.from(alert, 'utf8').toString('base64url') }) }).catch(() => null);
  } else {
    await sendLargeMessage(accessToken, raw, found.threadId);
  }
  store.add(`podForward|${fb}`);
  return result;
}

export async function runAmeriPodReminders({ store, readPdfText, loadAmeriLoads, now = Date.now(), dryRun = false }, { connectGmail = connect } = {}) {
  const { accessToken, myEmail } = await connectGmail();
  const query = 'from:landstarmail.com (subject:"Carrier Rate Confirmation" OR subject:"Load Tender") newer_than:14d';
  const list = await gmailJson(accessToken, `${GMAIL}/threads?q=${encodeURIComponent(query)}&maxResults=40`);
  const today = new Date(now).toISOString().slice(0, 10);
  const results = [];
  let ameriLoads = null;
  for (const { id } of list.threads || []) {
    const thread = await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(id)}?format=full`);
    const messages = (thread.messages || []).sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
    const first = messages[0];
    const dispatch = parseDispatchSubject(header(first, 'Subject'));
    if (!dispatch || dispatch.kind !== 'carrier') continue;
    const fb = dispatch.freightBill;
    const getAmeriLoads = async () => { if (ameriLoads === null) ameriLoads = await loadAmeriLoads(); return ameriLoads; };
    const mine = message => emailOf(header(message, 'From')) === myEmail;
    // 📎 The carrier's paperwork goes on to the customer (also for a load whose POD came in earlier).
    if (!store.has(`podForward|${fb}`) && messages.some(message => !mine(message)
      && !/@landstarmail\.com$/i.test(emailOf(header(message, 'From'))) && findPaperworkParts(message.payload).length)) {
      try {
        const info = await carrierDispatchInfo(accessToken, first, fb, readPdfText, getAmeriLoads);
        const forward = info ? await forwardCarrierPod({ accessToken, myEmail, messages, fb, info, store, dryRun }) : null;
        if (forward) results.push(forward);
      } catch (error) {
        results.push({ freightBill: fb, forwardError: error.message });
      }
    }
    if (store.has(`pod|${fb}`)) continue;
    const notice = messages.find(message => mine(message) && getMessageText(message.payload || {}).includes(AMERI_DISPATCH_MARK));
    // Every approved carrier's load, not only AMERI's (Daniel 2026-12-12: "we have to stay on top of
    // approved carriers drivers and make sure that they are sending the POD"): with no AMERI notice the
    // count starts at Landstar's rate confirmation itself.
    const since = notice || first;
    // The carrier answered with a file after the notice: the POD (or paperwork) is in.
    const hasFile = message => {
      const parts = [];
      const walk = part => { if (part) { parts.push(part); (part.parts || []).forEach(walk); } };
      walk(message.payload);
      return parts.some(part => part.body?.attachmentId && /\.(pdf|jpe?g|png|heic|tiff?)$/i.test(part.filename || ''));
    };
    if (messages.some(message => Number(message.internalDate) > Number(since.internalDate) && !mine(message)
      && !/@landstarmail\.com$/i.test(emailOf(header(message, 'From'))) && hasFile(message))) {
      store.add(`pod|${fb}`);
      results.push({ freightBill: fb, podReceived: true });
      continue;
    }
    if (store.has(`podReminder|${fb}|${today}`)) continue;
    const dispatchInfo = await carrierDispatchInfo(accessToken, first, fb, readPdfText, getAmeriLoads);
    if (!dispatchInfo) continue;
    const sent = messages.filter(message => mine(message) && getMessageText(message.payload || {}).includes(AMERI_POD_MARK)).length;
    if (!podReminderDue({ deliveryDay: dispatchInfo.deliveryDay, sent, now })) continue;
    const recipients = dispatchRecipients({ to: header(first, 'To'), cc: header(first, 'Cc'), from: header(first, 'From') }, myEmail, LANDSTAR_CC);
    if (!recipients.to.length) continue;
    const slot = Array.from({ length: POD_DRAFTS_FIRST }, (_, index) => `podDraft|${index + 1}`).find(key => !store.has(key));
    const result = { freightBill: fb, to: recipients.to, drafted: Boolean(slot), reminder: sent + 1 };
    if (!dryRun) {
      const raw = Buffer.from(buildReplyMessage({
        to: recipients.to, cc: recipients.cc, subject: header(first, 'Subject'),
        inReplyTo: header(first, 'Message-ID'), references: header(first, 'References'), text: buildPodReminder(fb)
      }), 'utf8').toString('base64url');
      if (slot) {
        await gmailJson(accessToken, `${GMAIL}/drafts`, { method: 'POST', body: JSON.stringify({ message: { raw, threadId: thread.id } }) });
        store.add(slot);
      } else {
        await gmailJson(accessToken, `${GMAIL}/messages/send`, { method: 'POST', body: JSON.stringify({ raw, threadId: thread.id }) });
      }
      store.add(`podReminder|${fb}|${today}`);
    }
    results.push(result);
  }
  return results;
}

// ---------- Hourly "please accept the load tender" (Daniel 2026-12-17, api/_lib/tenderReminders.js) ----------
// Landstar's "Load Tender <freight bill>" emails of the last 3 days (the newest per freight bill). Confirmed,
// and never reminded again, when the carrier wrote after the tender (on it or in any other email), or the
// store says Landstar shows it accepted (`tenderAccepted|<freight bill>`, set by a Landstar check).
// store: { has, add } (the AMERI dispatch store). readPdfText(buffer) -> text (the pickup day).
const DAY_MS = 86400000;
export const TENDER_QUERY = `from:landstarmail.com subject:"Load Tender" newer_than:3d`;
const tenderPickup = new Map();
// waiting: an array that gets the freight bills still waiting on the carrier (the helper bot looks them up in MercuryGate).
export async function runTenderReminders({ store, readPdfText, now = Date.now(), dryRun = false, waiting = [] }, { connectGmail = connect } = {}) {
  const { accessToken, myEmail } = await connectGmail();
  const list = await gmailJson(accessToken, `${GMAIL}/threads?q=${encodeURIComponent(TENDER_QUERY)}&maxResults=20`);
  const results = [];
  const seen = new Set();
  for (const { id } of list.threads || []) {
    const thread = await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(id)}?format=metadata`
      + '&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject&metadataHeaders=Message-ID&metadataHeaders=References');
    const messages = (thread.messages || []).sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
    const first = messages[0];
    const dispatch = parseDispatchSubject(header(first, 'Subject'));
    if (!first || !dispatch?.tender || !/@landstarmail\.com$/i.test(emailOf(header(first, 'From')))) continue;
    const fb = dispatch.freightBill;
    // Threads come newest first: a revised tender replaces the earlier one for the same freight bill.
    if (seen.has(fb)) continue;
    seen.add(fb);
    const tenderAt = Number(first.internalDate);
    if (tenderAt < TENDER_REMINDERS_FROM || store.has(`tenderDone|${fb}`)) continue;
    if (store.has(`tenderAccepted|${fb}`)) { store.add(`tenderDone|${fb}`); results.push({ freightBill: fb, accepted: 'landstar' }); continue; }
    const mine = message => emailOf(header(message, 'From')) === myEmail;
    const recipients = dispatchRecipients({ to: header(first, 'To'), cc: header(first, 'Cc'), from: header(first, 'From') }, myEmail, LANDSTAR_CC);
    if (!recipients.to.length) continue;
    const carrierWrote = messages.some(message => Number(message.internalDate) > tenderAt && !mine(message)
      && !/@landstarmail\.com$/i.test(emailOf(header(message, 'From'))));
    if (carrierWrote) { store.add(`tenderDone|${fb}`); results.push({ freightBill: fb, accepted: 'reply' }); continue; }
    const lastAt = Math.max(0, ...messages.filter(mine).map(message => Number(message.internalDate) || 0));
    if (!tenderPickup.has(fb)) {
      let pickupDay = null;
      try {
        const full = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(first.id)}?format=full`);
        const parts = [];
        const walk = part => { if (part) { parts.push(part); (part.parts || []).forEach(walk); } };
        walk(full.payload);
        const pdf = parts.find(part => part.body?.attachmentId && /\.pdf$/i.test(part.filename || ''));
        if (pdf) {
          const file = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(first.id)}/attachments/${encodeURIComponent(pdf.body.attachmentId)}`);
          pickupDay = dayStart(parseDispatchPdf(await readPdfText(Buffer.from(String(file.data || ''), 'base64url'))).pickupDate);
        }
      } catch { pickupDay = null; }
      tenderPickup.set(fb, pickupDay);
    }
    const pickupDay = tenderPickup.get(fb);
    if (now < (pickupDay ?? tenderAt + DAY_MS) + DAY_MS) waiting.push(fb);
    if (!tenderReminderDue({ tenderAt, lastAt, pickupDay, now })) continue;
    // Any email from the carrier since the tender counts as their answer (AF Transport's "Yes, I got it"
    // came on the load-question email, 12/17). Asked only when a reminder is due, so it costs one search an hour.
    const carrierQuery = `from:(${recipients.to.map(emailOf).join(' OR ')}) after:${Math.floor(tenderAt / 1000)}`;
    const answered = await gmailJson(accessToken, `${GMAIL}/messages?q=${encodeURIComponent(carrierQuery)}&maxResults=1`);
    if ((answered.messages || []).length) { store.add(`tenderDone|${fb}`); results.push({ freightBill: fb, accepted: 'email' }); continue; }
    const sent = messages.filter(mine).length;
    const slot = Array.from({ length: TENDER_DRAFTS_FIRST }, (_, index) => `tenderDraft|${index + 1}`).find(key => !store.has(key));
    const result = { freightBill: fb, to: recipients.to, drafted: Boolean(slot), reminder: sent + 1 };
    if (!dryRun) {
      const raw = Buffer.from(buildReplyMessage({
        to: recipients.to, cc: recipients.cc, subject: header(first, 'Subject'),
        inReplyTo: header(first, 'Message-ID'), references: header(first, 'References'), text: buildTenderReminder(fb)
      }), 'utf8').toString('base64url');
      if (slot) {
        await gmailJson(accessToken, `${GMAIL}/drafts`, { method: 'POST', body: JSON.stringify({ message: { raw, threadId: thread.id } }) });
        store.add(slot);
      } else {
        await gmailJson(accessToken, `${GMAIL}/messages/send`, { method: 'POST', body: JSON.stringify({ raw, threadId: thread.id }) });
      }
    }
    results.push(result);
  }
  return results;
}

// Para rate confirmations waiting for Daniel's Accept (12/16, his video): Para's "Rate Confirmation for order: <order>" emails
// from the last 3 days, with the order #, the form link (services.goptls.com/dp/dpeforms?eN=...) and whether the thread already
// says "has been Accepted". -> { status, body: { items: [{ order, url, threadId, at, accepted, confirmation }] } }
export const PARA_RATECON_QUERY = 'newer_than:3d subject:("Rate Confirmation for order")';
// Para's form, and AMERI's (12/17: same McLeod eForm on Ameri-Co's own address).
const PARA_FORM_LINK = /https:\/\/(?:services\.goptls\.com|tms-aioe\.loadtracking\.com:5690)\/dp\/dpeforms\?eN=[A-Za-z0-9]{4,64}/;
export function paraRateConFromThread(thread) {
  const messages = [...(thread?.messages || [])].sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
  const first = messages[0];
  if (!first) return null;
  const headerOf = (message, name) => (message.payload?.headers || []).find(item => item.name.toLowerCase() === name.toLowerCase())?.value || '';
  const order = headerOf(first, 'Subject').match(/Rate Confirmation for order:?\s*(\d{7})/i)?.[1];
  if (!order) return null;
  const textOf = message => {
    const texts = [];
    const walk = part => {
      if (!part) return;
      if (part.body?.data && /^text\//i.test(part.mimeType || '')) texts.push(Buffer.from(part.body.data, 'base64url').toString('utf8'));
      (part.parts || []).forEach(walk);
    };
    walk(message.payload);
    return texts.join('\n').replace(/&amp;/g, '&');
  };
  const all = messages.map(textOf).join('\n');
  // The newest link and its email's time (12/17: a link sent again in the same conversation replaces the old, expired one).
  const linked = [...messages].reverse().find(message => PARA_FORM_LINK.test(textOf(message)));
  const url = linked ? textOf(linked).match(PARA_FORM_LINK)[0] : '';
  const confirmation = all.match(/has been Accepted[\s\S]{0,80}?Confirmation Number:?\s*(\d+)/i)?.[1] || '';
  return { order, url, threadId: thread.id, at: new Date(Number((linked || first).internalDate) || 0).toISOString(), accepted: /has been Accepted/i.test(all), confirmation };
}
// ---------- AMERI tenders (Daniel 2026-12-17) ----------
// Ameri-Co's "Rate Confirmation for order: <order> ... has been Accepted" emails (the PDF is on them) of the last
// 2 days. The TMS adds an order no AMERI account has yet as a Needs capacity load (src/app/ameriTenders.js); the
// PDF itself comes with the 'rateConPdf' action.
export const AMERI_RATECON_QUERY = 'newer_than:2d from:mineralstech.com subject:("Rate Confirmation for order") "has been Accepted" has:attachment filename:pdf';
export function ameriRateConFromMessage(message) {
  const subject = header(message, 'Subject');
  const order = (subject.match(/Rate Confirmation for order:?\s*(\d{6,8})\b/i) || [])[1];
  if (!order || /^(re|fwd?):/i.test(subject.trim())) return null;
  if (!/@mineralstech\.com/i.test(header(message, 'From'))) return null;
  return { orderNumber: order, messageId: message.id, acceptedAt: Number(message.internalDate) || 0 };
}
// ---------- Traffic Tech loads (Daniel 2026-12-17) ----------
// Justin Mesch at Traffic Tech emails each load as two pasted pictures (the stops, the commodity line) with the rate as the
// whole subject ("$4200"). The TMS on the bot computer reads the pictures (src/app/trafficTech.js) and adds the load.
export const TRAFFIC_QUERY = 'from:traffictech.com newer_than:2d';
export function trafficLoadFromMessage(message) {
  const header = name => (message?.payload?.headers || []).find(item => item.name.toLowerCase() === name.toLowerCase())?.value || '';
  const subject = header('Subject').trim();
  // A reply in the conversation ("RE: $4200") is not a new load.
  if (/^(re|fw|fwd)\s*:/i.test(subject)) return null;
  const amount = subject.match(/\$\s*([\d,]+(?:\.\d{1,2})?)/);
  const rate = amount ? Number(amount[1].replace(/,/g, '')) : 0;
  if (!(rate > 0)) return null;
  const parts = [];
  const walk = part => { if (part) { parts.push(part); (part.parts || []).forEach(walk); } };
  walk(message.payload);
  // The pasted pictures, not the small signature logos.
  const images = parts.filter(part => /^image\//i.test(part.mimeType || '') && part.body?.attachmentId && Number(part.body.size || 0) > 8000)
    .map(part => ({ attachmentId: part.body.attachmentId, mediaType: part.mimeType, size: Number(part.body.size || 0) }));
  if (!images.length) return null;
  return { messageId: message.id, threadId: message.threadId, subject, rate, at: Number(message.internalDate) || 0, images };
}
async function listTrafficTechLoads() {
  const { accessToken } = await connect();
  const list = await gmailJson(accessToken, `${GMAIL}/messages?q=${encodeURIComponent(TRAFFIC_QUERY)}&maxResults=30`);
  const items = [];
  for (const { id } of list.messages || []) {
    const message = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(id)}?format=full`);
    const item = trafficLoadFromMessage(message);
    if (item) items.push(item);
  }
  return { status: 200, body: { items } };
}
async function trafficTechImages({ messageId } = {}) {
  if (!/^[A-Za-z0-9]{6,40}$/.test(String(messageId || ''))) return { status: 400, body: { error: 'A Traffic Tech email id is needed.' } };
  const { accessToken } = await connect();
  const message = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(messageId)}?format=full`);
  const item = trafficLoadFromMessage(message);
  if (!item) return { status: 404, body: { error: 'That email has no Traffic Tech load (rate in the subject and pictures).' } };
  const images = [];
  for (const image of item.images.slice(0, 4)) {
    const attachment = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(image.attachmentId)}`);
    images.push({ mediaType: image.mediaType, data: Buffer.from(String(attachment.data || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('base64') });
  }
  return { status: 200, body: { ...item, images } };
}

async function listAmeriRateCons() {
  const { accessToken } = await connect();
  const list = await gmailJson(accessToken, `${GMAIL}/messages?q=${encodeURIComponent(AMERI_RATECON_QUERY)}&maxResults=30`);
  const items = [];
  for (const { id } of list.messages || []) {
    const message = await gmailJson(accessToken, `${GMAIL}/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From`);
    const item = ameriRateConFromMessage(message);
    if (item && !items.some(other => other.orderNumber === item.orderNumber)) items.push(item);
  }
  return { status: 200, body: { items } };
}

async function listParaRateCons() {
  const { accessToken } = await connect();
  const list = await gmailJson(accessToken, `${GMAIL}/threads?q=${encodeURIComponent(PARA_RATECON_QUERY)}&maxResults=30`);
  const items = [];
  for (const { id } of list.threads || []) {
    const thread = await gmailJson(accessToken, `${GMAIL}/threads/${encodeURIComponent(id)}?format=full`);
    const item = paraRateConFromThread(thread);
    if (item) items.push(item);
  }
  return { status: 200, body: { items } };
}
