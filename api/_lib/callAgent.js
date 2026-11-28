// AI phone helper for calls Daniel misses (Daniel 2026-11-28: "answer the calls that come in, ask
// the drivers what lane they're looking for, and take their offer"). One turn of the call: what the
// caller said so far -> what to say next, plus what was learned (lanes, truck, offers). It never
// agrees to a rate, never books, never quotes a rate: Daniel calls back. Used by api/voice.js.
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
  rate: z.string().describe('The rate the caller asked for, digits only; empty if none')
});
export const CallTurn = z.object({
  reply: z.string().describe('What to say to the caller next: one short, friendly sentence or question, under 30 words'),
  done: z.boolean().describe('True when the call can end now (you said goodbye in reply)'),
  driverName: z.string(),
  company: z.string().describe('Carrier or company name; empty if not said'),
  truck: z.string().describe('Truck or unit number; empty if not said'),
  mc: z.string().describe('MC number, digits only; empty if not said'),
  callbackNumber: z.string().describe('A different callback number if the caller gave one; empty otherwise'),
  lanes: z.array(Lane),
  offers: z.array(Offer),
  summary: z.string().describe('One line for Daniel: who called and what they want')
});

const SYSTEM = [
  'You answer missed phone calls for Daniel at Broski Transportation and Logistics, a Landstar agent that books freight for owner-operator truck drivers.',
  'Callers are truck drivers or carriers. Your job: find out what lane they are looking for (where the truck is or will be empty, when, where they want to go, trailer type), their name, truck number or MC number, and if they ask about a specific load number, the rate they want for it.',
  'Ask one short question at a time, in plain friendly words, like a dispatcher would. Keep every reply under 30 words; this is a phone call.',
  'Never agree to a rate, never book or promise a load, and never quote or guess a rate. If asked, say Daniel will call them back shortly with an answer.',
  'Never ask for passwords, bank details or social security numbers.',
  'When you know the lane (or the load and rate they want) and how to reach them, thank them, say Daniel will call back shortly, and set done to true.',
  'If the caller is not a driver (a customer, a sales call), take a one-line message, say Daniel will call back, and end.',
  'Carry forward everything learned earlier in the call in each answer (lanes, truck, offers), not just what was said last.'
].join(' ');

export function greeting() {
  return 'Thanks for calling Broski Transportation. Daniel is on another call. I can take your info. What lane are you looking for?';
}

// transcript: [{ who: 'caller' | 'agent', text }] -> { status, turn }.
export async function nextCallTurn(transcript, { from = '', turns = 0, client = null } = {}) {
  if (turns >= MAX_TURNS) {
    return { status: 200, turn: { reply: 'Thanks, I have your info. Daniel will call you back shortly. Bye now.', done: true } };
  }
  const anthropic = client || new Anthropic();
  const lines = transcript.map(line => `${line.who === 'caller' ? 'Caller' : 'You'}: ${line.text}`).join('\n');
  const response = await anthropic.beta.messages.parse({
    model: 'claude-haiku-5-5',
    max_tokens: 1500,
    system: SYSTEM,
    output_config: { format: betaZodOutputFormat(CallTurn) },
    messages: [{ role: 'user', content: `Caller ID: ${from || 'unknown'}\n\nThe call so far:\n${lines}\n\nYour next reply and what you have learned.` }]
  });
  if (response.stop_reason === 'refusal' || !response.parsed_output) {
    return { status: 422, turn: { reply: 'Thanks for calling. Daniel will call you back shortly. Bye now.', done: true } };
  }
  return { status: 200, turn: response.parsed_output };
}
