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
  if (/^RXO/.test(name) && !/SNB$/.test(name)) return 'rxo';
  if (/^PARA/.test(name)) return 'para';
  return '';
}

export function offerRate(driverRate, margin = DEFAULT_OFFER_MARGIN) {
  const rate = Number(String(driverRate ?? '').replace(/[$,]/g, ''));
  const extra = Number(String(margin ?? '').replace(/[$,]/g, ''));
  if (!(rate > 0)) return 0;
  return Math.round(rate + (Number.isFinite(extra) ? extra : 0));
}

// The chat message: load number, lane, the rate the customer sees, and the pickup time if given.
export function buildOfferMessage(load, { rate, eta = '' } = {}) {
  const origin = [clean(load?.origCity), clean(load?.origSt)].filter(Boolean).join(', ');
  const destination = [clean(load?.destCity), clean(load?.destSt)].filter(Boolean).join(', ');
  const lane = origin && destination ? ` ${origin} → ${destination}` : '';
  const pickup = clean(eta) ? ` Can pick up ${clean(eta)}.` : '';
  return `Offer on load #${clean(load?.id).replace(/-ALT[A-Z]+$/i, '')}${lane}: ${money(rate)}.${pickup}`;
}
