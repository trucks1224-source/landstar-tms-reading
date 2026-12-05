const test = require('node:test');
const assert = require('node:assert/strict');
const { planUpdate } = require('./self-update');

const ready = { off: false, branch: 'main', behind: 2, ahead: 0, dirty: false, busy: false };

test('updates when GitHub is ahead and nothing here would be lost', () => {
  assert.equal(planUpdate(ready).action, 'update');
  assert.equal(planUpdate({ ...ready, behind: 0 }).action, 'none');
});

test('never updates over work on this computer, another branch, or when turned off', () => {
  assert.equal(planUpdate({ ...ready, dirty: true }).action, 'skip');
  assert.equal(planUpdate({ ...ready, ahead: 1 }).action, 'skip');
  assert.equal(planUpdate({ ...ready, branch: 'claude/x' }).action, 'skip');
  assert.equal(planUpdate({ off: true }).action, 'none');
});

test('waits while the upload bot is busy', () => {
  assert.deepEqual(planUpdate({ ...ready, busy: true }), { action: 'wait', reason: 'the upload bot is busy' });
});
