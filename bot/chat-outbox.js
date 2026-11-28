// Messages the chat bot posts in a watched Google Chat (Daniel 2026-11-28: driver offers go to the
// customer's chat by themselves). The TMS saves one file per message (POST /api/chat-outbox); the
// chat bot posts it in the chat of that kind (rxo = LANDJA18, para = the Para group), checks it shows
// up, and marks it sent. A message is never sent twice: one that could not be confirmed is marked
// "check the chat" and left for Daniel. Tested in chat-outbox.test.js.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const OUTBOX_DIR = process.env.CHAT_OUTBOX_DIR || path.join(__dirname, 'chat-outbox');
const KINDS = new Set(['rxo', 'para', 'team']);
const NAME = /^out-\d{13}-[a-f0-9]{8}\.json$/;
const KEEP_MS = 3 * 24 * 60 * 60 * 1000;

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
function addToOutbox({ kind, text, key }, now = Date.now(), folder = OUTBOX_DIR) {
  const cleanKind = String(kind || '');
  const cleanText = String(text || '').trim().slice(0, 1000);
  const cleanKey = String(key || '').slice(0, 200);
  if (!KINDS.has(cleanKind)) throw new Error('Unknown chat');
  if (!cleanText) throw new Error('Empty message');
  if (!cleanKey) throw new Error('Missing message key');
  const existing = listOutbox(now, folder).find(item => item.key === cleanKey);
  if (existing) return { queued: false, item: existing };
  fs.mkdirSync(folder, { recursive: true });
  const name = `out-${now}-${crypto.createHash('sha1').update(cleanKey).digest('hex').slice(0, 8)}.json`;
  const item = { kind: cleanKind, text: cleanText, key: cleanKey, state: 'queued', at: now };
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

module.exports = { OUTBOX_DIR, listOutbox, addToOutbox, markOutbox };
