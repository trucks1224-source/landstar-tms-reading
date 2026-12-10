import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBotStatusSummary, describeBotStatus } from './botStatusSummary.js';

const now = Date.parse('2026-12-09T23:45:00Z');
const health = { worst: 'bad', rows: [
  { id: 'upload', label: 'Posting bot', level: 'ok', detail: 'Waiting for the rate worker: 6 export(s) pending.' },
  { id: 'rates', label: 'Rate worker', level: 'bad', detail: 'Not running', fix: 'The watchdog brings it back within about a minute.' }
] };
const status = { state: 'logged-in', message: 'Waiting for the rate worker', progress: { uploaded: 24, waiting: 6 },
  errorDrafts: [{ at: now - 60000, customer: 'COOLM 2698845', lane: 'Blytheville, AR -> Grapeland, TX', reasons: ['Invalid TMS Customer'], action: 'deleted' }] };
const activity = [
  { file: 'Landstar_Bulk_Para_1522166___HAZ.xlsx', customer: 'Para 1522166 - HAZ', stage: 'review', label: 'Being uploaded, or needs a look', changedAt: now - 120000,
    steps: [{ time: '18:50:01', text: 'ERROR ! Submission outcome unknown: ... validateBatch/370474 -> 500' }] },
  { file: 'Landstar_Bulk_R_X_O_2429200___VAN_5of10.xlsx', customer: 'R X O 2429200 - VAN', stage: 'uploaded', label: 'Uploaded to Landstar', changedAt: now - 300000, steps: [] }
];

test('the summary keeps the bots, the upload bot, the latest files (newest first) and refused loads', () => {
  const summary = buildBotStatusSummary({ health, status, activity, now });
  assert.equal(summary.bots.length, 2);
  assert.equal(summary.upload.waiting, 6);
  assert.deepEqual(summary.recent.map(item => item.customer), ['Para 1522166 - HAZ', 'R X O 2429200 - VAN']);
  assert.equal(summary.errors[0].reasons[0], 'Invalid TMS Customer');
});

test('the assistant reads it as plain lines, and an old summary says the bot computer may be off', () => {
  const summary = buildBotStatusSummary({ health, status, activity, now });
  const text = describeBotStatus(summary, now + 30000).join('\n');
  assert.match(text, /Rate worker: bad - Not running \(fix: The watchdog brings it back/);
  assert.match(text, /Para_1522166___HAZ.*500/);
  assert.match(text, /COOLM 2698845 Blytheville, AR -> Grapeland, TX: Invalid TMS Customer/);
  assert.match(describeBotStatus(summary, now + 20 * 60000)[0], /20 minutes ago: the bot computer may be off/);
  assert.deepEqual(describeBotStatus(null), ['No bot status from the bot computer yet.']);
});
