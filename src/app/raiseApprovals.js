// Loads held because another agent is more than $1,500 over them: ONE list Daniel approves or denies
// (Daniel 2026-12-16: "Instead of showing me the loads like this, can you show me all the loads in one list,
// that way I can approve or deny which load. Same thing when the bot goes around again and sees that the loads
// get jacked up ... let me know so I can approve if there are more than $1500").
//   kind 'export': an RXO load left out of an export (bot/rate-check.js). Approve = post it at their rate + $25.
//   kind 'sweep':  a posted load bumped again by more than $1,500 (bot/hazmat-watch.js). Approve = the bot raises
//                  it to their rate + $25 on its next pass. Deny = stays where it is.
// The list is kept in landstar_raiseApprovals. A denied load comes back only if the other agent goes higher still.
// Tested in raiseApprovals.test.js.
export const RAISE_APPROVALS_KEY = 'landstar_raiseApprovals';
const DAY_MS = 24 * 60 * 60 * 1000;

// The same load and the same competitor rate = the same question.
export const approvalKey = item => [item.kind, item.customer || '', item.loadId || item.landstarLoadId || item.lane || '', Math.round(Number(item.competitorRate) || 0)].join('|');

// A held report from the bots -> a list item. match: the TMS load it belongs to ({ customer, load }) or null.
export function approvalFromReport(report, match, now = Date.now()) {
  const item = {
    kind: report.sweep ? 'sweep' : 'export',
    customer: match?.customer || '',
    loadId: match ? String(match.load.id) : '',
    landstarLoadId: String(report.landstarLoadId || match?.load?.landstarLoadId || ''),
    lane: report.lane || '',
    from: Number(report.from) || 0,
    to: Number(report.to) || 0,
    competitor: report.competitor || '',
    competitorRate: Number(report.competitorRate) || 0,
    posting: report.posting || null,
    at: now
  };
  return { ...item, id: approvalKey(item) };
}

// Adds new questions. Already asked (same load and rate), or denied at that rate or more: left out. A load asked
// again at a higher rate replaces its older question. Items older than a day go.
export function addApprovals(list, items, denied = {}, now = Date.now()) {
  let next = (list || []).filter(item => now - (item.at || 0) < DAY_MS);
  for (const item of items) {
    const sameLoad = other => other.kind === item.kind && other.customer === item.customer
      && (other.loadId || other.landstarLoadId || other.lane) === (item.loadId || item.landstarLoadId || item.lane);
    const deniedAt = Number(denied[approvalKey({ ...item, competitorRate: 0 })]) || 0;
    if (deniedAt && item.competitorRate <= deniedAt) continue;
    if (next.some(other => sameLoad(other) && other.competitorRate >= item.competitorRate)) continue;
    next = [...next.filter(other => !sameLoad(other)), item];
  }
  return next;
}

// Remember a denial per load (key without the rate): only a higher rate asks again.
export function denyApproval(denied, item) {
  return { ...(denied || {}), [approvalKey({ ...item, competitorRate: 0 })]: Number(item.competitorRate) || 0 };
}

// An approved export: the load takes their rate + $25 and posts again (the hold no longer applies: no gap).
export function approvedExportLoad(load, item) {
  return {
    ...load,
    rateInput: String(item.to),
    rateSource: 'approved-raise',
    landstarExportedAt: undefined,
    approvedRaise: { at: new Date().toISOString(), from: item.from, to: item.to, competitor: item.competitor }
  };
}
