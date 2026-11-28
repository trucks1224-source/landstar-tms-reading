// Best lanes (Daniel 2026-11-28): what drivers took before on a load's lane, from the booked loads
// in the TMS. Same city pair first (at least 2 bookings), otherwise the same states. A rate more
// than 10% under the average is flagged with a suggested rate. Tested in laneHistory.test.js.

const money = value => Number(String(value ?? '').replace(/[$,]/g, '')) || 0;
const up = value => String(value || '').trim().toUpperCase();
const LOW_SHARE = 0.9;

function bookedLoads(customerOrdersMap, exclude) {
  const out = [];
  for (const loads of Object.values(customerOrdersMap || {})) {
    for (const load of loads || []) {
      if (load === exclude || load?.status !== 'BOOKED' || !(money(load.rateInput) > 0)) continue;
      out.push(load);
    }
  }
  return out;
}

const summary = (loads, scope) => {
  const rates = loads.map(load => money(load.rateInput));
  const latest = loads.slice().sort((a, b) => (Date.parse(b.bookedAt || '') || 0) - (Date.parse(a.bookedAt || '') || 0))[0];
  return {
    scope, count: loads.length,
    average: Math.round(rates.reduce((sum, rate) => sum + rate, 0) / rates.length),
    lowest: Math.min(...rates), highest: Math.max(...rates),
    last: latest ? { rate: money(latest.rateInput), driver: String(latest.driver || '').trim(), truck: String(latest.truck || ''), bookedAt: latest.bookedAt || '' } : null
  };
};

// The lane's history for this load, or null when nothing was booked on it before.
export function laneStats(customerOrdersMap, load) {
  if (!load?.origSt || !load?.destSt) return null;
  const booked = bookedLoads(customerOrdersMap, load);
  const sameStates = booked.filter(item => up(item.origSt) === up(load.origSt) && up(item.destSt) === up(load.destSt));
  const sameCities = sameStates.filter(item => up(item.origCity) === up(load.origCity) && up(item.destCity) === up(load.destCity));
  if (sameCities.length >= 2) return summary(sameCities, 'city');
  if (sameStates.length) return summary(sameStates, 'state');
  return null;
}

// { low: true, percent, suggested } when the load's rate is more than 10% under the lane's average.
export function rateWarning(load, stats) {
  const rate = money(load?.rateInput);
  if (!stats || stats.count < 2 || !(rate > 0) || rate >= stats.average * LOW_SHARE) return { low: false };
  return { low: true, percent: Math.round((1 - rate / stats.average) * 100), suggested: stats.average };
}

// The lanes booked most, for an overview: [{ lane, count, average }].
export function topLanes(customerOrdersMap, limit = 10) {
  const byLane = new Map();
  for (const load of bookedLoads(customerOrdersMap)) {
    const lane = `${up(load.origSt)} → ${up(load.destSt)}`;
    byLane.set(lane, [...(byLane.get(lane) || []), load]);
  }
  return [...byLane.entries()].map(([lane, loads]) => ({ lane, ...summary(loads, 'state') }))
    .sort((a, b) => b.count - a.count || b.average - a.average).slice(0, limit);
}
