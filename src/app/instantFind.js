// ⚡ Instant open (Daniel 2026-12-10, "Ideas to find loads faster on a call" -> "do these three ideas"):
// a load number, Landstar #, truck, driver, phone or lane typed or said to the assistant is looked up
// right here, with no wait for the AI. One load: it opens. A few: they show as buttons. A question
// or a request to do something ("post", "book", "who is on...") still goes to the AI.
// Tested in instantFind.test.js.
import { getLoadSearchEntries } from './search.js';

const ASKS = /\b(post|repost|unpost|book|booked|create|make|add|copy|set|change|raise|lower|delete|cancel|remove|text|call|send|email|mark|put|move|how|what|whats|which|who|whos|when|where|why|is|are|does|did|can|could|should|tell|show me all|every|all|count|best|highest|lowest|cheapest|rate on|pays?)\b/i;
const FILLER = /^(?:please\s+)?(?:open|find|pull up|bring up|look up|go to|search|search for|get)?\s*(?:the\s+)?(?:load\s*(?:number|#)?|order\s*(?:number|#)?|landstar\s*(?:number|#)?)?\s*/i;
const MAX_SHOWN = 8;

// The words, or '' when this is a question or request for the AI.
export function instantQuery(text) {
  const words = String(text || '').trim();
  if (!words || words.includes('?') || words.split(/\s+/).length > 9 || ASKS.test(words)) return '';
  return words.replace(FILLER, '').replace(/[.!]+$/, '').trim();
}

const statusRank = load => ({ OPEN: 0, OFFER: 1, BOOKED: 2, 'ON HOLD': 3 }[String(load?.status || 'OPEN').toUpperCase()] ?? 4);

// -> null (ask the AI) or { open: {customer, load} } or { list: [{customer, load}], count }.
export function instantFind(customerOrdersMap, text) {
  let query = instantQuery(text);
  if (!query || query.replace(/[^a-z0-9]/gi, '').length < 3) return null;
  // "truck 437029": the loads with that truck (the word alone sounded like the city Truckee).
  const truck = query.match(/^(?:truck|unit|tractor)\s*(?:number|#)?\s*([\d\s-]+)$/i)?.[1]?.replace(/\D/g, '');
  if (truck) query = truck;
  let entries = getLoadSearchEntries(customerOrdersMap || {}, '', query, true)
    .map(({ customer, order }) => ({ customer, load: order }));
  if (truck) entries = entries.filter(({ load }) => String(load.truck || '').replace(/\D/g, '') === truck);
  if (!entries.length) return null;
  // Covered and finished loads only when nothing else matches.
  const live = entries.filter(({ load }) => String(load.status || '').toUpperCase() !== 'ENT');
  const list = (live.length ? live : entries).sort((a, b) => statusRank(a.load) - statusRank(b.load));
  if (list.length === 1) return { open: list[0] };
  if (list.length > MAX_SHOWN * 4) return null;
  return { list: list.slice(0, MAX_SHOWN), count: list.length };
}
