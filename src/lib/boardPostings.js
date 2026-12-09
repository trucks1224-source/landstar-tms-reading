// What is really on the Landstar board (Daniel 2026-11-28: "posted on my TMS must be exactly the
// load count on Landstar"; "drivers only see the Landstar load numbers"). Every 5 minutes the
// removal bot reads the live board postings (bot/board-snapshot.js); here each TMS load that was
// exported is matched to its live posting by the posting key (origin ZIP | destination ZIP |
// pickup end | weight): on the board -> its Landstar # is saved; gone from the board -> it is not
// posted any more. Tested in boardPostings.test.js.

// The snapshot is trusted only while fresh (the bot reads the board every 5 minutes).
export const SNAPSHOT_FRESH_MS = 15 * 60 * 1000;

// The rate the load is posted at on Landstar (Daniel 2026-11-30: "make the TMS show the rate
// that's posted on Landstar"): a bot raise at upload or by the rate watcher changes the posting,
// so the TMS takes the board's rate. It counts as a set rate ('user-entered', like a bot raise in
// botResults.js applyRateRaise): a re-export posts exactly this rate. A higher board rate shows
// the ⬆ raised note with the TMS rate it replaced.
function withPostedRate(load, revenue, loadId, at) {
  const posted = Math.round(Number(revenue) * 100) / 100;
  const current = Number(String(load.rateInput ?? '').replace(/[$,]/g, ''));
  if (!(posted > 0) || Math.abs(posted - (current || 0)) < 0.01) return load;
  return {
    ...load,
    rateInput: String(posted),
    rateSource: 'user-entered',
    ...(current > 0 && posted > current
      ? { rateRaise: { from: current, to: posted, competitor: '', competitorRate: 0, landstarLoadId: loadId, at } }
      : {})
  };
}

// A key without both ZIPs ("||12/14/26 23:00|41500") is not one load: every AMERI load exported
// without ZIPs on the same day and weight has that key, so one live posting matched all of them
// (Daniel 2026-12-09: Lodi took Saint James's $2,800; eleven 12/14 loads all took $4,000). Such
// loads are left alone by the board check: no rate taken, not marked off the board, not removed.
export const keyHasZips = key => {
  if (!String(key || '').includes('|')) return Boolean(key);
  const [origin, dest] = String(key || '').split('|');
  const real = zip => /\d/.test(zip || '') && !/^0+$/.test(zip);
  return real(origin) && real(dest);
};

// A Landstar link saved on a load for a DIFFERENT lane (Daniel 2026-12-09: Ranchester -> Lovell carried
// Colony -> Ottawa's posting #193574784 and showed its $2,400). The link's own lane is in
// landstarPosting.refreshDetails ([origCity, origSt, origZip, destCity, destSt, ...]).
const placeLetters = value => String(value || '').toUpperCase().replace(/[^A-Z]/g, '');
export function hasForeignPosting(load) {
  const details = load?.landstarPosting?.refreshDetails;
  if (!Array.isArray(details) || !details[0] || !details[3]) return false;
  return placeLetters(details[0]) !== placeLetters(load.origCity) || placeLetters(details[3]) !== placeLetters(load.destCity);
}
// The load without that foreign link (its own lane and rate stay).
export function dropForeignPosting(load) {
  if (!hasForeignPosting(load)) return load;
  const { landstarPosting, landstarLoadId, landstarConfirmedAt, landstarExportedAt, landstarOffBoardAt, rateRaise, ...rest } = load;
  return rest;
}

// A posting key's lane and pickup day: "35673|93608|12/01/26 01:00|44000" -> "35673|93608|12/01/26".
const laneDayOfKey = key => {
  const [origin, dest, thru] = String(key || '').split('|');
  return origin && dest && thru ? `${origin}|${dest}|${thru.slice(0, 8)}` : '';
};
// The same for a TMS load (its zips and the last date of its pickup window).
const zip5 = zip => String(zip || '').replace(/\D/g, '').padStart(5, '0');
function laneDayOfLoad(load) {
  const dates = [...String(load?.pickupTime || '').matchAll(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/g)];
  const last = dates[dates.length - 1];
  if (!last || !load?.origZip || !load?.destZip) return '';
  const day = `${last[1].padStart(2, '0')}/${last[2].padStart(2, '0')}/${last[3].slice(-2)}`;
  return `${zip5(load.origZip)}|${zip5(load.destZip)}|${day}`;
}
const postingFromKey = key => {
  const [originZip, destZip, pickupThru, weight] = String(key).split('|');
  return { originZip, destZip, pickupThru, weight: Number(weight) || 0 };
};
// Covered and finished loads (ENT) must not stay on the board.
const isOffBoardStatus = load => String(load?.status || '').toUpperCase() === 'ENT';
const REMOVAL_RETRY_MS = 30 * 60 * 1000;
const REMOVAL_FAILED_WAIT_MS = 2 * 60 * 60 * 1000;

