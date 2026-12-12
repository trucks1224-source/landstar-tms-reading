import test from 'node:test';
import assert from 'node:assert/strict';

test('the report carries the newest export files and the board under the bot code (12/12 SNB check)', async () => {
  const { makeReport } = await import('./_lib/teamBotCloud.js');
  const report = makeReport({ state: 'logged-in', activityExports: [{ file: 'Landstar_Bulk_R_X_O_2429200___SNB.xlsx', customer: 'R X O 2429200 - SNB', stage: 'uploaded', label: 'Uploaded to Landstar', exportedAt: 5 }], boardPostings: { at: 9, postings: { a: { loadId: '194000001' }, b: { loadId: '194000002' } } } }, 10);
  assert.deepEqual(report.exports.map(item => item.stage), ['uploaded']);
  assert.deepEqual(report.board, { at: 9, count: 2, ids: ['194000001', '194000002'] });
  assert.equal(makeReport({ state: 'off' }, 10).board, undefined);
});
