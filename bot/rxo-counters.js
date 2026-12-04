// 💬 RXO offer counters (Daniel 2026-12-04). Run by the email bot every 2 minutes:
//   1. Gmail: "Offer on Order <#> has been Countered" emails (forwarded by Dashawn from Outlook).
//   2. Who offered on that order in the TMS (src/lib/rxoCounters.js).
//   3. A teammate's offer (Ivan / SNB): the counter is emailed to them. Daniel's own: nothing to send.
//   4. Saved in bot/rxo-counters.json; the status server hands it to the TMS, which puts the counter
//      on the load card (offer.counter) and shows a notice. A shared load (SNB) syncs to Ivan's TMS.
const fs = require('fs');
const path = require('path');

const FILE = process.env.RXO_COUNTERS_FILE || path.join(__dirname, 'rxo-counters.json');
const KEEP = 100;

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
function readCounters(file = FILE) {
  const data = readJson(file, null);
  return { seen: data?.seen || {}, counters: Array.isArray(data?.counters) ? data.counters : [] };
}
function writeCounters(data, file = FILE) {
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(data, null, 2));
  fs.renameSync(temp, file);
}

// deps: { gmail (handleParamountEmail), lib (src/lib/rxoCounters.js), readMap () -> workspace map,
// ownerId, log, file, now }. Returns a one-line summary or ''.
async function checkRxoCounters({ gmail, lib, readMap, ownerId, log = () => {}, file = FILE, now = Date.now() }) {
  const listed = await gmail({ action: 'rxoCounters' });
  if (listed.status !== 200) throw new Error(listed.body?.error || `Gmail answered ${listed.status}`);
  const data = readCounters(file);
  const fresh = (listed.body?.messages || []).filter(message => message?.id && !data.seen[message.id])
    .sort((a, b) => a.at - b.at);
  if (!fresh.length) return '';
  const map = await readMap();
  const lines = [];
  for (const message of fresh) {
    const parsed = lib.parseRxoCounterEmail(message.subject, message.text);
    data.seen[message.id] = now;
    if (!parsed) continue;
    const matches = lib.findCounterOffers(map, parsed.orderId, { ownerId });
    const record = {
      messageId: message.id, at: message.at || now, orderId: parsed.orderId, counter: parsed.counter,
      salesRep: parsed.salesRep, carrierCode: parsed.carrierCode,
      offers: matches.map(({ customer, offerRate, teammate, who }) => ({ customer, offerRate, teammate, who })),
      forwardedTo: [], problems: []
    };
    for (const match of matches.filter(item => item.teammate)) {
      if (!match.email) { record.problems.push(`${match.who}: no email on file`); continue; }
      const mail = lib.buildCounterForward(parsed, match, message.text);
      try {
        const sent = await gmail({ action: 'rxoCounterForward', to: match.email, subject: mail.subject, text: mail.text });
        if (sent.status === 200) record.forwardedTo.push(match.email);
        else record.problems.push(`${match.email}: ${sent.body?.error || sent.status}`);
      } catch (error) {
        record.problems.push(`${match.email}: ${error.message}`);
      }
    }
    data.counters.push(record);
    const who = matches.length ? matches.map(item => `${item.who} (${item.customer}, offered $${item.offerRate})`).join(' + ') : 'nobody in the TMS (stays with Daniel)';
    lines.push(`RXO counter on order ${parsed.orderId}: $${parsed.counter} -> ${who}${record.forwardedTo.length ? `; emailed ${record.forwardedTo.join(', ')}` : ''}${record.problems.length ? `; ! ${record.problems.join('; ')}` : ''}`);
  }
  data.counters = data.counters.slice(-KEEP);
  const seenIds = Object.entries(data.seen).sort((a, b) => b[1] - a[1]).slice(0, 500);
  data.seen = Object.fromEntries(seenIds);
  writeCounters(data, file);
  lines.forEach(line => log(line));
  return lines.length ? `${lines.length} RXO counter(s) routed.` : '';
}

module.exports = { checkRxoCounters, readCounters, FILE };
