// RXO offer counters (Daniel 2026-12-04). Offers go into LANDJA18 from the TMS load card (Daniel's
// own, or a teammate's relayed through Daniel's chat account). RXO answers with a Freight Optimizer
// email, "Offer on Order 24894478 has been Countered", that only has the order #, the sales rep,
// carrier code LANDJA18 and the "Customer Counter" amount. Dashawn forwards those emails to
// Daniel's Gmail (Outlook rule); the email bot (bot/rxo-counters.js) reads them, finds who offered
// on that order in the TMS, and the counter goes to that person: Daniel sees it on his load card,
// a teammate gets the email forwarded and sees it on the shared load.
// Tested in rxoCounters.test.js.

// Ivan's work email (the same address api/_lib/gmailThread.js copies on SNB loads).
export const IVAN_COUNTER_EMAIL = 'ivan.lopez@landstarmail.com';
const SNB_KEY = 'RXO2429200SNB';
const accountKey = name => String(name || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

const toText = value => String(value || '')
  .replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<(br|\/p|\/div|\/tr|\/td|\/th|\/h\d)[^>]*>/gi, '\n')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&#36;/g, '$')
  .replace(/[ \t]+/g, ' ');

const money = value => {
  const amount = Number(String(value || '').replace(/[$,\s]/g, ''));
  return Number.isFinite(amount) && amount > 0 ? amount : 0;
};

// Subject (a forward adds "FW:" / "Fwd:") and body -> { orderId, counter, salesRep, carrierCode },
// or null when it is not an RXO counter email.
export function parseRxoCounterEmail(subject, body) {
  const text = toText(body);
  const all = `${subject || ''}\n${text}`;
  const order = all.match(/Offer on Order\s*#?\s*(\d{6,12})\s+has been Countered/i);
  if (!order) return null;
  const counter = text.match(/Customer\s+Counter\s*:?\s*\$?\s*([\d,]+(?:\.\d{1,2})?)/i);
  const rep = text.match(/Sales\s+Rep\s*:?\s*\n?\s*([A-Za-z][A-Za-z .'-]{1,40}?)\s*(?:\n|$|Offer Details|Carrier)/i);
  const code = text.match(/Carrier\s+Code\s*:?\s*\n?\s*([A-Z0-9]{3,12})\b/i);
  return {
    orderId: order[1],
    counter: counter ? money(counter[1]) : 0,
    salesRep: rep ? rep[1].trim() : '',
    carrierCode: code ? code[1].toUpperCase() : ''
  };
}

// Who offered on an order: every load with that id that carries an offer.
// map = the TMS workspace (Daniel's loads + shared customers). ownerId = Daniel's TMS user id.
// A teammate's offer: offer.by is someone else, or (offers saved before offer.by existed) it has
// the chat text, which only teammates' relayed offers store.
// -> [{ customer, loadId, offerRate, offerAt, teammate, email, who }]
export function findCounterOffers(map, orderId, { ownerId = '' } = {}) {
  const id = String(orderId || '');
  const out = [];
  for (const [customer, loads] of Object.entries(map || {})) {
    for (const load of Array.isArray(loads) ? loads : []) {
      if (String(load?.id) !== id || !load.offer) continue;
      const offer = load.offer;
      const teammate = offer.by?.userId ? offer.by.userId !== ownerId : Boolean(offer.text);
      const snb = accountKey(customer) === SNB_KEY;
      const label = String(offer.text || '').match(/^([^:]{2,60}):\s*Offer on/i)?.[1] || '';
      out.push({
        customer, loadId: id, offerRate: money(offer.rate), offerAt: Number(offer.at) || 0, teammate,
        email: teammate ? (snb ? IVAN_COUNTER_EMAIL : String(offer.by?.email || '')) : '',
        who: teammate ? (offer.by?.name || label || (snb ? 'SNB (Ivan Lopez)' : 'teammate')) : 'Daniel'
      });
    }
  }
  // The same RXO order can sit in Daniel's list and Ivan's SNB list: one entry per person.
  const seen = new Set();
  return out.sort((a, b) => b.offerAt - a.offerAt).filter(item => {
    const key = item.teammate ? `t|${item.email || item.who}` : 'daniel';
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const fmt = amount => (amount ? `$${Number(amount).toLocaleString('en-US', { maximumFractionDigits: 2 })}` : 'no amount');

// The email a teammate gets.
export function buildCounterForward(parsed, match, originalText) {
  const subject = `RXO countered your offer: Order ${parsed.orderId} – ${fmt(parsed.counter)}`;
  const lines = [
    `RXO countered the offer on order ${parsed.orderId}.`,
    '',
    `Your offer: ${fmt(match.offerRate)}`,
    `RXO counter: ${fmt(parsed.counter)}`,
    parsed.salesRep ? `Sales rep: ${parsed.salesRep}` : '',
    `Account: ${match.customer}`,
    '',
    'Answer in LANDJA18 or call the sales rep. (Forwarded by the TMS: the offer was yours.)',
    '',
    '----- RXO email -----',
    toText(originalText).replace(/\n{3,}/g, '\n\n').trim().slice(0, 4000)
  ];
  return { subject, text: lines.filter((line, index) => line !== '' || lines[index - 1] !== '').join('\n') };
}

// The bot's counter records (bot/rxo-counters.json) -> loads with offer.counter set, once each.
// -> { orders (same object when nothing changed), applied: [{ customer, id, record, offerRate, teammate, who }] }
export function applyCounters(map, records) {
  let orders = map;
  const applied = [];
  for (const record of Array.isArray(records) ? records : []) {
    for (const [customer, loads] of Object.entries(orders || {})) {
      if (!Array.isArray(loads) || !loads.some(load => String(load?.id) === String(record.orderId) && load.offer)) continue;
      const next = loads.map(load => {
        if (String(load?.id) !== String(record.orderId)) return load;
        const updated = counterOnLoad(load, record);
        if (updated !== load) {
          const found = (record.offers || []).find(item => item.customer === customer);
          applied.push({ customer, id: String(load.id), record, offerRate: money(load.offer.rate),
            teammate: found ? Boolean(found.teammate) : Boolean(load.offer.text), who: found?.who || '' });
        }
        return updated;
      });
      if (next.some((load, index) => load !== loads[index])) orders = { ...orders, [customer]: next };
    }
  }
  return { orders, applied };
}

// What the TMS puts on the load: offer.counter.
export function counterOnLoad(load, record) {
  if (!load?.offer || String(load.offer.counter?.messageId || '') === String(record.messageId)) return load;
  return {
    ...load,
    offer: {
      ...load.offer,
      counter: {
        amount: record.counter, salesRep: record.salesRep || '', at: record.at, messageId: record.messageId,
        ...(record.forwardedTo?.length ? { forwardedTo: record.forwardedTo } : {})
      }
    }
  };
}
