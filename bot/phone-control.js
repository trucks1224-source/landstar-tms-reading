// Turn the bots on or off from the phone (Daniel 2026-11-28). The TMS website (Daniel's sign-in)
// saves { enabled, at } in team_data under 'botControl'; the TMS server on this computer
// (vite.config.js) checks it every 30 seconds with the service key, flips bot/local-bot-control.json
// (the watchdog then starts or pauses the bots) and saves what this computer is doing under
// 'botState', so the phone shows the real state. The bots sign in to Landstar by themselves with
// their saved sign-ins.
const fs = require('fs');
const path = require('path');

const APPLIED_FILE = process.env.PHONE_CONTROL_APPLIED_FILE || path.join(__dirname, 'phone-control-applied.json');
const CHECK_EVERY_MS = 30 * 1000;
const CALL_OFFERS_FILE = process.env.CALL_OFFERS_FILE || path.join(__dirname, 'call-offers.json');

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };

// Teammates' chat offers and the chat's replies -> table chat_offers, where each agent's TMS reads only
// their own (Daniel 2026-12-14). Only rows that changed are sent; rows older than 3 days are deleted hourly.
const publishedOffers = new Map();
let lastOfferCleanup = 0;
async function publishTeammateOffers({ supabaseUrl, headers, fetchImpl, now, items }) {
  const rows = require('./chat-outbox').teammateOfferRows(items);
  const changed = rows.filter(row => publishedOffers.get(row.key) !== JSON.stringify(row.item));
  const base = `${supabaseUrl.replace(/\/$/, '')}/rest/v1/chat_offers`;
  if (changed.length) {
    const response = await fetchImpl(`${base}?on_conflict=key`, {
      method: 'POST', headers: { ...headers, Prefer: 'resolution=merge-duplicates' },
      body: JSON.stringify(changed.map(row => ({ ...row, updated_at: new Date(now).toISOString() }))), signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error(`chat_offers ${response.status}`);
    for (const row of changed) publishedOffers.set(row.key, JSON.stringify(row.item));
  }
  if (now - lastOfferCleanup > 60 * 60 * 1000) {
    lastOfferCleanup = now;
    await fetchImpl(`${base}?at=lt.${encodeURIComponent(new Date(now - 3 * 24 * 60 * 60 * 1000).toISOString())}`, { method: 'DELETE', headers, signal: AbortSignal.timeout(10000) }).catch(() => null);
  }
  return changed.length;
}

// The switch from the phone -> what to do here: true / false to set the bots, null to leave them.
// Only a newer press than the last one applied counts, so pausing here by hand is not undone.
function decide(remote, lastAppliedAt) {
  const enabled = remote?.enabled;
  const at = Number(remote?.at) || 0;
  if (typeof enabled !== 'boolean' || !at || at <= (Number(lastAppliedAt) || 0)) return null;
  return enabled;
}

async function checkPhoneControl({ supabaseUrl, serviceKey, readBotControl, writeBotControl, botsUp = () => null, fetchImpl = fetch, now = Date.now(), log = () => {} }) {
  if (!supabaseUrl || !serviceKey) return { skipped: 'no Supabase service key' };
  const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' };
  const base = `${supabaseUrl.replace(/\/$/, '')}/rest/v1/team_data`;
  const response = await fetchImpl(`${base}?key=in.(botControl,chatOutbox)&select=key,value`, { headers, signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`team_data ${response.status}`);
  const rows = await response.json();
  const valueOf = key => { try { return JSON.parse((rows || []).find(row => row.key === key)?.value || 'null'); } catch { return null; } };
  const remote = valueOf('botControl');
  // Driver offers sent from the phone (TMS website): handed to the chat bot's outbox here (each key
  // once), and their state goes back to the phone under 'chatOutboxState'.
  const phoneMessages = Array.isArray(valueOf('chatOutbox')) ? valueOf('chatOutbox') : [];
  let outboxState = null;
  if (phoneMessages.length) {
    const outbox = require('./chat-outbox');
    for (const message of phoneMessages) {
      // Only offers from the last day (review 2026-11-30): the outbox forgets sent offers after 3
      // days, and the phone keeps its last 30, so an old offer was posted in the chat again.
      if (!(Number(message?.at) > now - 24 * 60 * 60 * 1000)) continue;
      try {
        const { queued } = outbox.addToOutbox(message, now);
        if (queued) log(`Phone offer queued for the chat: ${message.text}`);
      } catch (error) {
        log(`Phone offer refused: ${error.message}`);
      }
    }
    const keys = new Set(phoneMessages.map(message => message.key));
    outboxState = Object.fromEntries(outbox.listOutbox(now).filter(item => keys.has(item.key)).map(item => [item.key, item.state === 'check' && item.detail === 'Sending...' ? 'queued' : item.state]));
  }
  const applied = readJson(APPLIED_FILE, {});
  const decision = decide(remote, applied.at);
  if (decision !== null) {
    writeBotControl(decision);
    fs.writeFileSync(APPLIED_FILE, JSON.stringify({ at: Number(remote.at), enabled: decision, appliedAt: now }));
    log(`Phone switch: bots turned ${decision ? 'ON' : 'OFF'}.`);
  }
  // Calls with a driver offer Daniel has not looked at yet -> bot/call-offers.json for the alert email.
  try {
    const since = new Date(now - 24 * 60 * 60 * 1000).toISOString();
    const callsResponse = await fetchImpl(`${supabaseUrl.replace(/\/$/, '')}/rest/v1/call_leads?select=call_sid,from_number,driver_name,truck,offers,summary,call_type,urgent,issue,known_load&status=eq.done&seen=eq.false&created_at=gte.${encodeURIComponent(since)}`, { headers, signal: AbortSignal.timeout(10000) });
    if (callsResponse.ok) {
      // Calls Daniel must hear about: an offer on a load, or a problem on a load (bot/alerts.js).
      const calls = (await callsResponse.json()).filter(call => (Array.isArray(call.offers) && call.offers.some(offer => offer.loadId)) || call.issue?.kind);
      fs.writeFileSync(CALL_OFFERS_FILE, JSON.stringify({ at: now, calls: calls.map(call => ({
        callSid: call.call_sid, from: call.from_number, driverName: call.driver_name, truck: call.truck,
        offers: (call.offers || []).filter(offer => offer.loadId), summary: call.summary,
        issue: call.issue?.kind ? call.issue : null, urgent: Boolean(call.urgent), knownLoad: call.known_load?.loadId ? call.known_load : null
      })) }));
    }
  } catch (error) {
    log(`Call offers check failed: ${error.message}`);
  }
  const state = { enabled: readBotControl(), botsUp: botsUp(), at: now };
  const rowsToSave = [{ key: 'botState', value: JSON.stringify(state), updated_at: new Date(now).toISOString() }];
  if (outboxState) rowsToSave.push({ key: 'chatOutboxState', value: JSON.stringify(outboxState), updated_at: new Date(now).toISOString() });
  await fetchImpl(`${base}?on_conflict=key`, {
    method: 'POST',
    headers: { ...headers, Prefer: 'resolution=merge-duplicates' },
    body: JSON.stringify(rowsToSave),
    signal: AbortSignal.timeout(10000)
  });
  try {
    const sent = await publishTeammateOffers({ supabaseUrl, headers, fetchImpl, now, items: require('./chat-outbox').listOutbox(now) });
    if (sent) log(`Teammates' chat offers copied to their TMS: ${sent}.`);
  } catch (error) {
    log(`Teammates' chat offers not copied: ${error.message}`);
  }
  return { decision, state };
}

module.exports = { decide, checkPhoneControl, publishTeammateOffers, CHECK_EVERY_MS };
