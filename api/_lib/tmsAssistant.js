// 🎤 Talk to the TMS (Daniel 2026-11-28): Daniel asks by voice or typing ("what's open going to
// Texas?", "mark 2274611 booked with Mike truck 42 at 2900"); Claude answers from his current loads
// and may suggest one action. The TMS shows the action and does it only after Daniel taps Do it
// (src/lib/assistantActions.js). Used by api/assistant.js.
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { ACTION_TYPES } from '../../src/lib/assistantActions.js';

export const AssistantTurn = z.object({
  reply: z.string().describe('The answer to Daniel, short and plain, easy to read on a phone or hear out loud (under 60 words unless he asked for a list)'),
  action: z.object({
    type: z.enum(ACTION_TYPES).describe([
      'none = only answering.',
      'show_loads = a search or list ("what\'s open to Texas", "find Ontario loads"): put the matching loads in loadIds.',
      'open_load = open one load.',
      'post_load = post / export / put it on Landstar.',
      'unpost_load = take it off Landstar / unpost / covered, but keep it in the TMS.',
      'delete_load = cancel it: booked by another company, cancelled, "remove it from my TMS" - takes it off Landstar and deletes it from the TMS.',
      'mark_booked = book the load (Book Load; assigns the truck on Landstar when a truck is given). Needs a driver name or truck.',
      'set_rate = change the rate. set_driver = put a driver/truck on it. add_note = add a note.',
      'text_driver = text the driver on that load (note = the text).'
    ].join(' ')),
    customer: z.string().describe('The customer of the load, exactly as in the list; empty if none'),
    loadId: z.string().describe('The order id or Landstar # of the load, digits only; empty if none'),
    loadIds: z.array(z.string()).describe('For show_loads: the order ids of the matching loads, best first, at most 25; empty otherwise'),
    rate: z.string().describe('Dollar amount, digits only; empty if none'),
    driver: z.string().describe('Driver name; empty if none'),
    truck: z.string().describe('Truck number; empty if none'),
    note: z.string().describe('For add_note the note, for text_driver the text message; empty otherwise')
  })
});

// name: who is asking (Daniel, or a teammate since 2026-11-29: each sees only their own loads).
const systemFor = name => [
  `You are the assistant inside ${name}'s TMS. ${name} is a Landstar agent who books freight for owner-operator truck drivers.`,
  'You get their current loads, one per line (customer, order id, Landstar # when it is on the board, status, lane, pickup and delivery times, equipment, rate, driver, truck, tracking).',
  'Answer the question from those loads only. Never make up a load, rate or driver. If you cannot find it, say so.',
  'The loads matching the question come first. "Totals" counts every current load per customer, so use it for "how many" questions.',
  'You are their main search: for any question that is answered by a set of loads, use show_loads with those loads, and say in reply how many there are.',
  'When they refer to "it" or "that load", use the load from the earlier conversation.',
  'Replies: only the answer, in plain sentences. Never write your own doubts, checks or corrections. Search results show as buttons under your reply, so do not list them and never say to tap Do it for a search: say how many matched and what they have in common.',
  '"Going to" a place means the destination; "out of" or "from" means the origin. "Today" and "tomorrow" mean the pickup date unless they say delivery. Only include loads that match every part of the question.',
  'You can do everything they ask with one action per answer: post, unpost, cancel/delete, book, set the rate, set the driver, add a note, text the driver.',
  'If they say a load was booked by somebody else or another company, or that it is cancelled, and they want it gone: delete_load. If they only want it off Landstar: unpost_load.',
  `Drivers know loads by the Landstar #; ${name} may use either number.`,
  'When asked to do something, pick the one matching action and fill its fields; say in reply what will happen once they tap Do it. Never claim it is already done.',
  `Rates in the list are what ${name} pays the driver. Do not suggest sending anything they did not ask for.`,
  'Today is given below; read dates as month/day/year.'
].join('\n');

export async function askTmsAssistant({ question, history = [], loads = [], totals = [], now = new Date(), client = null, name = 'Daniel' }) {
  const anthropic = client || new Anthropic();
  const who = String(name || '').trim() || 'the agent';
  const past = history.slice(-6).map(item => `${item.who === 'me' ? who : 'You'}: ${String(item.text || '').slice(0, 500)}`).join('\n');
  const response = await anthropic.beta.messages.parse({
    model: 'claude-haiku-5-5',
    max_tokens: 8000,
    // Daniel 2026-11-30 (main search): with thinking off, Haiku sorted the loads inside its reply
    // ("not Texas, skip... corrected"). A little thinking keeps that out of the answer; the larger
    // max_tokens leaves the answer room after it.
    thinking: { type: 'adaptive' },
    system: systemFor(who),
    output_config: { effort: 'low', format: betaZodOutputFormat(AssistantTurn) },
    messages: [{
      role: 'user',
      content: `Today: ${now.toLocaleString('en-US', { timeZone: 'America/New_York' })}\n\nTotals:\n${totals.join('\n') || '(none)'}\n\nLoads (${loads.length}, matching ones first):\n${loads.join('\n') || '(none)'}\n\n${past ? `Earlier:\n${past}\n\n` : ''}${who}: ${question}`
    }]
  });
  if (response.stop_reason === 'refusal' || !response.parsed_output) {
    return { reply: 'Sorry, I could not answer that. Try asking another way.', action: { type: 'none' } };
  }
  const turn = response.parsed_output;
  return { ...turn, action: { loadIds: [], ...turn.action } };
}
