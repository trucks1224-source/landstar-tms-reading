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

// "covered" from the chat (Daniel 2026-12-15: "remove offers that are already covered"): the customer
// answers an offer whose load is gone with "covered" or "cov". Only a short message that says just that
// counts: "not covered yet", "is it covered?" and "covered at 2800 if he can be there at 8" do not.
const COVERED_WORDS = /^(?:(?:sorry|already|just|it'?s|its|this(?: one)?(?: is)?|that(?: one)?(?: is)?|load(?: is)?)[, ]+)*(?:cov|covrd|cvd|cvrd|covered|gone)(?:[, ]+(?:already|now|sorry|thanks|thank you|ty))*$/i;
export function isCoveredReply(text) {
  const words = String(text || '').trim().replace(/[.!]+$/, '').replace(/\s+/g, ' ');
  return words.length > 0 && words.length <= 40 && COVERED_WORDS.test(words);
}

// The reply that says an offer's load is covered, or null.
export function coveredReply(item) {
  return (item?.replies || []).find(reply => isCoveredReply(reply?.text)) || null;
}

// The offers to leave out of the list: covered ones whose "covered" reply has been looked at already
// (seen: the reply keys this browser has shown). A fresh "covered" stays on the list once, so it is news
// before it is gone. -> a Set of offer names/keys.
export const offerId = item => item?.name || item?.key || '';
export function coveredAndSeen(items, seen) {
  const out = new Set();
  for (const item of items || []) {
    const reply = coveredReply(item);
    if (reply && seen?.has(reply.key)) out.add(offerId(item));
  }
  return out;
}

// Loads to take off Landstar because the chat said "covered" (Daniel 2026-12-15, "you can do one through 4":
// covered in the chat removes the load from Landstar by itself). The same as the load's 🚫 Covered button, for
// an offer of the last day whose "covered" came after it, on a load that is still open, posted on Landstar
// and not already sent to removal. findLoad(item) -> { customer, load } or null; skip(customer) leaves an
// account out (a teammate's list). -> [{ customer, load, offer, reply }], one per load.
export const COVERED_REMOVAL_WINDOW_MS = 24 * 60 * 60 * 1000;
export function coveredRemovals(items, findLoad, { now = Date.now(), skip = () => false } = {}) {
  const out = [];
  const taken = new Set();
  for (const item of items || []) {
    const reply = coveredReply(item);
    if (!reply || item.state === 'failed' || item.state === 'queued') continue;
    if (!(now - Number(item.at) < COVERED_REMOVAL_WINDOW_MS)) continue;
    if (Number(reply.at) && Number(item.at) && Number(reply.at) < Number(item.at)) continue;
    const found = findLoad ? findLoad(item) : null;
    if (!found?.load || skip(found.customer)) continue;
    const { customer, load } = found;
    const id = `${customer}|${load.id}`;
    if (taken.has(id)) continue;
    if (String(load.status || '').toUpperCase() === 'BOOKED' || !load.landstarPosting || load.landstarRemoval?.state) continue;
    taken.add(id);
    out.push({ customer, load, offer: item, reply });
  }
  return out;
}

// A counter in the chat (Daniel 2026-12-15, "you can do one through 4": show the customer's counter on the
// load with one tap to answer). RXO answers an offer with "Order # 24997300 Browns Summit, NC → Grand
// Prairie, TX - 2800", "countered at 1500", "can do 2800" or just "950". -> { amount, reply } for the newest
// reply that names a rate, or null. A covered offer has no counter; a load number is never a rate.
const COUNTER_AMOUNT = /(?:^|\s-\s*|\bat\s+|@\s*|\bdo\s+|\bfor\s+|\bcounter(?:ed)?\s+(?:at\s+)?)\$?(\d{1,2},\d{3}|\d{3,5})(?:\.\d{2})?\s*$/i;
export function chatCounter(item) {
  if (!item || coveredReply(item)) return null;
  const replies = [...(item.replies || [])].sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
  for (const reply of replies) {
    const text = String(reply?.text || '').trim().replace(/[.!]+$/, '');
    const found = text.match(COUNTER_AMOUNT);
    if (!found) continue;
    const amount = Number(found[1].replace(/,/g, ''));
    if (amount < 300 || amount > 15000) continue;
    if (String(item.loadId || '') === String(amount)) continue;
    return { amount, reply };
  }
  return null;
}

// The customer and load an offer sent from a load is about, read from its own key
// ("offer|<customer>|<load id>|<when>"); a DAT load has no number to look it up by. -> { customer, loadId } or null.
export function offerTarget(item) {
  const parts = String(item?.key || '').split('|');
  if (parts[0] !== 'offer' || parts.length < 4) return null;
  const customer = parts.slice(1, -2).join('|');
  const loadId = parts[parts.length - 2];
  return customer && loadId ? { customer, loadId } : null;
}

// The rate in an offer's own words ("Offer on load #1 A → B: $3,880." -> 3880), 0 when it has none.
export function offerRate(text) {
  const found = String(text || '').match(/:\s*\$([\d,]+(?:\.\d+)?)/);
  return found ? Math.round(Number(found[1].replace(/,/g, '')) || 0) : 0;
}

// The plain offer message for a load the TMS does not have (the panel's Add an offer).
export function manualOfferText(loadId, rate, note = '') {
  const money = `$${Math.round(Number(rate) || 0).toLocaleString('en-US')}`;
  const extra = String(note || '').trim();
  return `Offer on load #${String(loadId).replace(/\D/g, '')}: ${money}.${extra ? ` ${extra.replace(/\.?$/, '.')}` : ''}`;
}
