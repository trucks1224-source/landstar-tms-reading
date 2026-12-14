import test from 'node:test';
import assert from 'node:assert/strict';

test('the report carries the newest export files and the board under the bot code (12/12 SNB check)', async () => {
  const { makeReport } = await import('./_lib/teamBotCloud.js');
  const report = makeReport({ state: 'logged-in', activityExports: [{ file: 'Landstar_Bulk_R_X_O_2429200___SNB.xlsx', customer: 'R X O 2429200 - SNB', stage: 'uploaded', label: 'Uploaded to Landstar', exportedAt: 5 }], boardPostings: { at: 9, postings: { a: { loadId: '194000001' }, b: { loadId: '194000002' } } } }, 10);
  assert.deepEqual(report.exports.map(item => item.stage), ['uploaded']);
  assert.deepEqual(report.board, { at: 9, count: 2, ids: ['194000001', '194000002'] });
  assert.equal(makeReport({ state: 'off' }, 10).board, undefined);
});

test('a bot report keeps which code the bot runs and since when (12/13)', async () => {
  const { makeReport } = await import('./_lib/teamBotCloud.js');
  const report = makeReport({ state: 'logged-in', message: 'Watching for exports', code: '0123456789ab', startedAt: 1797180000000 }, 1797181000000, 'MSI');
  assert.equal(report.code, '0123456789ab');
  assert.equal(report.startedAt, 1797180000000);
  const old = makeReport({ state: 'logged-in', code: 'not a fingerprint <script>' }, 1797181000000, 'MSI');
  assert.equal('code' in old, false);
  assert.equal('startedAt' in old, false);
});

test('a bot report keeps a code for each file and how its last update check went (12/14)', async () => {
  const { makeReport } = await import('./_lib/teamBotCloud.js');
  const report = makeReport({
    state: 'logged-in',
    codeFiles: { 'upload.js': '0123abcd', 'gone.js': 'missing', '../evil.js': '0123abcd', 'bad.js': '<b>' },
    updateCheck: { at: 7, result: 'failed', error: 'team-files.json: HTTP 500' }
  }, 10);
  assert.deepEqual(report.codeFiles, { 'upload.js': '0123abcd', 'gone.js': 'missing' });
  assert.deepEqual(report.updateCheck, { at: 7, result: 'failed', error: 'team-files.json: HTTP 500' });
  const plain = makeReport({ state: 'logged-in', updateCheck: { at: 7, result: 'whatever' } }, 10);
  assert.equal('codeFiles' in plain, false);
  assert.equal('updateCheck' in plain, false);
});

test('a bot report keeps the NEWEST 15 export files (12/14: it kept the 15 oldest of a busy day)', async () => {
  const { reportExports } = await import('./_lib/teamBotCloud.js');
  // The bot lists them newest first (bot/activity.js).
  const list = Array.from({ length: 40 }, (_, index) => ({ file: `f${index}.xlsx`, customer: 'X', stage: 'uploaded', label: 'Uploaded to Landstar', exportedAt: 1000 - index, changedAt: 1000 - index }));
  const kept = reportExports(list);
  assert.equal(kept.length, 15);
  assert.deepEqual(kept.map(item => item.file), list.slice(0, 15).map(item => item.file));
  assert.deepEqual(reportExports(list.slice().reverse()).map(item => item.file), list.slice(0, 15).map(item => item.file), 'whatever order they come in');
});
