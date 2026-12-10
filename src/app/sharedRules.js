// Shared customers bring their rules (Daniel 2026-12-09: COOLM's AI reading rules were copied to the
// teammates by hand three times). Daniel's TMS publishes the ⚙ Rules of every customer he shares
// (team_data 'sharedCustomerRules'); a teammate's TMS takes them for the customers shared with them,
// so one change reaches everyone. Daniel's rules win for his shared customers. Tested in
// sharedRules.test.js.

// sharedCustomers: { name: { isOwner, ... } } (src/lib/cloudSync.js getSharedCustomers).
export function ownerSharedRules(customerRules = {}, sharedCustomers = {}) {
  const out = {};
  Object.entries(sharedCustomers || {}).forEach(([name, info]) => {
    if (info?.isOwner && customerRules?.[name]) out[name] = customerRules[name];
  });
  return out;
}

// The teammate's rules with the published ones for the customers shared with them.
// -> { rules, changed: [names] }
export function applySharedRules(customerRules = {}, published = {}, sharedCustomers = {}) {
  const rules = { ...(customerRules || {}) };
  const changed = [];
  Object.entries(sharedCustomers || {}).forEach(([name, info]) => {
    if (!info || info.isOwner || !published?.[name]) return;
    if (JSON.stringify(rules[name]) === JSON.stringify(published[name])) return;
    rules[name] = published[name];
    changed.push(name);
  });
  return { rules, changed };
}
