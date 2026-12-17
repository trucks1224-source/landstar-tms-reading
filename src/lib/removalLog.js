// 🧾 Load removal log (Daniel 2026-12-17: 8 posted loads, Para VAN + RXO Flat, left the TMS between 8:44 and
// 8:56 AM while staying on Landstar, and nothing said what took them out). Every save of the load list is
// compared with the one before it; each load that is gone is written down with what it was (posted, Landstar #)
// and which parts of the TMS changed the list since the last save (their code lines). Pure; tested in
// removalLog.test.js. The TMS sends the records to the bot's server (POST /load-removals, bot/load-removals.js).

export const MAX_WRITERS = 12;
export const WRITER_WINDOW_MS = 10 * 60 * 1000;
export const MAX_LOADS_PER_RECORD = 300;

// The code lines of a stack (this app's files only, not React's or the browser's), newest first.
export function stackLines(stack, limit = 6) {
  return String(stack || '').split('\n').slice(1)
    .map(line => line.trim())
    .filter(line => /\/src\/|App\.jsx|\/assets\/index-/.test(line) && !/removalLog\.js/.test(line))
    .map(line => line.replace(/^at\s+/, '').replace(/\(?(?:https?:\/\/[^/\s]+)?\/(src\/[^?\s)]+)(?:\?[^:\s)]*)?(:\d+)(?::\d+)?\)?/, '$1$2').replace(/\(?https?:\/\/[^/\s]+\/(assets\/[^:\s)]+)(:\d+:\d+)\)?/, '$1$2'))
    .slice(0, limit);
}

// The list of recent changes to the load list: who changed it and when (kept for the next save).
export function createWriterLog({ now = () => Date.now(), max = MAX_WRITERS, windowMs = WRITER_WINDOW_MS } = {}) {
  let writers = [];
  return {
    note(label, stack) {
      const at = now();
      const lines = stackLines(stack);
      const last = writers[writers.length - 1];
      // The same code line again (a timer every few seconds): one entry with a count.
      if (last && last.label === label && last.lines.join('|') === lines.join('|')) {
        last.at = at;
        last.count += 1;
      } else {
        writers.push({ at, label, lines, count: 1 });
      }
      writers = writers.filter(item => at - item.at <= windowMs).slice(-max);
    },
    // The changes since the last save; cleared once a save has been compared.
    take() {
      const at = now();
      const list = writers.filter(item => at - item.at <= windowMs);
      writers = [];
      return list;
    },
    peek: () => writers.slice()
  };
}

const posted = load => Boolean(load?.landstarPosting || load?.landstarExportedAt || load?.landstarLoadId);

// Loads in prevMap (customer -> loads) that nextMap no longer has, by customer and load number.
export function findRemovedLoads(prevMap, nextMap) {
  const removed = [];
  if (!prevMap || typeof prevMap !== 'object' || !nextMap || typeof nextMap !== 'object') return removed;
  for (const [customer, loads] of Object.entries(prevMap)) {
    if (!Array.isArray(loads) || !loads.length) continue;
    const nextLoads = nextMap[customer];
    // The same list as before (nothing changed in this account): nothing to compare.
    if (nextLoads === loads) continue;
    const kept = new Set((Array.isArray(nextLoads) ? nextLoads : []).map(load => String(load?.id)));
    for (const load of loads) {
      if (!load || kept.has(String(load.id))) continue;
      removed.push({
        customer,
        id: String(load.id),
        status: String(load.status || ''),
        posted: posted(load),
        landstarLoadId: String(load.landstarLoadId || ''),
        exportedAt: load.landstarExportedAt || '',
        fromDat: Boolean(load.fromDat),
        onList: Boolean(load.onCustomerList),
        pickup: String(load.pickupTime || '').slice(0, 10),
        lane: [load.origZip, load.destZip].filter(Boolean).join('>'),
        ...(load.landstarRemoval?.state ? { removal: load.landstarRemoval.state } : {}),
        ...(!Array.isArray(nextLoads) ? { accountGone: true } : {})
      });
    }
  }
  return removed;
}

// One record for one save: the loads that went, the code that saved, the changes since the last save.
export function buildRemovalRecord({ removed, writers = [], saveStack = '', session = {}, at = Date.now(), via = 'save' }) {
  if (!removed?.length) return null;
  const postedCount = removed.filter(item => item.posted).length;
  return {
    at: new Date(at).toISOString(),
    via,
    count: removed.length,
    posted: postedCount,
    byCustomer: removed.reduce((acc, item) => ({ ...acc, [item.customer]: (acc[item.customer] || 0) + 1 }), {}),
    loads: removed.slice(0, MAX_LOADS_PER_RECORD),
    ...(removed.length > MAX_LOADS_PER_RECORD ? { more: removed.length - MAX_LOADS_PER_RECORD } : {}),
    saveFrom: stackLines(saveStack, 8),
    writers: writers.map(item => ({ at: new Date(item.at).toISOString(), label: item.label, count: item.count, lines: item.lines })),
    session
  };
}