// customerOrdersMap + snapshot { at, postings: { key: { loadId, revenue } } } -> { orders, onBoard, changed, strays }.
// keyOf(load) gives the posting key of a load's export ('' when it was never exported).
// skip(customer): accounts this board copy does not cover (Daniel's board copy has only his own
// codes, so it leaves Ivan's shared SNB account alone).
// Audit 2026-11-30: ~100 live postings had lost their link to the TMS load (a later save wrote
// over the load before the link was kept), so covered loads were never taken off Landstar and
// posted loads showed as not posted. A load with no live posting is linked again to the one live
// posting with its lane (origin ZIP, destination ZIP) and pickup day; open loads choose first.
// strays: [{ customer, loadId, posting }] = ENT loads still live on the board, for the removal bot
// (not one already sent there in the last 30 minutes, nor one removed after this board read).
// fixedRate(customer): contract-rate accounts (AMERI) whose rate the board never changes.
export function applyBoardSnapshot(customerOrdersMap, snapshot, keyOf, now = Date.now(), { skip = () => false, fixedRate = () => false } = {}) {
  const at = Number(snapshot?.at) || 0;
  const postings = snapshot?.postings && typeof snapshot.postings === 'object' ? snapshot.postings : null;
  if (!postings || !at || now - at > SNAPSHOT_FRESH_MS) return { orders: customerOrdersMap, onBoard: 0, changed: 0, strays: [] };
  // Postings already linked to a load are taken; the rest can be linked again by lane and day.
  const claimed = new Set();
  for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
    if (skip(customer)) continue;
    for (const load of loads || []) {
      const key = load?.landstarPosting ? keyOf(load) : '';
      if (key && keyHasZips(key) && postings[key]) claimed.add(key);
    }
  }
  const freeByLaneDay = new Map();
  for (const key of Object.keys(postings)) {
    if (claimed.has(key) || !keyHasZips(key)) continue;
    const laneDay = laneDayOfKey(key);
    if (!laneDay) continue;
    if (!freeByLaneDay.has(laneDay)) freeByLaneDay.set(laneDay, []);
    freeByLaneDay.get(laneDay).push(key);
  }
  const relinked = new Map(); // load object -> posting key
  const unlinked = [];
  for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
    if (skip(customer)) continue;
    for (const load of loads || []) {
      if (!load || String(load.status || '').toUpperCase() === 'BOOKED') continue;
      const key = load.landstarPosting ? keyOf(load) : '';
      if (key && postings[key]) continue;
      if (laneDayOfLoad(load)) unlinked.push(load);
    }
  }
  unlinked.sort((a, b) => Number(isOffBoardStatus(a)) - Number(isOffBoardStatus(b)));
  for (const load of unlinked) {
    const free = freeByLaneDay.get(laneDayOfLoad(load)) || [];
    if (!free.length) continue;
    const weight = Number(load.weight) || 0;
    const index = Math.max(0, free.findIndex(key => postingFromKey(key).weight === weight));
    relinked.set(load, free.splice(index, 1)[0]);
  }
  let onBoard = 0;
  let changed = 0;
  const strays = [];
  const orders = {};
  for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
    if (skip(customer)) { orders[customer] = loads; continue; }
    let customerChanged = false;
    const next = (loads || []).map(original => {
      let load = original;
      const relinkKey = load ? relinked.get(load) : '';
      if (relinkKey) {
        const live = postings[relinkKey];
        const posting = { ...postingFromKey(relinkKey), ...(load.landstarPosting?.refreshDetails ? { refreshDetails: load.landstarPosting.refreshDetails } : {}) };
        load = {
          ...load,
          landstarPosting: posting,
          landstarExportedAt: load.landstarExportedAt || new Date(Number(live.postedAt) || at).toISOString()
        };
      }
      const key = load?.landstarPosting ? (relinkKey || keyOf(load)) : '';
      if (!key || !keyHasZips(key) || (!relinkKey && hasForeignPosting(load))) return load;
      const live = postings[key];
      if (live && isOffBoardStatus(load)) {
        const removalAt = Date.parse(load.landstarRemoval?.at || '') || 0;
        const recentlySent = load.landstarRemoval?.state === 'queued' && now - removalAt < REMOVAL_RETRY_MS;
        // The bot answered "not removed" (2026-12-05: four covered REEFER loads were re-sent every
        // 9 minutes all day, 507 times): wait before sending it again; the load shows NOT REMOVED.
        const recentlyFailed = load.landstarRemoval?.state === 'failed' && now - removalAt < REMOVAL_FAILED_WAIT_MS;
        if (!recentlySent && !recentlyFailed && removalAt < at - 5 * 60 * 1000) {
          // The Landstar # lets the bot take down this load's own posting even when its upload
          // record missed it (uploads before the bot computer move, 12/03).
          strays.push({ customer, loadId: String(load.id), posting: load.landstarPosting, landstarLoadId: String(live.loadId || '') });
        }
      }
      if (live) {
        onBoard += 1;
        const loadId = String(live.loadId || '');
        // A covered load keeps its own rate (it is coming off the board, not being priced).
        const priced = isOffBoardStatus(load) || fixedRate(customer) ? load : withPostedRate(load, live.revenue, loadId, at);
        if (load === original && load.landstarLoadId === loadId && !load.landstarOffBoardAt && priced === load) return load;
        customerChanged = true;
        changed += 1;
        const { landstarOffBoardAt, ...rest } = priced;
        return { ...rest, landstarLoadId: loadId, landstarConfirmedAt: load.landstarConfirmedAt || new Date(at).toISOString() };
      }
      // Exported before this board read and not on the board now: not posted any more.
      const exportedAt = Date.parse(load.landstarExportedAt || '') || 0;
      if (!exportedAt || exportedAt > at - 5 * 60 * 1000 || load.landstarOffBoardAt) return load;
      if (!load.landstarConfirmedAt && !load.landstarLoadId) return load; // never confirmed: the sent/error states handle it
      customerChanged = true;
      changed += 1;
      return { ...load, landstarOffBoardAt: new Date(at).toISOString() };
    });
    orders[customer] = customerChanged ? next : loads;
  }
  return { orders: changed ? orders : customerOrdersMap, onBoard, changed, strays };
}
