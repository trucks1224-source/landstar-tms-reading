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

// "Landstar Revised Load Tender 7785171" too (Daniel 2026-12-17, "Why didn't this get an email": AF Transport's
// tender for an AMERI load got no notice, because tenders were never searched for, only read).
export const DISPATCH_QUERY = 'from:landstarmail.com (subject:"Carrier Rate Confirmation" OR subject:"Load Tender" OR subject:"BCO Load Detail for") newer_than:2d';

// "Landstar Carrier Rate Confirmation - 6684862", "Landstar Revised Carrier Rate Confirmation - 6684862",
// "BCO Load Detail for load: - 6790622".
export function parseDispatchSubject(subject) {
  const text = String(subject || '');
  if (/^\s*(re|fw|fwd)\s*:/i.test(text)) return null;
  const rateCon = text.match(/Carrier Rate Confirmation\s*-\s*(\d{5,})/i);
  if (rateCon) return { kind: 'carrier', freightBill: rateCon[1] };
  // "Landstar Revised Load Tender 7020508 (Freight Bill Number)": the copy of the tender to the carrier (12/12).
  const tender = text.match(/Load Tender\s*-?\s*(\d{5,})/i);
  if (tender) return { kind: 'carrier', freightBill: tender[1], tender: true };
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
  // The last stop (delivery), for the POD follow-up (12/12).
  const stops = [...all.matchAll(/Stop\s*#\s*\d+\b/gi)];
  const lastStop = stops.length > 1 ? all.slice(stops[stops.length - 1].index) : '';
  const lastDate = lastStop.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return {
    deliveryDate: lastDate ? `${lastDate[1].padStart(2, '0')}/${lastDate[2].padStart(2, '0')}/${lastDate[3]}` : '',
    loadNumber: all.match(/Load Number:?\s*(\d{6,})/i)?.[1] || '',
    shipper: company ? company[1].trim() : '',
    city: place ? place[1].trim().toUpperCase() : '',
    state: place ? place[2] : '',
    pickupDate: date ? `${date[1].padStart(2, '0')}/${date[2].padStart(2, '0')}/${date[3]}` : ''
  };
}

// AMERICO's plants (American Colloid is part of Minerals Technologies).
// Landstar's tender PDF font reads every "m" as "r" ("Arerican Colloid", 12/17), so both are taken.
const AMERI_SHIPPER = /a[mr]erican colloid|[mr]inerals tech|\ba[mr]col\b|specialty [mr]inerals|\ba[mr]eri/i;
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

// ---------- POD follow-up for AMERI loads on outside carriers (Daniel 2026-12-11) ----------
// "the drivers that are doing loads for AMERI need to still be tracked and make sure they send the pods"
// -> "All". A carrier's load has no Landstar truck, so nothing tracks it and nobody asked for the POD
// after the dispatch notice. From the morning after the delivery day, once a day (8 AM - 5 PM, at most
// POD_REMINDER_MAX times), the carrier gets a reminder in Landstar's rate confirmation thread, until a
// message from the carrier with an attachment arrives. The first POD_DRAFTS_FIRST wait as Gmail drafts
// for Daniel to send. The Gmail side is runAmeriPodReminders in gmailThread.js.
export const AMERI_POD_MARK = 'POD REMINDER';
export const POD_REMINDER_MAX = 5;
export const POD_DRAFTS_FIRST = 3;
const DAY = 86400000;

export function buildPodReminder(freightBill) {
  return [
    `${AMERI_POD_MARK}: freight bill ${freightBill}`,
    '',
    'Hi, this load should be delivered by now. Please reply to this email with a clear copy of the signed POD (bill of lading) so we can close it out.',
    '',
    'Thank you!',
    'trucks1224@gmail.com 484-650-8300'
  ].join('\n');
}

const parseDay = text => {
  const dates = [...String(text || '').matchAll(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/g)];
  if (!dates.length) return null;
  const [, m, d, y] = dates[dates.length - 1];
  return new Date(y.length === 2 ? 2000 + Number(y) : Number(y), Number(m) - 1, Number(d)).getTime();
};

// The AMERI load a rate confirmation is for: by the Landstar load number, else by pickup city and day.
export function findAmeriLoad(info, ameriLoads = []) {
  if (!info) return null;
  return (info.loadNumber && ameriLoads.find(load => String(load?.landstarLoadId || '') === info.loadNumber))
    || ameriLoads.find(load => info.city && cityKey(load?.origCity) === cityKey(info.city)
      && String(load?.origSt || '').toUpperCase() === info.state && dayKey(firstDay(load?.pickupTime || load?.puDate)) === info.pickupDate)
    || null;
}

// The delivery day (local midnight, ms): the load's last delivery date, else 2 days after pickup.
export function podDeliveryDay(info, load) {
  const delivery = parseDay(load?.deliveryTime || load?.delDate) ?? parseDay(info?.deliveryDate);
  if (delivery !== null) return delivery;
  const pickup = parseDay(info?.pickupDate);
  return pickup === null ? null : pickup + 2 * DAY;
}

// Is a reminder due now? sent: reminders already in the thread.
export function podReminderDue({ deliveryDay, sent = 0, now = Date.now() }) {
  if (!Number.isFinite(deliveryDay) || sent >= POD_REMINDER_MAX) return false;
  const hour = new Date(now).getHours();
  return now >= deliveryDay + DAY && hour >= 8 && hour < 17;
}

// ---------- The carrier's POD goes on to the customer (Daniel 2026-12-15) ----------
// "Why didn't the email get sent to the customer": Southwest Freight Lines emailed the paperwork for order
// 2555805 on Landstar's rate confirmation email and nothing went to AMERICO, because only a Landstar
// driver's paperwork was ever forwarded. Now the carrier's files (from the delivery day on) are sent as a
// reply on AMERICO's own "Rate Confirmation for order: <order#>" email. The first POD_FORWARD_DRAFTS_FIRST
// wait as Gmail drafts for Daniel to send (he gets an alert email); after that they send.
// The Gmail side is forwardCarrierPod in gmailThread.js.
export const POD_FORWARD_DRAFTS_FIRST = 3;
const titleCase = value => String(value || '').toLowerCase().replace(/\b[a-z]/g, letter => letter.toUpperCase());

export function buildPodForward(load) {
  const place = (city, state) => [titleCase(city), String(state || '').toUpperCase()].filter(Boolean).join(', ');
  const from = place(load?.origCity, load?.origSt);
  const to = place(load?.destCity, load?.destSt);
  return [
    'Hello,',
    '',
    `Attached is the signed proof of delivery for order ${load?.id}${from && to ? ` (${from} to ${to})` : ''}.`,
    '',
    'Thank you!',
    'Daniel Urdaneta',
    'Landstar',
    'trucks1224@gmail.com 484-650-8300'
  ].join('\n');
}

// The carrier's paperwork among an email's files: PDFs and photos, not the logo in a signature (a small
// picture shown inside the email) and not the same file twice (quoted again in a later reply).
// parts: findPaperworkParts(payload) of each carrier message -> [{ messageId, attachmentId, filename, mimeType, size }].
export function pickCarrierPodFiles(found) {
  const seen = new Set();
  return (found || []).filter(({ part }) => {
    const headers = Object.fromEntries((part.headers || []).map(item => [String(item.name).toLowerCase(), String(item.value || '')]));
    const inline = /^\s*inline/i.test(headers['content-disposition'] || '') || Boolean(headers['content-id']);
    const size = Number(part.body?.size || 0);
    if (!/\.pdf$/i.test(part.filename || '') && inline && size < 100000) return false;
    const key = `${part.filename}|${size}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map(({ messageId, part }) => ({
    messageId, attachmentId: part.body.attachmentId, filename: part.filename,
    mimeType: part.mimeType || 'application/octet-stream', size: Number(part.body?.size || 0)
  }));
}
