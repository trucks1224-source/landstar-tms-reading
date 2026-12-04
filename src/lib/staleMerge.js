// A save from a window whose copy is out of date (Daniel 2026-12-04: Jorge's AMERI pictures said
// "49 loads added", then "49 removed", every time). The TMS used to drop that save and reload the
// saved copy, which threw away the import while it still said "Saved successfully". Now the
// accounts this window changed (compared with the copy it started from) are written on top of the
// newer saved copy; every other account keeps the newer saved data. Tested in staleMerge.test.js.

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const isMap = value => value && typeof value === 'object' && !Array.isArray(value);

// base: what this window last saved or loaded. stored: the newer saved copy. next: what this
// window wants to save. -> { orders, changed: [account names taken from this window] }
export function mergeStaleOrders(base, stored, next) {
  const from = isMap(base) ? base : {};
  const saved = isMap(stored) ? stored : {};
  const want = isMap(next) ? next : {};
  const orders = { ...saved };
  const changed = [];
  for (const name of new Set([...Object.keys(from), ...Object.keys(want)])) {
    if (same(from[name], want[name])) continue;
    changed.push(name);
    if (name in want) orders[name] = want[name];
    else delete orders[name];
  }
  return { orders, changed };
}

// The customer list the same way: names this window added or removed, on top of the saved list.
export function mergeStaleBrokers(base, stored, next) {
  const from = Array.isArray(base) ? base : [];
  const want = Array.isArray(next) ? next : [];
  const added = want.filter(name => !from.includes(name));
  const removed = new Set(from.filter(name => !want.includes(name)));
  const saved = (Array.isArray(stored) ? stored : []).filter(name => !removed.has(name));
  return [...saved, ...added.filter(name => !saved.includes(name))];
}
