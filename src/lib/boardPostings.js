// What is really on the Landstar board (Daniel 2026-11-28: "posted on my TMS must be exactly the
// load count on Landstar"; "drivers only see the Landstar load numbers"). Every 5 minutes the
// removal bot reads the live board postings (bot/board-snapshot.js); here each TMS load that was
// exported is matched to its live posting by the posting key (origin ZIP | destination ZIP |
// pickup end | weight): on the board -> its Landstar # is saved; gone from the board -> it is not
// posted any more. Tested in boardPostings.test.js.

// The snapshot is trusted only while fresh (the bot reads the board every 5 minutes).
export const SNAPSHOT_FRESH_MS = 15 * 60 * 1000;

// customerOrdersMap + snapshot { at, postings: { key: { loadId } } } -> { orders, onBoard, changed }.
// keyOf(load) gives the posting key of a load's export ('' when it was never exported).
export function applyBoardSnapshot(customerOrdersMap, snapshot, keyOf, now = Date.now()) {
  const at = Number(snapshot?.at) || 0;
  const postings = snapshot?.postings && typeof snapshot.postings === 'object' ? snapshot.postings : null;
  if (!postings || !at || now - at > SNAPSHOT_FRESH_MS) return { orders: customerOrdersMap, onBoard: 0, changed: 0 };
  let onBoard = 0;
  let changed = 0;
  const orders = {};
  for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
    let customerChanged = false;
    const next = (loads || []).map(load => {
      const key = load?.landstarPosting ? keyOf(load) : '';
      if (!key) return load;
      const live = postings[key];
      if (live) {
        onBoard += 1;
        const loadId = String(live.loadId || '');
        if (load.landstarLoadId === loadId && !load.landstarOffBoardAt) return load;
        customerChanged = true;
        changed += 1;
        const { landstarOffBoardAt, ...rest } = load;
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
  return { orders: changed ? orders : customerOrdersMap, onBoard, changed };
}
