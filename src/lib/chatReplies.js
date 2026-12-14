// 💬 Replies the chat bot read under offers (bot/chat-outbox.js addReplies; Daniel 2026-12-14). Tested in
// chatReplies.test.js.
import { TMS_OWNER_ID } from './teamAdmin.js';

// How many replies are new: not in `seen` (a Set of reply keys, kept in this browser).
export function unreadReplyCount(items, seen) {
  let count = 0;
  for (const item of items || []) for (const reply of item?.replies || []) if (!seen?.has(reply.key)) count++;
  return count;
}

// Every reply key, to mark them all seen when the panel opens.
export function replyKeys(items) {
  return (items || []).flatMap(item => (item?.replies || []).map(reply => reply.key)).filter(Boolean);
}

// The replies to one offer on a load (load.offer.key), for the load's offer box.
export function repliesForOffer(items, offerKey) {
  if (!offerKey) return [];
  return (items || []).find(item => item?.key === offerKey)?.replies || [];
}

// Only the offers this agent sent (Daniel 2026-12-14: "I only want to see my offers"). An offer carries its
// sender's user id in `by`; an older one without it is a teammate's when its text starts "SNB (Ivan Lopez): ".
const TEAMMATE_TEXT = /^[A-Z]{2,4}(?:\s*\([^)]{1,40}\))?:\s/;
export function ownOffers(items, userId) {
  if (!Array.isArray(items)) return items;
  const me = String(userId || '').toLowerCase();
  return items.filter(item => item && item.kind !== 'team'
    && (item.by ? String(item.by).toLowerCase() === me : me === TMS_OWNER_ID && !TEAMMATE_TEXT.test(String(item.text || ''))));
}

// The plain offer message for a load the TMS does not have (the panel's Add an offer).
export function manualOfferText(loadId, rate, note = '') {
  const money = `$${Math.round(Number(rate) || 0).toLocaleString('en-US')}`;
  const extra = String(note || '').trim();
  return `Offer on load #${String(loadId).replace(/\D/g, '')}: ${money}.${extra ? ` ${extra.replace(/\.?$/, '.')}` : ''}`;
}
