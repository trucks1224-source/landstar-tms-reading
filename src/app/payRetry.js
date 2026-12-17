// Booked with no carrier pay, pay typed afterwards (Daniel 2026-12-17: 2555744 was booked to B C Freight at 1:32 PM,
// the bot answered "no carrier pay on the load ... Nothing was clicked", the $3,400 went in right after, and the load
// was never assigned on Landstar -> "Yes, retry it"). Such a load is sent to the bot again once its pay has stood
// still for PAY_SETTLE_MS (so a half-typed "34" is never sent), once per pay amount and refusal (a new "no carrier
// pay" answer from the bot gets one more try: the bot PC dropped the pay from its queue until 12/17 2 PM).
export const PAY_SETTLE_MS = 60 * 1000;

const NO_PAY = /no carrier pay on the load/i;

// The pay to send again, or 0 when this load needs nothing.
export function payToRetry(load) {
  if (!load || String(load.status || '').toUpperCase() !== 'BOOKED') return 0;
  const result = load.landstarAssignment;
  if (!result || result.ok !== false || !NO_PAY.test(String(result.message || ''))) return 0;
  const pay = Math.round(Number(String(load.carrierPay ?? '').replace(/[^\d.]/g, '')) * 100) / 100;
  return pay > 0 ? pay : 0;
}

export const payRetryKey = (customer, load, pay) => `${customer}|${load?.id}|${pay}|${load?.landstarAssignment?.at || ''}`;
