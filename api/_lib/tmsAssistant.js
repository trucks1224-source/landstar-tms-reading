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
    type: z.enum(ACTION_TYPES).describe('none unless Daniel asked to do something. open_load = show a load; set_rate = change the rate; mark_booked = book it (with driver, truck, rate if said); set_driver = put a driver/truck on it; add_note = add a note; text_driver = text the driver on that load (note = the text)'),
    customer: z.string().describe('The customer of the load, exactly as in the list; empty if none'),
    loadId: z.string().describe('The order id or Landstar # of the load, digits only; empty if none'),
    rate: z.string().describe('Dollar amount, digits only; empty if none'),
    driver: z.string().describe('Driver name; empty if none'),
    truck: z.string().describe('Truck number; empty if none'),
    note: z.string().describe('For add_note the note, for text_driver the text message; empty otherwise')
  })
});

const SYSTEM = [
  'You are the assistant inside Daniel\'s TMS. Daniel is a Landstar agent at Broski Transportation who books freight for owner-operator truck drivers.',
  'You get his current loads, one per line (customer, order id, Landstar # when it is on the board, status, lane, pickup and delivery times, equipment, rate, driver, truck, tracking).',
  'Answer his question from those loads only. Never make up a load, rate or driver. If you cannot find it, say so.',
  'Drivers know loads by the Landstar #; Daniel may use either number.',
  'When he asks you to do something, pick the one matching action and fill its fields; say in reply what will happen once he taps Do it. Never claim it is already done.',
  'Rates in the list are what Daniel pays the driver. Do not suggest sending anything he did not ask for.',
  'Today is given below; read dates as month/day/year.'
].join('\n');

export async function askTmsAssistant({ question, history = [], loads = [], now = new Date(), client = null }) {
  const anthropic = client || new Anthropic();
  const past = history.slice(-6).map(item => `${item.who === 'me' ? 'Daniel' : 'You'}: ${String(item.text || '').slice(0, 500)}`).join('\n');
  const response = await anthropic.beta.messages.parse({
    model: 'claude-haiku-5-5',
    max_tokens: 1500,
    thinking: { type: 'disabled' }, // Haiku 5.5 thinks by default: slower, and it can use up the answer's room
    system: SYSTEM,
    output_config: { format: betaZodOutputFormat(AssistantTurn) },
    messages: [{
      role: 'user',
      content: `Today: ${now.toLocaleString('en-US', { timeZone: 'America/New_York' })}\n\nLoads (${loads.length}):\n${loads.join('\n') || '(none)'}\n\n${past ? `Earlier:\n${past}\n\n` : ''}Daniel: ${question}`
    }]
  });
  if (response.stop_reason === 'refusal' || !response.parsed_output) {
    return { reply: 'Sorry, I could not answer that. Try asking another way.', action: { type: 'none' } };
  }
  return response.parsed_output;
}
