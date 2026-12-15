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

// Daniel 2026-12-15: "remove offers that are already covered".
test('a covered offer: only a short message that says just "covered" counts', async () => {
  const { isCoveredReply, coveredReply, coveredAndSeen, offerId } = await import('./chatReplies.js');
  for (const text of ['covered', 'cov', 'Covered.', 'COV!', "it's covered", 'this one is covered', 'load is covered', 'already covered', 'covered sorry', 'covered, thanks', 'gone', 'cvrd']) {
    assert.equal(isCoveredReply(text), true, text);
  }
  for (const text of ['', 'not covered yet', 'is it covered?', 'covered at 2800 if he can be there at 8', 'Order # 24997300 Browns Summit, NC → Grand Prairie, TX - 2800', 'checking', 'recover', 'coverage', 'he counted me back at 3200', 'any luck on these']) {
    assert.equal(isCoveredReply(text), false, text);
  }
  const open = { name: 'a.json', text: 'Offer on load #1 A → B: $1,000.', replies: [{ key: 'r1', text: 'Order # 1 A → B - 900' }] };
  const fresh = { name: 'b.json', text: 'Offer on load #2 A → B: $1,000.', replies: [{ key: 'r2', text: 'checking' }, { key: 'r3', text: 'covered' }] };
  const old = { name: 'c.json', text: 'Offer on load #3 A → B: $1,000.', replies: [{ key: 'r4', text: 'cov' }] };
  assert.equal(coveredReply(open), null);
  assert.equal(coveredReply(fresh).key, 'r3');
  assert.equal(coveredReply({ replies: [] }), null);
  // A "covered" he has not looked at yet stays on the list once; after that the offer is left out.
  const seen = new Set(['r1', 'r4']);
  assert.deepEqual([...coveredAndSeen([open, fresh, old], seen)], ['c.json']);
  assert.deepEqual([...coveredAndSeen([open, fresh, old], new Set(['r3', 'r4']))], ['b.json', 'c.json']);
  assert.deepEqual([...coveredAndSeen(null, seen)], []);
  assert.equal(offerId({ key: 'k' }), 'k');
});

test('an offer names its own load (a DAT load has no number) and its rate', async () => {
  const { offerTarget, offerRate } = await import('./chatReplies.js');
  assert.deepEqual(offerTarget({ key: 'offer|R X O 2429200 - Flat|32332720|1797348016331' }), { customer: 'R X O 2429200 - Flat', loadId: '32332720' });
  assert.deepEqual(offerTarget({ key: 'offer|R X O 2429200 - VAN|DAT-1T7N2QI|1797348016331' }), { customer: 'R X O 2429200 - VAN', loadId: 'DAT-1T7N2QI' });
  assert.deepEqual(offerTarget({ key: 'offer|Odd | name|55555|1797348016331' }), { customer: 'Odd | name', loadId: '55555' });
  assert.equal(offerTarget({ key: 'manual|rxo|24950817|1797348016331' }), null, 'an offer typed in by number is looked up by that number');
  assert.equal(offerTarget({}), null);
  assert.equal(offerRate('Offer on load #24997300 BROWNS SUMMIT, NC → GRAND PRAIRIE, TX: $3,880.'), 3880);
  assert.equal(offerRate('SNB (Ivan Lopez): Offer on load #24992862 POOLER, GA → INDIANOLA, MS: $2,114. Driver empty now.'), 2114);
  assert.equal(offerRate('Offer on load #1: $950.'), 950);
  assert.equal(offerRate('no rate here'), 0);
});

test('covered in the chat: which loads come off Landstar by themselves', async () => {
  const { coveredRemovals } = await import('./chatReplies.js');
  const now = Date.parse('2026-12-15T19:00:00Z');
  const hour = 3600000;
  const posting = { originZip: '1' };
  const loads = {
    a: { id: 'a', status: 'OPEN', landstarPosting: posting },
    b: { id: 'b', status: 'BOOKED', landstarPosting: posting },
    c: { id: 'c', status: 'OPEN' },
    d: { id: 'd', status: 'OPEN', landstarPosting: posting, landstarRemoval: { state: 'queued' } },
    e: { id: 'e', status: 'OFFER', landstarPosting: posting },
    t: { id: 't', status: 'OPEN', landstarPosting: posting }
  };
  const offer = (name, loadId, extra = {}) => ({ name, loadId, state: 'sent', at: now - hour, replies: [{ key: `r-${name}`, text: 'covered', at: now - 30 * 60000 }], ...extra });
  const items = [
    offer('1', 'a'), offer('1b', 'a'),
    offer('2', 'b'), offer('3', 'c'), offer('4', 'd'), offer('5', 'e', { replies: [{ key: 'x', text: 'checking', at: now }] }),
    offer('6', 'e', { at: now - 30 * hour }),
    offer('7', 'e', { replies: [{ key: 'old', text: 'cov', at: now - 2 * hour }] }),
    offer('8', 'e', { state: 'failed' }),
    offer('9', 't'),
    offer('10', 'zzz')
  ];
  const findLoad = item => (loads[item.loadId] ? { customer: item.loadId === 't' ? 'R X O 2429200 - SNB' : 'R X O 2429200 - VAN', load: loads[item.loadId] } : null);
  const out = coveredRemovals(items, findLoad, { now, skip: customer => /SNB/.test(customer) });
  assert.deepEqual(out.map(entry => `${entry.load.id} by ${entry.offer.name}`), ['a by 1'],
    'only the open, posted load once; never booked, unposted, already removing, no "covered", too old, a "covered" from before the offer, a failed offer or a teammate list');
});

test('a counter in the chat: the rate the customer answered with', async () => {
  const { chatCounter } = await import('./chatReplies.js');
  const item = (...texts) => ({ loadId: '24997300', replies: texts.map((text, index) => ({ key: `r${index}`, text, at: index + 1, from: 'Rep' })) });
  assert.equal(chatCounter(item('Order # 24997300 Browns Summit, NC → Grand Prairie, TX - 2800')).amount, 2800);
  assert.equal(chatCounter(item('countered at 1500')).amount, 1500);
  assert.equal(chatCounter(item('can do $2,800.')).amount, 2800);
  assert.equal(chatCounter(item('950')).amount, 950);
  assert.equal(chatCounter(item('checking', 'Order # 24997300 A, NC → B, TX - 2800', 'He counted me back at 3200')).amount, 3200, 'the newest one');
  assert.equal(chatCounter(item('2800', 'covered')), null, 'covered: no counter');
  for (const text of ['checking', 'any luck on these', 'this too', '24997300', 'need it at 8 AM tomorrow', '1', 'can do 99999']) {
    assert.equal(chatCounter(item(text)), null, text);
  }
  assert.equal(chatCounter(null), null);
});
