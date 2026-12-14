// 💬 Replies the chat bot read under offers (bot/chat-outbox.js addReplies; Daniel 2026-12-14). Tested in
// chatReplies.test.js.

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

// The plain offer message for a load the TMS does not have (the panel's Add an offer).
export function manualOfferText(loadId, rate, note = '') {
  const money = `$${Math.round(Number(rate) || 0).toLocaleString('en-US')}`;
  const extra = String(note || '').trim();
  return `Offer on load #${String(loadId).replace(/\D/g, '')}: ${money}.${extra ? ` ${extra.replace(/\.?$/, '.')}` : ''}`;
}
