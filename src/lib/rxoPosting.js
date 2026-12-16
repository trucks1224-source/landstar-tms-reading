// RXO posting on/off (Daniel 2026-11-28): "Mass unpost RXO" takes every RXO posting off Landstar
// and stops RXO from posting; "Resume RXO" starts it again. After a mass unpost nothing RXO is on
// the board, so the loads' "posted" marks are cleared; on resume the open loads of the RXO lists
// export again (the lists in the TMS are the customer's current full lists, past pickups are
// already deleted, booked loads never export). Tested in rxoPosting.test.js.

const POSTED_FIELDS = ['landstarExportedAt', 'landstarPosting', 'landstarConfirmedAt', 'landstarError', 'landstarRemoval', 'landstarLoadId', 'landstarOffBoardAt'];

// customerOrdersMap -> the same map with the posted marks cleared on the given accounts' loads
// (booked loads keep theirs). Returns { orders, cleared }; orders is the same object if nothing changed.
export function clearPostedMarks(customerOrdersMap, isAccount) {
  let cleared = 0;
  const orders = {};
  for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
    if (!isAccount(customer)) { orders[customer] = loads; continue; }
    orders[customer] = (loads || []).map(load => {
      if (!load || load.status === 'BOOKED' || !POSTED_FIELDS.some(field => load[field] !== undefined)) return load;
      cleared += 1;
      const next = { ...load };
      POSTED_FIELDS.forEach(field => { delete next[field]; });
      return next;
    });
  }
  return { orders: cleared ? orders : customerOrdersMap, cleared };
}

// Open RXO loads that would post on resume, per account (for the confirmation message).
export function countOpenLoads(customerOrdersMap, accounts) {
  return accounts.map(account => ({
    account,
    open: (customerOrdersMap?.[account] || []).filter(load => String(load?.status || '').toUpperCase() === 'OPEN').length
  }));
}

// 🚪 Leaving office / Back in office (Daniel 2026-12-08: "a button I can push when I leave the office
// and when I come back"). Leaving takes every account off the board except Para (stays up) and
// SNB (Ivan's loads, posted under his own code), and pauses them. Back posts again what was up.
// AHP's list stays up too (Daniel 2026-12-16: "make sure AHP still gets his part of his list even if I'm not working"):
// his TMS posts nothing yet, so this TMS posts it for him, away or not.
export function officeAwayAccounts(brokers) {
  return (brokers || []).filter(name => !/^\s*para\b/i.test(String(name)) && !/-\s*SNB\s*$/i.test(String(name)) && !/-\s*AHP\s*$/i.test(String(name)));
}

const isOpenLoad = load => String(load?.status || '').toUpperCase() === 'OPEN';

// Leaving: the posted loads of those accounts, for the removal queue.
export function officePostedLoads(customerOrdersMap, accounts) {
  return accounts.flatMap(account => (customerOrdersMap?.[account] || [])
    .filter(load => load?.landstarPosting?.originZip && String(load.status || '').toUpperCase() !== 'BOOKED')
    .map(load => ({ customer: account, loadId: String(load.id), posting: load.landstarPosting, landstarLoadId: String(load.landstarLoadId || '') })));
}

// Leaving: open loads that were posted get awayRepost (so Back posts them again) and lose their
// posted marks (they are coming off the board).
export function markAwayRepost(customerOrdersMap, accounts) {
  const chosen = new Set(accounts);
  let marked = 0;
  const orders = {};
  for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
    if (!chosen.has(customer)) { orders[customer] = loads; continue; }
    orders[customer] = (loads || []).map(load => {
      if (!isOpenLoad(load) || !(load.landstarExportedAt || load.landstarPosting)) return load;
      marked += 1;
      const next = { ...load, awayRepost: true };
      POSTED_FIELDS.forEach(field => { delete next[field]; });
      return next;
    });
  }
  return { orders: marked ? orders : customerOrdersMap, marked };
}

// Back: per account, the open loads to post again: marked when leaving, or still carrying posted
// marks from a removal done another way (2026-12-08: the board was cleared by hand that morning).
export function backInOfficeIds(customerOrdersMap, accounts) {
  const result = {};
  for (const account of accounts) {
    const ids = (customerOrdersMap?.[account] || [])
      .filter(load => isOpenLoad(load) && (load.awayRepost || load.landstarExportedAt))
      .map(load => String(load.id));
    if (ids.length) result[account] = ids;
  }
  return result;
}

// Back: clears awayRepost and the posted marks of the loads about to export again.
export function clearAwayRepost(customerOrdersMap, idsByAccount) {
  const orders = { ...customerOrdersMap };
  for (const [account, ids] of Object.entries(idsByAccount || {})) {
    const wanted = new Set(ids.map(String));
    orders[account] = (orders[account] || []).map(load => {
      if (!wanted.has(String(load?.id))) return load;
      const next = { ...load };
      delete next.awayRepost;
      POSTED_FIELDS.forEach(field => { delete next[field]; });
      return next;
    });
  }
  return orders;
}
