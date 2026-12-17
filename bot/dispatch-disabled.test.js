const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dispatch-disabled-'));
process.env.MG_QUEUE_FILE = path.join(dir, 'queue.json');
const { runMercuryGateJob, runNextMercuryGateJob, hasDueMercuryGateJob } = require('./mercurygate-job');
const { enqueueMercuryGate } = require('./status-server');

test('disabled dispatch rejects new jobs and cannot run existing jobs or direct dispatch', async () => {
  const queue = JSON.stringify([{ loadId: '2283184', step: 'booked', mode: 'save' }]);
  fs.writeFileSync(process.env.MG_QUEUE_FILE, queue);
  // 12/14: the RXO reference-only job has its own switch; a dispatch job (stops, notes, PDF) is still
  // refused: with every switch off it is an error, and with only the reference switch on it is not queued.
  assert.throws(() => enqueueMercuryGate([{ loadId: '2283184', freightBill: '4431900' }], { dispatch: false, referenceMode: 'off', deliveryMode: 'off', voidMode: 'off', chargesMode: 'off', syncMode: 'off' }), /dispatch is disabled/i);
  enqueueMercuryGate([{ loadId: '2283185', freightBill: '4431900', step: 'booked', mode: 'save' }, { loadId: '2283186', freightBill: '4431901', step: 'pickedUp', mode: 'save' }], { dispatch: false, referenceMode: 'practice', deliveryMode: 'practice' });
  assert.equal(fs.readFileSync(process.env.MG_QUEUE_FILE, 'utf8').includes('228318' + '5'), false, 'a dispatch job is never queued');
  fs.writeFileSync(process.env.MG_QUEUE_FILE, queue);
  assert.equal(hasDueMercuryGateJob(), false);
  assert.equal(await runNextMercuryGateJob(null), undefined);
  await assert.rejects(runMercuryGateJob(null, { loadId: '2283184' }), /dispatch is disabled/i);
  assert.equal(fs.readFileSync(process.env.MG_QUEUE_FILE, 'utf8'), queue);
});

test('direct dispatch CLI exits before opening a browser', () => {
  const result = spawnSync(process.execPath, [path.join(__dirname, 'mercurygate-job.js'), '2283184', 'test', '--save'], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /dispatch is disabled/i);
});

test.after(() => {
  fs.rmSync(process.env.MG_QUEUE_FILE, { force: true });
  fs.rmdirSync(dir);
});
