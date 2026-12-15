// Messages the chat bot posts in a watched Google Chat (Daniel 2026-11-28: driver offers go to the
// customer's chat by themselves). The TMS saves one file per message (POST /api/chat-outbox); the
// chat bot posts it in the chat of that kind (rxo = LANDJA18, para = the Para group), checks it shows
// up, and marks it sent. A message is never sent twice: one that could not be confirmed is marked
// "check the chat" and left for Daniel. Tested in chat-outbox.test.js.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const OUTBOX_DIR = process.env.CHAT_OUTBOX_DIR || path.join(__dirname, 'chat-outbox');
// ch: Josh's Hangout (Ivan's and Daniel's CH 593772 offers, src/lib/offers.js offerChatKind).
const KINDS = new Set(['rxo', 'para', 'team', 'ch']);
const NAME = /^out-\d{13}-[a-f0-9]{8}\.json$/;
const KEEP_MS = 3 * 24 * 60 * 60 * 1000;
// The same text to the same chat within this time is one message (a second click, a retry).
const SAME_TEXT_WINDOW_MS = 10 * 60 * 1000;

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
const writeJson = (file, value) => {
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2));
  fs.renameSync(temp, file);
};

function listOutbox(now = Date.now(), folder = OUTBOX_DIR) {
  let names = [];
  try { names = fs.readdirSync(folder).filter(name => NAME.test(name)).sort(); } catch { return []; }
  const items = [];
  for (const name of names) {
    const item = readJson(path.join(folder, name), null);
    if (!item) continue;
    if (item.state !== 'queued' && now - Number(item.doneAt || item.at) > KEEP_MS) {
      try { fs.unlinkSync(path.join(folder, name)); } catch { /* next time */ }
      continue;
    }
    items.push({ name, ...item });
  }
  return items;
}

// { kind, text, key } -> the saved item. The same key (one offer) is only queued once.
// The load number an offer is about ("Offer on load #24950817 ..."), to find the chat's replies to it.
function offerLoadId(text) {
  return String(text || '').match(/load\s*#?\s*(\d{5,12})/i)?.[1] || '';
}

// manual: an offer Daniel made in the chat himself, written down in the TMS (Daniel 2026-12-14: "put a little
// section where we can put in the offers manually"); it is never posted, only watched for replies.
// Who sent an offer (Daniel 2026-12-14: "every offer goes to the agent that put the offer in. I only want to see
// my offers but I want my teammates to see their offers as well and their TMS"): the sender's user id in `by`.
// Older offers without it: a teammate's text starts "SNB (Ivan Lopez): ...", Daniel's does not.
const TMS_OWNER_ID = '1ad2f272-4490-4fe8-9c7d-bd692e107f8a'; // src/lib/teamAdmin.js
const TEAMMATE_TEXT = /^[A-Z]{2,4}(?:\s*\([^)]{1,40}\))?:\s/;
const cleanUserId = value => (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || '').trim()) ? String(value).trim().toLowerCase() : '');
// -> the sender's user id; '' for an older teammate offer whose sender is not known.
function offerOwnerId(item) {
  return cleanUserId(item?.by) || (TEAMMATE_TEXT.test(String(item?.text || '')) ? '' : TMS_OWNER_ID);
}
// A teammate's offers, as rows for the chat_offers table (each agent reads only their own rows).
function teammateOfferRows(items) {
  return (items || []).filter(item => item.kind !== 'team').flatMap(item => {
    const userId = offerOwnerId(item);
    if (!userId || userId === TMS_OWNER_ID) return [];
    const { name, by, ...rest } = item;
    return [{ key: String(item.key), user_id: userId, at: new Date(Number(item.at) || 0).toISOString(), item: rest }];
  });
}

