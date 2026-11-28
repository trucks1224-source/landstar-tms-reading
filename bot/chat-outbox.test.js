const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { listOutbox, addToOutbox, markOutbox } = require('./chat-outbox');
const T = 1795890000000; // a real clock time (message file names carry it)

test('an offer is queued once, then marked sent; nothing is queued twice', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'outbox-'));
  const first = addToOutbox({ kind: 'rxo', text: 'Offer on load #1: $3,200.', key: 'offer|RXO|1|111' }, T + 1000, folder);
  assert.equal(first.queued, true);
  const again = addToOutbox({ kind: 'rxo', text: 'Offer on load #1: $3,200.', key: 'offer|RXO|1|111' }, T + 2000, folder);
  assert.equal(again.queued, false, 'same offer: not queued again');
  assert.equal(listOutbox(T + 3000, folder).filter(item => item.state === 'queued').length, 1);
  markOutbox(first.item.name, 'sent', '', T + 4000, folder);
  assert.equal(listOutbox(T + 5000, folder)[0].state, 'sent');
  assert.equal(addToOutbox({ kind: 'rxo', text: 'x', key: 'offer|RXO|1|111' }, T + 6000, folder).queued, false, 'already sent: not again');
});

test('bad messages are refused', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'outbox-'));
  assert.throws(() => addToOutbox({ kind: 'email', text: 'x', key: 'k' }, 1, folder), /Unknown chat/);
  assert.throws(() => addToOutbox({ kind: 'rxo', text: ' ', key: 'k' }, 1, folder), /Empty message/);
});
