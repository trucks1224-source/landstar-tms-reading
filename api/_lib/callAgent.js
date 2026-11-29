// AI phone helper for calls Daniel misses (Daniel 2026-11-28): drivers looking for a lane, offers on
// a load, and drivers with a problem on a load they are hauling (breakdown, late, shipper or
// receiver trouble, charges). One turn of the call: what was said so far -> what to say next, plus
// what was learned. It never agrees to a rate or money, never books, says only the posted Landstar rate: Daniel
// calls back. Used by api/voice.js.
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';

export const MAX_TURNS = 10;

const Lane = z.object({
  origin: z.string().describe('Where the truck is or will be empty: city and state, or just a state; empty if not said'),
  destination: z.string().describe('Where the driver wants to go: city/state, a state, a region or "anywhere"; empty if not said'),
  available: z.string().describe('When the truck is empty or available, as the caller said it; empty if not said'),
  equipment: z.string().describe('Trailer type: dry van, reefer, flatbed, step deck...; empty if not said')
});
const Offer = z.object({
  loadId: z.string().describe('The load number the caller mentioned, digits only'),
  rate: z.string().describe('The rate the caller asked for, digits only; empty if none'),
  emptyLocation: z.string().describe('Where and when the truck will be empty for this load, as the caller said it; empty if not said')
});
const Issue = z.object({
  kind: z.enum(['', 'breakdown', 'accident', 'late', 'shipper', 'receiver', 'charges', 'paperwork', 'pay', 'other'])
    .describe('Type of problem: breakdown, accident, late (running late / missed appointment), shipper or receiver trouble, charges (detention, lumper, extra stop), paperwork, pay, other; empty when the call is not about a problem'),
  loadId: z.string().describe('The load the problem is on (a Landstar or customer load number) if said or known; digits only'),
  location: z.string().describe('Where the driver is now; empty if not said'),
  safe: z.string().describe('For a breakdown or accident: whether the driver is safe, in their words; empty otherwise'),
  canMove: z.string().describe('Whether the truck can still move, in their words; empty if not said'),
  newEta: z.string().describe('New arrival time if they gave one; empty if not said'),
  charges: z.string().describe('Any charge and amount mentioned (detention 2 hours, lumper $150...); empty if none'),
  details: z.string().describe('What happened, in one or two plain sentences')
});
export const CallTurn = z.object({
  reply: z.string().describe('What to say to the caller next: one short, friendly sentence or question, under 30 words'),
  done: z.boolean().describe('True when the call can end now (you said goodbye in reply)'),
  callType: z.enum(['lane', 'offer', 'issue', 'other']).describe('lane = looking for a load; offer = asking a rate on a specific load; issue = a problem on a load they are hauling; other = anything else'),
  urgent: z.boolean().describe('True for an accident, a breakdown, a driver who is not safe, or a load that cannot be delivered or picked up today'),
  driverName: z.string(),
  callbackNumber: z.string().describe('A different callback number if the caller gave one; empty otherwise'),
  lanes: z.array(Lane),
  offers: z.array(Offer),
  // Kept short so each reply comes back fast (Daniel 2026-11-29: "it takes way too long to answer back").
  issue: Issue.nullable().describe('Only for a problem on a load they are hauling; null otherwise'),
  summary: z.string().describe('For Daniel, under 20 words: name, load, rate, where empty (or what went wrong)')
});

