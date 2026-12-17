// A saved load as the TMS keeps it in memory (was inside normalizeCustomerOrders, App.jsx): the visibility
// group and the default posting code come from each user's My Settings at export time, so a shared load never
// carries one teammate's codes to another. Tested in ordersJson.test.js.

// -> the load as kept, or null when it is not a load (nothing, or no id).
export function normalizeSavedLoad(load) {
  if (!load || load.id == null) return null;
  const { visibilityGroup, ...rest } = load;
  const normalized = { brokerable: 'false', ...rest };
  const postingCode = String(normalized.postingCode || '').trim().toUpperCase();
  if (!postingCode || postingCode === 'ANQ') delete normalized.postingCode;
  return normalized;
}

// Is this load already in that form (normalizeSavedLoad would change nothing in it)?
export function isNormalizedSavedLoad(load) {
  if (!load || typeof load !== 'object' || load.id == null) return false;
  if (!Object.prototype.hasOwnProperty.call(load, 'brokerable') || Object.prototype.hasOwnProperty.call(load, 'visibilityGroup')) return false;
  if (!Object.prototype.hasOwnProperty.call(load, 'postingCode')) return true;
  const postingCode = String(load.postingCode || '').trim().toUpperCase();
  return Boolean(postingCode) && postingCode !== 'ANQ';
}
