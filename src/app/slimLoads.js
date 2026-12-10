// Leaner saved loads, with nothing the TMS shows taken away and no load removed (Daniel 2026-12-10:
// "How can you make my TMS faster"). Every change to a load saves the whole load list again, so
// whatever a load carries for nothing is paid for on every click.
//
// The DAT rate block (load.datRate, api/dat-rate.js details) is shown by the DAT card only, and only
// while the load's rate is a DAT rate (rateSource 'dat-api'; App.jsx, src/app/DatRateCard.jsx):
//   - on a load whose rate is no longer a DAT rate (typed since, a customer rate, no rate) the block
//     is never shown again: it goes. A new DAT rate brings a new block.
//   - inside the block the card never shows the mileage, DAT's own calculation time or the per-mile
//     low and high: they go. Everything the card shows stays (DAT asked for that card, 12/07).
// Tested in slimLoads.test.js.

// The DAT block with only what the DAT card shows (the same object when there is nothing to drop).
export function slimDatRate(details) {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return details;
  const perMile = details.perMile;
  const fatPerMile = perMile && typeof perMile === 'object' && ('low' in perMile || 'high' in perMile);
  if (!('mileage' in details) && !('calculatedAt' in details) && !fatPerMile) return details;
  const { mileage, calculatedAt, perMile: dropped, ...kept } = details;
  if (perMile === undefined) return kept;
  return { ...kept, perMile: fatPerMile ? { rate: perMile.rate } : perMile };
}

// The load without what it carries for nothing (the same object when there is nothing to drop).
export function slimLoad(load) {
  if (!load || typeof load !== 'object' || load.datRate === undefined) return load;
  if (load.rateSource !== 'dat-api') {
    const { datRate, ...rest } = load;
    return rest;
  }
  const slim = slimDatRate(load.datRate);
  return slim === load.datRate ? load : { ...load, datRate: slim };
}

// Every account's loads. The same map, lists and loads come back wherever nothing changed, so the
// screen and the save step are not asked to do anything for an untouched account.
// skip(customer): accounts left exactly as they are (shared accounts: slimming them would rewrite
// thousands of teammates' loads in the cloud at once).
export function slimOrders(customerOrdersMap, skip = () => false) {
  if (!customerOrdersMap || typeof customerOrdersMap !== 'object') return customerOrdersMap;
  let changed = false;
  const next = {};
  for (const [customer, loads] of Object.entries(customerOrdersMap)) {
    if (!Array.isArray(loads) || skip(customer)) { next[customer] = loads; continue; }
    let listChanged = false;
    const list = loads.map(load => {
      const slim = slimLoad(load);
      if (slim !== load) listChanged = true;
      return slim;
    });
    next[customer] = listChanged ? list : loads;
    if (listChanged) changed = true;
  }
  return changed ? next : customerOrdersMap;
}

// Saved lane rates of accounts that are no longer in the customer list (Daniel 2026-12-10: 6,301 of
// 8,471, mostly "R X O 2429200 - ATZ" and "Para 1522166 - ATZ" from before the accounts were split).
// The TMS looks rates up only under the account's own name, so these are never read; they are moved
// to an archive (App.jsx LaneRateTidy, app_data 'landstar_laneRatesArchive'), never thrown away.
// laneRates: { '["customer","ORIGIN","ST","","DEST","ST","","EQUIP"]': rate }; brokers: the customer
// list; keyOf(name): the account key (accountAliases.js accountKey after normalizeCustomerName).
export function splitDeadLaneRates(laneRates, brokers, keyOf) {
  const live = {};
  const dead = {};
  const listed = new Set((brokers || []).map(keyOf).filter(Boolean));
  if (!listed.size) return { live: laneRates || {}, dead };
  for (const [key, rate] of Object.entries(laneRates || {})) {
    let customer = null;
    try { const parts = JSON.parse(key); customer = Array.isArray(parts) ? parts[0] : null; } catch { /* not a lane key */ }
    if (typeof customer === 'string' && customer.trim() && !listed.has(keyOf(customer))) dead[key] = rate;
    else live[key] = rate;
  }
  return { live, dead };
}