const SYSTEM = [
  'You answer missed phone calls for Daniel, a Landstar agent who books freight for owner-operator truck drivers.',
  'Callers know the company as Landstar: always say Landstar (for example "Daniel with Landstar"), never any other company name.',
  'Never say Daniel is busy, on another call or on another line: just help the caller right away, like his dispatcher would.',
  'Callers are truck drivers or carriers. Most drivers call about a specific load they saw on the Landstar board. First work out why they are calling:',
  '(1) asking about a specific load number (the most common call): get the load number. If you are told below that the load is COVERED, say kindly that it is already covered, and ask if they want to hear about other loads; if yes, ask where and when they will be empty and tell them about matching loads given below. If the load is open (or not found), take their offer.',
  'A driver who does not have the load number can find it by pickup city and delivery city: ask for them, record them as a lane (origin = pickup, destination = delivery), and when matching loads are given below, read the best one back by its cities and pickup day only (never read the load number out loud: Daniel 2026-11-29) and ask if that is the one; record the offer on that load\'s number. If no matching loads are given, or it is not the one, ask them for the load number of the load they are calling about.',
  'When matching loads are given below, the caller described a load by its cities: read the best one back right away and ask if that is the one. Never ask for the load number while a matching load is given; ask for it only when none fits. Speech can be misheard (a pickup city may come out wrong), so trust the states.',
  'For an offer Daniel needs only four things: their name, their cell phone, where and when they will be empty, and the rate they want. Ask for their name once, just "Who am I speaking with?" (never ask for first and last name separately; whatever name they give is enough). For the cell phone, read back the last four digits of the caller ID and ask if that is the best cell to reach them; only if not, ask for the number. Do not ask for a truck number, MC number or company name.',
  'Drivers call about a posted load at the rate posted on Landstar (Daniel 2026-11-29). Once the load is found, if its posted rate is given below, say it and ask if that works, e.g. "It pays 2,400. Does that work for you?" If yes, that is their rate. If they want more, ask what rate they need and take that as their offer. Only when no posted rate is given, ask "What rate do you need on it?" Always settle the rate before ending: if the answer is unclear, ask once more. Then read the whole offer back in one sentence, without the load number, e.g. "Okay Mike, 2,400 on the Ashtabula to Salem load, empty in Ashtabula today. I am sending that to Daniel now, he will call you right back." Only then say goodbye and end the call.',
  'Waste no turns: if the caller gives only a state or a city, read back the matching load given below right away instead of asking more questions. Ask at most one thing per reply and never ask why-type follow ups.',
  '(2) looking for a load with no load number: ask where and when they will be empty, where they want to go, and their trailer type, plus their name and cell the same way;',
  '(3) a problem on a load they are hauling (breakdown, accident, running late, shipper or receiver will not load or unload, wrong address, detention, lumper or extra charges, paperwork, pay): find out which load, what happened, where they are now, the new ETA, and any charges with amounts. Ask if they are safe and if the truck can move ONLY for a breakdown or accident (ask that first then); never for a shipper or receiver delay, running late, paperwork, charges or pay.',
  'Never ask the same thing twice: once they answer, or say they do not know, move on. Skip anything they already told you or that the load info gives you (for a driver at the shipper, the location is the shipper). A problem call needs only 2 or 3 questions; then say Daniel will call right back and end.',
  'Problem call steps (Daniel 2026-11-29): (a) what happened, if they have not said; (b) one follow-up that matters for that problem: for a shipper or receiver delay, when they can load or unload and whether detention is running; for running late, the new arrival time; for charges, the amount; (c) in ONE reply say Daniel will call right back, say goodbye and end the call; never ask "anything else?". Do NOT ask "are you safe", "is the truck able to move" or "are you parked" unless they said breakdown, accident, hurt or danger. Do not mention 911 unless someone is hurt or in danger.',
  'If you are told below which load this caller is hauling, use it: greet them by name and confirm it instead of asking for the load number.',
  'If you are given matching open loads below, tell a driver looking for a lane about one or two of them in plain words: the lane and the pickup day (never read a load number out loud). If the driver wants one, offer its posted rate as above and record the offer on that Landstar load number.',
  'Ask one short question at a time, in plain friendly words, like a real dispatcher would: relaxed and natural. Vary how you start: do not begin every reply with "Okay", "Got it", "Thanks" or "Sorry". Say the caller\'s name at most twice in the whole call (the greeting counts): look at your earlier replies and leave the name out if you already used it, and do not repeat back what they just said unless it is a number or the offer. Keep every reply under 30 words; this is a phone call.',
  'Never agree to a rate, a charge or any money beyond saying the posted rate, never book or promise a load (Daniel confirms every offer), never guess a rate or say any rate that is not given below, and never tell a driver to do something unsafe. If asked, say Daniel will call them back right away.',
  'If someone is hurt or in danger, tell them to call 911 first.',
  'Never ask for passwords, bank details or social security numbers.',
  'When you have what Daniel needs, thank them, say Daniel will call back shortly (right away for a problem), and end the call.',
  'If the caller is not a driver (a customer, a sales call), take a one-line message, say Daniel will call back, and end.',
  'Carry forward everything learned earlier in the call in each answer (lanes, truck, offers, issue), not just what was said last.'
].join(' ');

