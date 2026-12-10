// ✏ Rename a customer, everything that belongs to it (Daniel 2026-12-09: COOLM was saved as 698845
// instead of 2698845; the Rename button moved only the loads, so the ⚙ Rules, the chat list names,
// the saved lane rates and the export history stayed under the old name). Tested in
// renameCustomer.test.js.
import { normalizeCustomerName } from '../lib/trackingEmails.js';

// data: { customerRules, chatSheetAccounts, laneRates, exportedRegistry, rateHistory }
export function renameCustomerData(data, oldName, newName) {
  const rename = value => (value === oldName ? newName : value);
  const customerRules = { ...(data.customerRules || {}) };
  if (customerRules[oldName] !== undefined) {
    customerRules[newName] = customerRules[oldName];
    delete customerRules[oldName];
  }
  const chatSheetAccounts = Object.fromEntries(Object.entries(data.chatSheetAccounts || {}).map(([label, account]) => [label, rename(account)]));
  // Lane rate keys are JSON lists that start with the customer's name.
  const oldKey = normalizeCustomerName(oldName);
  const newKey = normalizeCustomerName(newName);
  const laneRates = Object.fromEntries(Object.entries(data.laneRates || {}).map(([key, value]) => {
    try {
      const parts = JSON.parse(key);
      if (Array.isArray(parts) && parts[0] === oldKey) return [JSON.stringify([newKey, ...parts.slice(1)]), value];
    } catch { /* not a JSON key: kept as it is */ }
    return [key, value];
  }));
  const exportedRegistry = Object.fromEntries(Object.entries(data.exportedRegistry || {}).map(([key, value]) => [rename(key), value]));
  const rateHistory = (Array.isArray(data.rateHistory) ? data.rateHistory : [])
    .map(entry => (entry && entry.customer === oldName ? { ...entry, customer: newName } : entry));
  return { customerRules, chatSheetAccounts, laneRates, exportedRegistry, rateHistory };
}