function addToOutbox({ kind, text, key, manual = false, loadId = '', by = '' }, now = Date.now(), folder = OUTBOX_DIR) {
  const cleanKind = String(kind || '');
  const cleanText = String(text || '').trim().slice(0, 1000);
  const cleanKey = String(key || '').slice(0, 200);
  if (!KINDS.has(cleanKind)) throw new Error('Unknown chat');
  if (!cleanText) throw new Error('Empty message');
  if (!cleanKey) throw new Error('Missing message key');
  const items = listOutbox(now, folder);
  const existing = items.find(item => item.key === cleanKey);
  if (existing) return { queued: false, item: existing };
  fs.mkdirSync(folder, { recursive: true });
  const name = `out-${now}-${crypto.createHash('sha1').update(cleanKey).digest('hex').slice(0, 8)}.json`;
  const id = String(loadId || '').replace(/\D/g, '').slice(0, 12) || offerLoadId(cleanText);
  const sender = cleanUserId(by);
  // The same words to the same chat a moment ago, under another key (Daniel 2026-12-15: Ivan's offer on
  // load 32324375 went into LANDJA18 twice, at 8:02:59 and 8:03:23, from two clicks): not posted again.
  // It is written down as sent, so the offer on the load shows "sent" instead of waiting forever.
  const twin = !manual && items.find(item => !item.duplicateOf && item.kind === cleanKind && item.text === cleanText && item.state !== 'manual'
    && item.state !== 'failed' && now - Number(item.at) < SAME_TEXT_WINDOW_MS);
  if (twin) {
    const item = { kind: cleanKind, text: cleanText, key: cleanKey, state: 'sent', at: now, doneAt: now, duplicateOf: twin.key,
      detail: `Same message already ${twin.state === 'sent' ? 'went' : 'going'} to the chat at ${new Date(Number(twin.at)).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}; not posted again.`,
      ...(id ? { loadId: id } : {}), ...(sender ? { by: sender } : {}) };
    writeJson(path.join(folder, name), item);
    return { queued: false, duplicate: true, item: { name, ...item } };
  }
  const item = { kind: cleanKind, text: cleanText, key: cleanKey, state: manual ? 'manual' : 'queued', at: now, ...(id ? { loadId: id } : {}), ...(manual ? { doneAt: now } : {}), ...(sender ? { by: sender } : {}) };
  writeJson(path.join(folder, name), item);
  return { queued: true, item: { name, ...item } };
}

// state: 'sent' | 'check' (posted but not confirmed: never resent) | 'failed' (not posted).
function markOutbox(name, state, detail = '', now = Date.now(), folder = OUTBOX_DIR) {
  if (!NAME.test(String(name || ''))) throw new Error('Unknown outbox message');
  const file = path.join(folder, name);
  const item = readJson(file, null);
  if (!item) return false;
  writeJson(file, { ...item, state, detail: String(detail || '').slice(0, 300), doneAt: now });
  return true;
}

// The chat's answers to an offer (Daniel 2026-12-14: "read the replies that we get back from the chat with the
// offers and put it somewhere in my TMS"), read by the chat bot: [{ key, text, from }]. Each answer once; the
// newest 20 are kept. Returns how many were new.
function addReplies(name, replies, now = Date.now(), folder = OUTBOX_DIR) {
  if (!NAME.test(String(name || ''))) throw new Error('Unknown outbox message');
  const file = path.join(folder, name);
  const item = readJson(file, null);
  if (!item) return 0;
  const known = new Set((item.replies || []).map(reply => reply.key));
  const fresh = (replies || [])
    .map(reply => ({ key: String(reply?.key || '').slice(0, 120), text: String(reply?.text || '').trim().slice(0, 600), from: String(reply?.from || '').trim().slice(0, 80) }))
    .filter(reply => reply.key && reply.text && !known.has(reply.key) && known.add(reply.key))
    .map(reply => ({ ...reply, at: now }));
  if (!fresh.length) return 0;
  writeJson(file, { ...item, replies: [...(item.replies || []), ...fresh].slice(-20) });
  return fresh.length;
}

module.exports = { OUTBOX_DIR, TMS_OWNER_ID, listOutbox, addToOutbox, markOutbox, addReplies, offerLoadId, offerOwnerId, teammateOfferRows };