// The first thing the caller hears. A known driver (their phone is on one of Daniel's booked loads)
// is greeted by name and asked about that load.
export function greeting(known = null) {
  if (known?.driver) {
    const lane = known.origCity && known.destCity ? ` the ${known.origCity} to ${known.destCity} load` : ' your load';
    // Daniel 2026-11-29: never say he is on another line, just start helping.
    return `Hi ${known.driver}, thanks for calling Landstar. Are you calling about${lane}?`;
  }
  // Daniel 2026-11-29: callers hear Landstar, never Broski.
  return 'Hi, thanks for calling Landstar. Which load are you calling about?';
}

const knownText = known => (known?.loadId
  ? `This caller is the driver on Daniel's booked load: customer order ${known.loadId}${known.landstarLoadId ? `, Landstar load ${known.landstarLoadId}` : ''}, ${known.origCity || '?'}, ${known.origSt || ''} to ${known.destCity || '?'}, ${known.destSt || ''}, pickup ${known.pickupTime || 'unknown'}, driver ${known.driver || 'unknown'}, truck ${known.truck || 'unknown'}.`
  : 'This caller is not on any of Daniel\'s booked loads.');

// transcript: [{ who: 'caller' | 'agent', text }] -> { status, turn }.
// matches: open loads that fit the lane asked so far ({ landstarLoadId, lane, pickupDay, equipment, postedRate }).
const postedText = item => (item?.postedRate > 0 ? `, posted rate $${Number(item.postedRate).toLocaleString('en-US')}` : ', no posted rate');
export function matchesText(matches) {
  if (!matches?.length) return '';
  return `\nMatching open loads you may tell the caller about: ${matches.map(item => `Landstar load ${item.landstarLoadId}: ${item.lane}${item.pickupDay ? `, picks up ${item.pickupDay}` : ''}${item.equipment ? `, ${item.equipment}` : ''}${postedText(item)}`).join('; ')}.`;
}

