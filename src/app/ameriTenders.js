// 📄 AMERI tenders by themselves (Daniel 2026-12-17: "Yes, automate it"). Ameri-Co emails "Rate Confirmation for
// order: <order> ... has been Accepted" with the confirmation PDF. Most are for loads already in the TMS (booked
// from AMERI's list); an order no AMERI account has is a pre-booked tender that still needs a truck: the TMS
// on the bot computer reads its PDF (src/app/rateConImport.js) and adds it as ⭐ Needs capacity, never exported
// by itself. Gmail side: api/_lib/gmailThread.js listAmeriRateCons. Tested in ameriTenders.test.js.

export const TENDER_MAX_AGE_MS = 48 * 60 * 60 * 1000;
export const HANDLED_KEY = 'landstar_ameriTendersHandled';
const HANDLED_KEEP_MS = 14 * 24 * 60 * 60 * 1000;

const isAmeri = name => /^AMERI\b/i.test(String(name || ''));

// True when any AMERI load already is this order: its number (2556245, 2556245-ALTC) or the order named in its
// comment or notes ("AMERI order 2555594", "Reference IDs: 2556245").
export function ameriHasOrder(ordersMap, order) {
  const number = String(order || '').trim();
  if (!number) return false;
  const named = new RegExp(`(^|\\D)${number}(\\D|$)`);
  for (const [customer, loads] of Object.entries(ordersMap || {})) {
    if (!isAmeri(customer)) continue;
    for (const load of loads || []) {
      if (!load) continue;
      if (String(load.id).split('-')[0] === number) return true;
      if (named.test(`${load.planningComment || ''} ${load.notes || ''} ${load.sourceLoadId || ''} ${load.datReference || ''}`)) return true;
    }
  }
  return false;
}

// The tenders to add now: accepted in the last 48 hours, not handled before, not already in an AMERI account.
export function planAmeriTenders(items, ordersMap, { handled = {}, now = Date.now() } = {}) {
  return (Array.isArray(items) ? items : [])
    .filter(item => /^\d{6,8}$/.test(String(item?.orderNumber || '')))
    .filter(item => now - Number(item.acceptedAt || 0) <= TENDER_MAX_AGE_MS)
    .filter(item => !handled[item.orderNumber])
    .filter(item => !ameriHasOrder(ordersMap, item.orderNumber));
}

// Which AMERI account the load goes in: by trailer and hazmat, among the accounts this TMS has.
export function ameriAccountFor(load, brokers) {
  const names = (Array.isArray(brokers) ? brokers : []).filter(isAmeri);
  const pick = suffix => names.find(name => new RegExp(`-\\s*${suffix}\\s*$`, 'i').test(name));
  const plain = names.find(name => /^AMERI 18347-\s*ATZ$/i.test(name)) || names.find(name => !/-\s*(REEFER|FLAT|HAZ)\s*$/i.test(name.replace(/^AMERI 18347-/, ''))) || names[0] || '';
  if (String(load?.hazmat || '') === 'true') return pick('HAZ') || plain;
  if (load?.eCode === 'R') return pick('REEFER') || plain;
  if (load?.eCode === 'F') return pick('FLAT') || plain;
  return plain;
}

// The handled list (order -> when), without entries older than two weeks.
export function readHandled(text, now = Date.now()) {
  let value = {};
  try { value = JSON.parse(text || '{}') || {}; } catch { value = {}; }
  return Object.fromEntries(Object.entries(value).filter(([, at]) => now - Number(at) < HANDLED_KEEP_MS));
}
