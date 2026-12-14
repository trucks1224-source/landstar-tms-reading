import test from 'node:test';
import assert from 'node:assert/strict';
import { unreadReplyCount, replyKeys, repliesForOffer, manualOfferText } from './chatReplies.js';

test('chat replies: new count, keys, the replies of one offer, and a manual offer message (12/14)', () => {
  const items = [
    { key: 'offer|RXO|1|1', replies: [{ key: 'm1', text: 'booked' }, { key: 'm2', text: 'thanks' }] },
    { key: 'manual|rxo|2|2', replies: [{ key: 'm3', text: 'can you do 2500?' }] },
    { key: 'offer|RXO|3|3' }
  ];
  assert.equal(unreadReplyCount(items, new Set(['m1'])), 2);
  assert.deepEqual(replyKeys(items), ['m1', 'm2', 'm3']);
  assert.equal(repliesForOffer(items, 'manual|rxo|2|2')[0].text, 'can you do 2500?');
  assert.deepEqual(repliesForOffer(items, ''), []);
  assert.equal(manualOfferText('24950817', 2800, 'Can pick up 8 AM'), 'Offer on load #24950817: $2,800. Can pick up 8 AM.');
  assert.equal(manualOfferText('#249-50817', 2800.4), 'Offer on load #24950817: $2,800.');
});

test('each agent sees only their own offers (Daniel 2026-12-14)', async () => {
  const { ownOffers } = await import('./chatReplies.js');
  const daniel = '1ad2f272-4490-4fe8-9c7d-bd692e107f8a';
  const olga = 'd78b5b34-c585-4424-9b96-5621b8a4af0b';
  const items = [
    { key: 'a', kind: 'rxo', text: 'Offer on load #1: $3,200.', by: daniel },
    { key: 'b', kind: 'rxo', text: 'ANP (Olga Castro): Offer on load #2: $1,500.', by: olga },
    { key: 'c', kind: 'rxo', text: 'Offer on load #3: $2,000.' },
    { key: 'd', kind: 'rxo', text: 'SNB (Ivan Lopez): Offer on load #4: $2,000.' },
    { key: 'e', kind: 'team', text: 'hello', by: daniel }
  ];
  assert.deepEqual(ownOffers(items, daniel).map(item => item.key), ['a', 'c']);
  assert.deepEqual(ownOffers(items, olga).map(item => item.key), ['b']);
  assert.deepEqual(ownOffers(items, olga.toUpperCase()).map(item => item.key), ['b']);
  assert.equal(ownOffers(null, daniel), null, 'still loading stays loading');
});