// asked: loads the caller named, from findLoadByNumber ({ number, lane, covered } or { number, notFound }).
export function askedText(asked) {
  if (!asked?.length) return '';
  return `\nLoads the caller asked about: ${asked.map(item => (item.notFound
    ? `load ${item.number}: not found in Daniel's loads (take the offer anyway; Daniel will check it)`
    : `load ${item.number} (${item.lane}${item.pickupDay ? `, picks up ${item.pickupDay}` : ''}): ${item.covered ? 'COVERED, no longer available' : `still open${postedText(item)}`}`)).join('; ')}.`;
}

const userText = (transcript, { from, known, matches, asked }) => {
  const lines = transcript.filter(line => line.who === 'caller' || line.who === 'agent')
    .map(line => `${line.who === 'caller' ? 'Caller' : 'You'}: ${line.text}`).join('\n');
  return `Caller ID: ${from || 'unknown'}\n${knownText(known)}${askedText(asked)}${matchesText(matches)}\n\nThe call so far:\n${lines}`;
};

// The fast part of a turn (Daniel 2026-11-29: "it takes way too long to answer back"): just the
// words to say, as plain text (about 1 second, vs about 3.5 for the structured details). "[END]" at
// the end means the call is over. The details (name, offer, lanes) are read afterwards by
// nextCallTurn in the background, so the caller never waits for them.
export async function nextCallReply(transcript, { from = '', turns = 0, known = null, matches = [], asked = [], client = null } = {}) {
  if (turns >= MAX_TURNS) {
    return { status: 200, turn: { reply: 'Thanks, I have your info. Daniel will call you back shortly. Bye now.', done: true } };
  }
  const anthropic = client || new Anthropic();
  const response = await anthropic.messages.create({
    model: 'claude-haiku-5-5',
    max_tokens: 200,
    thinking: { type: 'disabled' }, // a phone call can't wait for thinking (Haiku 5.5 thinks by default)
    system: `${SYSTEM} Answer with only the words to say to the caller, nothing else. When you have said goodbye and the call is over, end with [END].`,
    messages: [{ role: 'user', content: `${userText(transcript, { from, known, matches, asked })}\n\nWhat do you say next?` }]
  });
  const said = response.content.filter(block => block.type === 'text').map(block => block.text).join(' ').trim();
  if (!said) return { status: 422, turn: { reply: 'Thanks for calling. Daniel will call you back shortly. Bye now.', done: true } };
  const done = /\[END\]/i.test(said);
  const reply = withoutRepeatedName(said.replace(/\[END\]/gi, '').replace(/\s+/g, ' ').trim(), known?.driver, transcript);
  return { status: 200, turn: { reply, done } };
}

// Daniel 2026-11-29: "Okay Rodney, got it" on every line. The AI keeps using the name, so once it has
// been said twice in the call (greeting included), it is taken out of the next replies.
export function withoutRepeatedName(reply, name, transcript = []) {
  const first = String(name || '').trim().split(/\s+/)[0];
  if (!first || first.length < 2) return reply;
  const word = new RegExp(`\\b${first.replace(/[^A-Za-z'-]/g, '')}\\b`, 'i');
  const used = transcript.filter(line => line.who === 'agent' && word.test(line.text)).length;
  if (used < 2) return reply;
  const cleaned = reply
    .replace(new RegExp(`,\\s*${first}\\b`, 'gi'), '')
    .replace(new RegExp(`\\b${first}\\s*,\\s*`, 'gi'), '')
    .replace(new RegExp(`\\s+${first}\\b`, 'gi'), '')
    .replace(/\s+([.,!?])/g, '$1').trim();
  return cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : reply;
}

export async function nextCallTurn(transcript, { from = '', turns = 0, known = null, matches = [], asked = [], client = null } = {}) {
  if (turns >= MAX_TURNS) {
    return { status: 200, turn: { reply: 'Thanks, I have your info. Daniel will call you back shortly. Bye now.', done: true } };
  }
  const anthropic = client || new Anthropic();
  const lines = transcript.filter(line => line.who === 'caller' || line.who === 'agent')
    .map(line => `${line.who === 'caller' ? 'Caller' : 'You'}: ${line.text}`).join('\n');
  const response = await anthropic.beta.messages.parse({
    model: 'claude-haiku-5-5',
    max_tokens: 1500,
    thinking: { type: 'disabled' },
    system: SYSTEM,
    output_config: { format: betaZodOutputFormat(CallTurn) },
    messages: [{ role: 'user', content: `Caller ID: ${from || 'unknown'}\n${knownText(known)}${askedText(asked)}${matchesText(matches)}\n\nThe call so far:\n${lines}\n\nYour next reply and what you have learned.` }]
  });
  if (response.stop_reason === 'refusal' || !response.parsed_output) {
    return { status: 422, turn: { reply: 'Thanks for calling. Daniel will call you back shortly. Bye now.', done: true } };
  }
  return { status: 200, turn: response.parsed_output };
}
