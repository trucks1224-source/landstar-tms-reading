// Keeps the bots' in-memory lists from growing for as long as a bot runs (2026-12-05: Daniel's
// 32 GB desktop ran out of memory). Maps and Sets remember insertion order, so the oldest
// entries go first. Tested in bounded.test.js.

// Drops the oldest entries until at most max are left.
function capSize(collection, max) {
  for (const key of collection.keys()) {
    if (collection.size <= max) break;
    collection.delete(key);
  }
}

// Drops Map entries whose time (read by atOf) is older than maxAgeMs.
function dropOlderThan(map, maxAgeMs, atOf, now = Date.now()) {
  for (const [key, value] of map) {
    if (now - (Number(atOf(value)) || 0) > maxAgeMs) map.delete(key);
  }
}

module.exports = { capSize, dropOlderThan };
