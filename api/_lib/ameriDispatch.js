// AMERI dispatch notice (Daniel 2026-12-09): once Landstar's dispatch email for an AMERI load goes
// out ("Landstar Carrier Rate Confirmation - <freight bill>" to a carrier, or "BCO Load Detail for
// load: - <freight bill>" to one of his owner-operator drivers), the TMS replies in that thread to the
// carrier / driver with the on-time fine, the "do not speak with facilities" rule and the POD ask.
// Only once per freight bill and recipients. The Gmail side is runAmeriDispatchNotices in gmailThread.js.

export const AMERI_DISPATCH_NOTICE = [
  '****WE CANNOT LOAD OR DELIVER EARLY OR THERE WILL BE A $500 FINE****',
  '',
  '***IF YOU DON’T MAKE ON TIME DELIVERY THERE WILL BE A $350 FINE***',
  '',
  '***DO NOT SPEAK DIRECTLY WITH FACILITIES:',
  '',
  'trucks1224@gmail.com 484-650-8300',
  '',
  'Please email copy of POD once load is completed.'
].join('\n');
export const AMERI_DISPATCH_MARK = '$350 FINE';

export const DISPATCH_QUERY = 'from:landstarmail.com (subject:"Carrier Rate Confirmation" OR subject:"BCO Load Detail for") newer_than:2d';

// "Landstar Carrier Rate Confirmation - 6684862", "Landstar Revised Carrier Rate Confirmation - 6684862",
// "BCO Load Detail for load: - 6790622".
export function parseDispatchSubject(subject) {
  const text = String(subject || '');
  if (/^\s*(re|fw|fwd)\s*:/i.test(text)) return null;
  const rateCon = text.match(/Carrier Rate Confirmation\s*-\s*(\d{5,})/i);
  if (rateCon) return { kind: 'carrier', freightBill: rateCon[1] };
  const bco = text.match(/BCO Load Detail for(?: load)?:?\s*-?\s*(\d{5,})/i);
  if (bco) return { kind: 'driver', freightBill: bco[1] };
  return null;
}

const squash = value => String(value || '').replace(/\s+/g, ' ').trim();

// The pickup (first stop) and the Landstar load number from the PDF text.
// Rate confirmation: "Stop #1 Pickup ... Target Window 12/10/2026 06:00 ... Location American Colloid
// Address 692 Us Hwy 212 W Address Colony, WY 82710". BCO detail: "Stop # 1 Pickup ... Target Time
// 12/09/2026 07:00 ... Company Alta ... City ST Zip Bartow, FL 33830-9003" and "Load Number: 193393946".
export function parseDispatchPdf(text) {
  const all = squash(text);
  const stopStart = all.search(/Stop\s*#\s*1\b/i);
  const stopEnd = all.search(/Stop\s*#\s*2\b/i);
  const stop = stopStart >= 0 ? all.slice(stopStart, stopEnd > stopStart ? stopEnd : undefined) : '';
  const date = stop.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  const place = stop.match(/(?:Address|City ST Zip)\s+([A-Za-z][A-Za-z .'-]*?),\s*([A-Z]{2})\s+\d{5}/);
  const company = stop.match(/(?:Location|Company)\s+(.+?)\s+Address\b/i);
  return {
    loadNumber: all.match(/Load Number:?\s*(\d{6,})/i)?.[1] || '',
    shipper: company ? company[1].trim() : '',
    city: place ? place[1].trim().toUpperCase() : '',
    state: place ? place[2] : '',
    pickupDate: date ? `${date[1].padStart(2, '0')}/${date[2].padStart(2, '0')}/${date[3]}` : ''
  };
}

// AMERICO's plants (American Colloid is part of Minerals Technologies).
const AMERI_SHIPPER = /american colloid|minerals tech|\bamcol\b|specialty minerals|\bameri/i;
const firstDay = text => String(text || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/);
const dayKey = match => (match ? `${match[1].padStart(2, '0')}/${match[2].padStart(2, '0')}/${match[3].length === 2 ? `20${match[3]}` : match[3]}` : '');
const cityKey = city => String(city || '').toUpperCase().replace(/[^A-Z]/g, '');

// Is this dispatch an AMERI load? ameriLoads: the AMERI loads in the TMS (shared_loads rows' data).
export function isAmeriDispatch(info, ameriLoads = []) {
  if (!info) return false;
  if (AMERI_SHIPPER.test(info.shipper || '')) return true;
  if (info.loadNumber && ameriLoads.some(load => String(load?.landstarLoadId || '') === info.loadNumber)) return true;
  if (!info.city || !info.pickupDate) return false;
  return ameriLoads.some(load => cityKey(load?.origCity) === cityKey(info.city)
    && String(load?.origSt || '').toUpperCase() === info.state
    && dayKey(firstDay(load?.pickupTime || load?.puDate)) === info.pickupDate);
}

const emailOf = address => (String(address || '').match(/<([^>]+)>/)?.[1] || String(address || '')).trim().toLowerCase();
const split = value => String(value || '').split(',').map(part => part.trim()).filter(Boolean);

// Who gets the notice: everyone on Landstar's email except Daniel (his Gmail and any Landstar
// address); his Landstar address goes on Cc, like his other driver and carrier emails.
export function dispatchRecipients({ to = '', cc = '', from = '' }, myEmail, landstarCc) {
  const me = String(myEmail || '').toLowerCase();
  const seen = new Set();
  const people = [...split(to), ...split(cc)].filter(address => {
    const email = emailOf(address);
    if (!email.includes('@') || email === me || /@landstarmail\.com$/.test(email) || seen.has(email)) return false;
    seen.add(email);
    return true;
  });
  const landstar = [from, ...split(to), ...split(cc)].map(emailOf).find(email => /@landstarmail\.com$/.test(email)) || landstarCc;
  return { to: people, cc: landstar ? [landstar] : [] };
}

export function buildDispatchNotice() {
  return `${AMERI_DISPATCH_NOTICE}\n\nThank you\nDaniel Urdaneta\nLandstar`;
}

// Sent before: same freight bill to the same people (a revised rate confirmation to the same
// carrier gets nothing new; a load given to a new carrier or driver gets the notice again).
export function sentKey(freightBill, to) {
  return `${freightBill}|${[...to].map(emailOf).sort().join(',')}`;
}
