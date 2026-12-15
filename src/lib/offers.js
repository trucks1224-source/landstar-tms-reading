// Driver offers (Daniel 2026-11-28): a driver calls or texts an offer on a load; Daniel types the
// driver's rate in the load's offer box and the chat bot posts the offer in the customer's Google
// Chat by itself (RXO -> LANDJA18, Para -> the Para group). The customer sees the driver's rate plus
// Daniel's margin, never the driver's own number. Tested in offers.test.js.

export const DEFAULT_OFFER_MARGIN = 200;

const money = value => `$${Math.round(Number(value) || 0).toLocaleString('en-US')}`;
const clean = value => String(value ?? '').trim();

// Which watched chat gets offers for this customer ('' = none: no chat for that customer).
export function offerChatKind(customer) {
  const name = clean(customer).toUpperCase().replace(/[^A-Z0-9]/g, '');
  // SNB (Ivan's account) too since 2026-11-30: his offers go out from Daniel's chat (relayed).
  if (/^RXO/.test(name)) return 'rxo';
  if (/^PARA/.test(name)) return 'para';
  // C.H. Robinson 593772 (Daniel 2026-12-01: Ivan's CH offers go to Josh's Hangout): Ivan's
  // CH 593772 - SNB and Daniel's CH 593772- ATZ H alike.
  if (/^CH593772/.test(name)) return 'ch';
  return '';
}

// Customers whose offers go by email instead of a chat (Daniel 2026-12-15: "When I put an offer into this
// customer I have to send Kevin an email ... automatically send an email from my TMS"). Coolmore: Kevin
// Presley, carrier sales. Only these addresses can ever get an offer email (the server checks too).
export const OFFER_EMAIL_CONTACTS = {
  coolm: { to: 'kevin@coolmorelogistics.com', name: 'Kevin' }
};
export function offerEmailTarget(customer) {
  const name = clean(customer).toUpperCase().replace(/[^A-Z0-9]/g, '');
  return /^COOLM/.test(name) ? OFFER_EMAIL_CONTACTS.coolm : null;
}

// The offer email, the way Daniel writes them to Kevin by hand: the subject is the lane with the
// pickup and delivery windows ("THOMASTON, GA → DEER CREEK, IL | PU: 12/15/2026 0800 - 1600 | DEL:
// 12/17/2026 0800 - 1600"), the body "I have a driver asking for $X" and his signature.
export function buildOfferEmail(load, { rate, eta = '', empty = '', name = '', signature = '' } = {}) {
  const place = (city, state) => [clean(city).toUpperCase(), clean(state).toUpperCase()].filter(Boolean).join(', ');
  const lane = [place(load?.origCity, load?.origSt), place(load?.destCity, load?.destSt)].filter(Boolean).join(' → ');
  const subject = [lane, clean(load?.pickupTime) && `PU: ${clean(load.pickupTime)}`, clean(load?.deliveryTime) && `DEL: ${clean(load.deliveryTime)}`]
    .filter(Boolean).join(' | ');
  const lines = [
    name ? `Hi ${name},` : 'Hi,',
    '',
    `I have a driver asking for ${money(rate)} on this load.`,
    clean(empty) ? `The driver is empty in ${clean(empty)}.` : '',
    clean(eta) ? `Can pick up ${clean(eta)}.` : '',
    '',
    signature
  ];
  return { subject, text: lines.filter((line, i) => line !== '' || (i > 0 && lines[i - 1] !== '')).join('\n').trim() };
}

// The rate posted on Landstar for this load (the rate box on the load; a bot raise updates it).
// Daniel 2026-11-30: the driver's rate starts at this unless he types another one.
export function postedRate(load) {
  if (!['user-entered', 'dat-screenshot', 'dat-api'].includes(load?.rateSource)) return 0;
  const rate = Number(String(load?.rateInput ?? '').replace(/[$,]/g, ''));
  return rate > 0 ? Math.round(rate) : 0;
}

// Daniel 2026-11-30: an offer from a call fills the load's empty driver boxes (name, cell, truck,
// previous empty) so he does not type them again. Boxes he already filled are kept.
export function driverFromCall(load, call = {}, offer = {}) {
  const digits = String(call.callback_number || call.from_number || '').replace(/\D/g, '');
  const ten = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  const phone = ten.length === 10 ? ten.replace(/^(\d{3})(\d{3})(\d{4})$/, '$1-$2-$3') : '';
  const fill = { driver: clean(call.driver_name), driverPhone: phone, truck: clean(call.truck), emptyLocation: clean(offer.emptyLocation) };
  const next = { ...load };
  Object.entries(fill).forEach(([field, value]) => {
    if (value && !clean(load?.[field])) next[field] = value;
  });
  return next;
}

export function offerRate(driverRate, margin = DEFAULT_OFFER_MARGIN) {
  const rate = Number(String(driverRate ?? '').replace(/[$,]/g, ''));
  const extra = Number(String(margin ?? '').replace(/[$,]/g, ''));
  if (!(rate > 0)) return 0;
  return Math.round(rate + (Number.isFinite(extra) ? extra : 0));
}

// The chat message: load number, lane, the rate the customer sees, and the pickup time if given.
// Daniel 2026-11-30: the offer carries the driver's previous empty location and pickup ETA when the
// load has them (Driver and equipment boxes). "11/30/2026 08:00" -> "11/30 08:00".
export function offerDetails(load) {
  const eta = clean(load?.pickupEta).replace(/^(\d{1,2}\/\d{1,2})\/\d{2,4}\b/, '$1');
  return { eta, empty: clean(load?.emptyLocation) };
}

export function buildOfferMessage(load, { rate, eta = '', empty = '' } = {}) {
  const origin = [clean(load?.origCity), clean(load?.origSt)].filter(Boolean).join(', ');
  const destination = [clean(load?.destCity), clean(load?.destSt)].filter(Boolean).join(', ');
  const lane = origin && destination ? ` ${origin} → ${destination}` : '';
  const emptyText = clean(empty) ? ` Driver empty in ${clean(empty)}.` : '';
  const pickup = clean(eta) ? ` Can pick up ${clean(eta)}.` : '';
  return `Offer on load #${clean(load?.id).replace(/-ALT[A-Z]+$/i, '')}${lane}: ${money(rate)}.${emptyText}${pickup}`;
}

// The chat bot marks a message "check" with "Sending..." while it types it, then "sent" once it
// shows in the chat (bot/chat-bot.js). While it is still sending, the offer keeps waiting (Daniel
// 2026-12-09: offers showed "check the chat" or "waiting" although they had gone out).
export function offerSendState(item) {
  return item?.state === 'check' && String(item?.detail || '') === 'Sending...' ? 'queued' : item?.state;
}
