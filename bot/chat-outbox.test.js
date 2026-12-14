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

test("each offer knows its agent; teammates' offers become their own cloud rows (Daniel 2026-12-14)", () => {
  const { offerOwnerId, teammateOfferRows, TMS_OWNER_ID } = require('./chat-outbox');
  const olga = 'd78b5b34-c585-4424-9b96-5621b8a4af0b';
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'outbox-'));
  const mine = addToOutbox({ kind: 'rxo', text: 'Offer on load #1: $3,200.', key: 'k1', by: TMS_OWNER_ID }, T + 1000, folder).item;
  const hers = addToOutbox({ kind: 'rxo', text: 'ANP (Olga Castro): Offer on load #2: $1,500.', key: 'k2', by: olga.toUpperCase() }, T + 2000, folder).item;
  const handMade = addToOutbox({ kind: 'para', text: 'ANP (Olga Castro): Offer on load #3: $900.', key: 'k3', by: olga, manual: true, loadId: '3' }, T + 3000, folder).item;
  assert.equal(hers.by, olga, 'stored in lower case');
  assert.equal(addToOutbox({ kind: 'rxo', text: 'x', key: 'k4', by: 'olga' }, T, folder).item.by, undefined, 'only a real user id');
  assert.equal(offerOwnerId(mine), TMS_OWNER_ID);
  assert.equal(offerOwnerId(hers), olga);
  assert.equal(offerOwnerId({ text: 'Offer on load #5: $1.' }), TMS_OWNER_ID, 'older offer without a sender, no name in front: Daniel');
  assert.equal(offerOwnerId({ text: 'SNB (Ivan Lopez): Offer on load #5: $1.' }), '', 'older teammate offer: sender unknown');
  const rows = teammateOfferRows(listOutbox(T + 4000, folder));
  assert.deepEqual(rows.map(row => [row.key, row.user_id]), [['k2', olga], ['k3', olga]], "Daniel's own and unknown senders stay off the cloud");
  assert.equal(rows[1].item.state, 'manual');
  assert.equal('by' in rows[0].item || 'name' in rows[0].item, false);
  assert.deepEqual(teammateOfferRows([{ kind: 'team', text: 'x', key: 't', by: olga }]), [], 'team messages are not offers');
});
