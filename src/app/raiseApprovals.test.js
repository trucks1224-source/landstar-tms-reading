import assert from 'node:assert/strict';
import test from 'node:test';
import { approvalFromReport, addApprovals, denyApproval, approvedExportLoad, approvalKey } from './raiseApprovals.js';

const now = Date.parse('2026-12-16T21:00:00Z');
const match = { customer: 'R X O 2429200 - VAN', load: { id: '32295442', landstarLoadId: '' } };
const report = { lane: 'Bolingbrook, IL -> Missoula, MT', from: 4045, to: 5575, competitor: 'UNT', competitorRate: 5550, held: true };

test('held loads become one list; the same question is not asked twice (Daniel 12/16)', () => {
  const a = approvalFromReport(report, match, now);
  assert.equal(a.kind, 'export');
  assert.equal(a.to, 5575);
  let list = addApprovals([], [a], {}, now);
  list = addApprovals(list, [approvalFromReport(report, match, now + 1000)], {}, now + 1000);
  assert.equal(list.length, 1);
  // The other agent goes higher: the question is replaced, not added.
  list = addApprovals(list, [approvalFromReport({ ...report, competitorRate: 6000, to: 6025 }, match, now + 2000)], {}, now + 2000);
  assert.deepEqual(list.map(item => item.competitorRate), [6000]);
  // A day later it is gone.
  assert.deepEqual(addApprovals(list, [], {}, now + 25 * 3600 * 1000), []);
});

test('a denied load comes back only when the other agent goes higher still', () => {
  const a = approvalFromReport(report, match, now);
  const denied = denyApproval({}, a);
  assert.deepEqual(addApprovals([], [a], denied, now), []);
  assert.equal(addApprovals([], [approvalFromReport({ ...report, competitorRate: 5600 }, match, now)], denied, now).length, 1);
});

test('a sweep bump keeps its Landstar # so the bot can raise it once approved', () => {
  const s = approvalFromReport({ ...report, sweep: true, landstarLoadId: '194851321' }, match, now);
  assert.equal(s.kind, 'sweep');
  assert.equal(s.landstarLoadId, '194851321');
  assert.notEqual(approvalKey(s), approvalKey(approvalFromReport(report, match, now)));
});

test('approving an export sets their rate + $25 and lets the load export again', () => {
  const load = approvedExportLoad({ id: '1', rateInput: '4045', rateSource: 'dat-api', landstarExportedAt: '2026-12-16T20:00:00Z' }, approvalFromReport(report, match, now));
  assert.equal(load.rateInput, '5575');
  assert.equal(load.rateSource, 'approved-raise');
  assert.equal(load.landstarExportedAt, undefined);
  assert.equal(load.approvedRaise.competitor, 'UNT');
});
