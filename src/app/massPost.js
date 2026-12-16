// ⬆ Post all / ⬇ Unpost all for the WHOLE customer (Daniel 2026-12-16: "I wanted it to be the whole customer,
// not just certain accounts within the customer"): every account of the customer that is open
// ("R X O 2429200 - VAN" -> VAN, Flat, Reefer, Haz, Panels, AHP...), as the customer list groups them
// (customerGroups.js). A list another agent's TMS posts under their own code (SNB: Ivan's) is left to
// that agent: posting or removing it from here would cross the two TMSs. Tested in massPost.test.js.
import { groupCustomers, splitCustomerName, shortAccountName } from './customerGroups.js';

// Every account of the open account's customer, in the customer list's order: [{ name, tag }].
export function customerAccounts(brokers, selected) {
  if (!selected) return [];
  const row = groupCustomers(brokers).find(item => item.members.some(member => member.name === selected));
  return row ? row.members.map(member => ({ name: member.name, tag: member.tag })) : [{ name: selected, tag: '' }];
}

// The short name of the open account's customer: "R X O 2429200 - VAN" -> "RXO".
export const customerShortName = selected => shortAccountName(splitCustomerName(selected).base);

// What one click will do: { label, accounts: [{ name, tag, others, loads }], total, others: [tags] }.
//   pick(load, account) -> the loads that count (open ones to post; posted ones to take down);
//   postedByOthers(account) -> true for a list another agent's TMS posts (never touched from here).
export function massPlan({ brokers, selected, ordersMap, pick, postedByOthers = () => false }) {
  const accounts = customerAccounts(brokers, selected).map(({ name, tag }) => {
    const others = Boolean(postedByOthers(name));
    return { name, tag, others, loads: others ? [] : (ordersMap?.[name] || []).filter(load => load && pick(load, name)) };
  });
  return {
    label: accounts.length > 1 ? customerShortName(selected) : String(selected || ''),
    accounts,
    total: accounts.reduce((sum, account) => sum + account.loads.length, 0),
    others: accounts.filter(account => account.others).map(account => account.tag || account.name)
  };
}

// The middle of the confirmation: one line per account with loads, then the lists left to a teammate.
export function describeMassPlan(plan) {
  const lines = plan.accounts.length > 1
    ? plan.accounts.filter(account => account.loads.length).map(account => `• ${account.tag || account.name}: ${account.loads.length}`)
    : [];
  if (plan.others.length) lines.push(`Not included: ${plan.others.join(', ')} (posted from a teammate's TMS under their own code).`);
  return lines.join('\n');
}

// Already on Landstar (Daniel 2026-12-16: "make it so you can only post the loads that are not posted on Landstar"):
// exported from the TMS and not taken off since (fell off the board, or removed, after that export). A load that is
// still waiting for Landstar to confirm its export counts as posted, so it is not sent twice.
const time = value => Date.parse(value || '') || 0;
export function isOnLandstar(load) {
  const exportedAt = time(load?.landstarExportedAt);
  if (!exportedAt) return false;
  if (time(load.landstarOffBoardAt) > exportedAt) return false;
  const removal = load.landstarRemoval;
  if (removal && (removal.state === 'removed' || removal.state === 'gone' || removal.state === 'queued') && time(removal.at) >= exportedAt) return false;
  return true;
}
