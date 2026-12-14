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

test('a hand-made offer is written down, never sent; replies are added once each (12/14)', () => {
  const { addReplies, offerLoadId } = require('./chat-outbox');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'outbox-'));
  const manual = addToOutbox({ kind: 'rxo', text: 'Offer on load #24950817: $2,800.', key: 'manual|rxo|24950817|1', manual: true }, T + 1000, folder);
  assert.equal(manual.item.state, 'manual');
  assert.equal(manual.item.loadId, '24950817');
  assert.equal(listOutbox(T + 2000, folder).filter(item => item.state === 'queued').length, 0, 'nothing for the bot to send');
  assert.equal(offerLoadId('SNB (Ivan Lopez): Offer on load #24924873 RICHMOND HILL, GA'), '24924873');
  assert.equal(addReplies(manual.item.name, [{ key: 'm1', text: 'can you do 2500?', from: 'Tyler' }, { key: 'm1', text: 'dup' }], T + 3000, folder), 1);
  assert.equal(addReplies(manual.item.name, [{ key: 'm1', text: 'can you do 2500?' }, { key: 'm2', text: 'booked' }], T + 4000, folder), 1);
  const saved = listOutbox(T + 5000, folder)[0];
  assert.deepEqual(saved.replies.map(reply => reply.text), ['can you do 2500?', 'booked']);
  assert.equal(addToOutbox({ kind: 'ch', text: 'Offer on load #593: $1.', key: 'ch|1' }, T + 6000, folder).queued, true, "Josh's Hangout offers are accepted");
});
