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
