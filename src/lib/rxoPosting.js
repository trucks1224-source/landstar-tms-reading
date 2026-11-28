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
