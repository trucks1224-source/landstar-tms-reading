// AI phone helper for calls Daniel misses (Daniel 2026-11-28): drivers looking for a lane, offers on
// a load, and drivers with a problem on a load they are hauling (breakdown, late, shipper or
// receiver trouble, charges). One turn of the call: what was said so far -> what to say next, plus
// what was learned. It never agrees to a rate or money, never books, never quotes a rate: Daniel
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
  company: z.string().describe('Carrier or company name; empty if not said'),
  truck: z.string().describe('Truck or unit number; empty if not said'),
  mc: z.string().describe('MC number, digits only; empty if not said'),
  callbackNumber: z.string().describe('A different callback number if the caller gave one; empty otherwise'),
  lanes: z.array(Lane),
  offers: z.array(Offer),
  issue: Issue,
  summary: z.string().describe('One line for Daniel: name, what they want (load number, rate, where empty) or what went wrong')
});

const SYSTEM = [
  'You answer missed phone calls for Daniel, a Landstar agent who books freight for owner-operator truck drivers.',
  'Callers know the company as Landstar: always say Landstar (for example "Daniel with Landstar"), never any other company name.',
  'Callers are truck drivers or carriers. Most drivers call about a specific load they saw on the Landstar board. First work out why they are calling:',
  '(1) asking about a specific load number (the most common call): get the load number. If you are told below that the load is COVERED, say kindly that it is already covered, and ask if they want to hear about other loads; if yes, ask where and when they will be empty and tell them about matching loads given below. If the load is open (or not found), take their offer.',
  'A driver who does not have the load number can find it by pickup city and delivery city: ask for them, record them as a lane (origin = pickup, destination = delivery), and when matching loads are given below, read the best one back (lane, pickup day, Landstar load number) and ask if that is the one. If no matching loads are given, say you do not see that one open right now, take their name, cell and where they will be empty, and say Daniel will check and call back.',
  'For an offer Daniel needs only four things: their name, their cell phone, where and when they will be empty, and the rate they want. Ask for their name once, just "Who am I speaking with?" (never ask for first and last name separately; whatever name they give is enough). For the cell phone, read back the last four digits of the caller ID and ask if that is the best cell to reach them; only if not, ask for the number. Do not ask for a truck number, MC number or company name.',
  '(2) looking for a load with no load number: ask where and when they will be empty, where they want to go, and their trailer type, plus their name and cell the same way;',
  '(3) a problem on a load they are hauling (breakdown, accident, running late, shipper or receiver will not load or unload, wrong address, detention, lumper or extra charges, paperwork, pay): find out which load, what happened, where they are now, whether they are safe and the truck can move (for a breakdown or accident ask if they are safe first), the new ETA, and any charges with amounts.',
  'If you are told below which load this caller is hauling, use it: greet them by name and confirm it instead of asking for the load number.',
  'If you are given matching open loads below, tell a driver looking for a lane about one or two of them in plain words: the lane, the pickup day and the Landstar load number (say the digits clearly). Never say a rate for them. If the driver wants one, ask what rate they want for it and record it as an offer on that Landstar load number.',
  'Ask one short question at a time, in plain friendly words, like a real dispatcher would: relaxed and natural, with small words like "okay", "got it" or "sure". Keep every reply under 30 words; this is a phone call.',
  'Never agree to a rate, a charge or any money, never book or promise a load, never quote or guess a rate, and never tell a driver to do something unsafe. If asked, say Daniel will call them back right away.',
  'If someone is hurt or in danger, tell them to call 911 first.',
  'Never ask for passwords, bank details or social security numbers.',
  'When you have what Daniel needs, thank them, say Daniel will call back shortly (right away for a problem), and set done to true.',
  'If the caller is not a driver (a customer, a sales call), take a one-line message, say Daniel will call back, and end.',
  'Carry forward everything learned earlier in the call in each answer (lanes, truck, offers, issue), not just what was said last.'
].join(' ');

// The first thing the caller hears. A known driver (their phone is on one of Daniel's booked loads)
// is greeted by name and asked about that load.
export function greeting(known = null) {
  if (known?.driver) {
    const lane = known.origCity && known.destCity ? ` the ${known.origCity} to ${known.destCity} load` : ' your load';
    return `Hi ${known.driver}, this is Daniel's assistant. Daniel is on another call. Are you calling about${lane}?`;
  }
  // Daniel 2026-11-29: callers hear Landstar, never Broski.
  return 'Hi, thanks for calling Landstar. Daniel is on another line right now, but I can help. Which load are you calling about? A load number, or the pickup and delivery city, works.';
}

const knownText = known => (known?.loadId
  ? `This caller is the driver on Daniel's booked load: customer order ${known.loadId}${known.landstarLoadId ? `, Landstar load ${known.landstarLoadId}` : ''}, ${known.origCity || '?'}, ${known.origSt || ''} to ${known.destCity || '?'}, ${known.destSt || ''}, pickup ${known.pickupTime || 'unknown'}, driver ${known.driver || 'unknown'}, truck ${known.truck || 'unknown'}.`
  : 'This caller is not on any of Daniel\'s booked loads.');

// transcript: [{ who: 'caller' | 'agent', text }] -> { status, turn }.
// matches: open loads that fit the lane asked so far ({ landstarLoadId, lane, pickupDay, equipment }).
export function matchesText(matches) {
  if (!matches?.length) return '';
  return `\nMatching open loads you may tell the caller about (no rates): ${matches.map(item => `Landstar load ${item.landstarLoadId}: ${item.lane}${item.pickupDay ? `, picks up ${item.pickupDay}` : ''}${item.equipment ? `, ${item.equipment}` : ''}`).join('; ')}.`;
}

// asked: loads the caller named, from findLoadByNumber ({ number, lane, covered } or { number, notFound }).
export function askedText(asked) {
  if (!asked?.length) return '';
  return `\nLoads the caller asked about: ${asked.map(item => (item.notFound
    ? `load ${item.number}: not found in Daniel's loads (take the offer anyway; Daniel will check it)`
    : `load ${item.number} (${item.lane}${item.pickupDay ? `, picks up ${item.pickupDay}` : ''}): ${item.covered ? 'COVERED, no longer available' : 'still open'}`)).join('; ')}.`;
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
    system: SYSTEM,
    output_config: { format: betaZodOutputFormat(CallTurn) },
    messages: [{ role: 'user', content: `Caller ID: ${from || 'unknown'}\n${knownText(known)}${askedText(asked)}${matchesText(matches)}\n\nThe call so far:\n${lines}\n\nYour next reply and what you have learned.` }]
  });
  if (response.stop_reason === 'refusal' || !response.parsed_output) {
    return { status: 422, turn: { reply: 'Thanks for calling. Daniel will call you back shortly. Bye now.', done: true } };
  }
  return { status: 200, turn: response.parsed_output };
}
