// 🔒 Keep this rate (Daniel 2026-12-09: "leave this load at 3200, don't jack it up to what the agent
// has"): a locked load is never raised to beat other agents - not by the board rate worker
// (bot/hazmat-watch.js) and not by the export rate check (bot/rate-check.js). The bots know a load by
// origin ZIP + destination ZIP + pickup day + weight (the same on the board and in the export file).
// The bots' copy of rateLockKey is bot/rate-locks.js; rateLocks.test.js checks both give the same key.

const zip5 = value => String(value ?? '').trim().slice(0, 5);
const day = value => {
  const match = String(value ?? '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/);
  if (!match) return '';
  return `${match[1].padStart(2, '0')}/${match[2].padStart(2, '0')}/${match[3].slice(-2)}`;
};
const pounds = value => Math.round(Number(String(value ?? '').replace(/[^\d.]/g, '')) || 0);

export function rateLockKey(originZip, destZip, pickup, weight) {
  return [zip5(originZip), zip5(destZip), day(pickup), pounds(weight)].join('|');
}

// The keys of every locked load ({ customer: [loads] }), for the bots.
export function rateLockKeysOf(ordersMap) {
  const keys = new Set();
  Object.values(ordersMap || {}).forEach(loads => (loads || []).forEach(load => {
    if (!load?.rateLocked) return;
    const posting = load.landstarPosting || {};
    const key = rateLockKey(posting.originZip || load.origZip, posting.destZip || load.destZip, load.pickupTime || posting.pickupThru, posting.weight || load.weight);
    if (!/^\|/.test(key) && !key.includes('||')) keys.add(key);
  }));
  return [...keys].sort();
}
