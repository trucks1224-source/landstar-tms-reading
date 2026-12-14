// 🎤 Talk to the TMS (Daniel 2026-11-28): Daniel asks by voice or typing ("what's open going to
// Texas?", "mark 2274611 booked with Mike truck 42 at 2900"); Claude answers from his current loads
// and may suggest one action. The TMS shows the action and does it only after Daniel taps Do it
// (src/lib/assistantActions.js). Used by api/assistant.js.
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { ACTION_TYPES, SEARCH_STATUSES, SEARCH_EQUIPMENT, BULK_OPS } from '../../src/lib/assistantActions.js';
import { VOICE_GLOSSARY } from '../../src/app/voiceWords.js';

// show_loads searches run in the TMS on every load (searchLoads), so the AI only describes the search.
const Search = z.object({
  statuses: z.array(z.enum(SEARCH_STATUSES)).describe('Load statuses asked about; "open" = OPEN. Empty = any status'),
  originStates: z.array(z.string()).describe('Pickup states as 2-letter codes ("out of Georgia" = GA); empty if none'),
  destStates: z.array(z.string()).describe('Delivery states as 2-letter codes ("going to Texas" = TX); empty if none'),
  originCities: z.array(z.string()).describe('Pickup city names; empty if none'),
  destCities: z.array(z.string()).describe('Delivery city names; empty if none'),
  pickupDates: z.array(z.string()).describe('Pickup dates as MM/DD/YYYY, worked out from Today ("tomorrow", "Friday"); empty if no date was said'),
  equipment: z.enum(SEARCH_EQUIPMENT).describe('van, reefer, flatbed, hazmat or power only; empty if not said'),
  customer: z.string().describe('Customer or account words as said ("Paramount", "RXO reefer", "CH Robinson", "Coolmore flatbed", "the big list"); the TMS matches them to the account names. Empty if none. Do not repeat the equipment here unless it is part of the list name they said'),
  posted: z.enum(['', 'posted', 'not posted']).describe('"on Landstar"/"posted" or "not posted"; empty if not said'),
  minRate: z.string().describe('Lowest rate, digits only; empty if none'),
  maxRate: z.string().describe('Highest rate, digits only; empty if none'),
  driver: z.string().describe('Driver name or truck number searched for; empty if none'),
  radiusMiles: z.string().describe('Miles around the cities when they ask for loads near / around / close to a city ("near Dallas" = 75, "within 50 miles of Memphis" = 50); digits only; empty when they ask for the city itself'),
  sort: z.enum(['', 'rate_high', 'rate_low', 'pickup_soon']).describe('"best paying"/"highest" = rate_high; empty otherwise')
});

export const AssistantTurn = z.object({
  reply: z.string().describe('The answer to Daniel, short and plain, easy to read on a phone or hear out loud (under 60 words unless he asked for a list). For show_loads write {count} where the number of results goes; never write the number yourself'),
  // null unless the action needs it (12/11: every answer used to write all 14 search fields and the 8
  // new-load fields empty, about a third of what the AI wrote; askTmsAssistant puts the empty ones back).
  search: Search.nullable().describe('For show_loads and change_loads: the search. For any other action: null'),
  action: z.object({
    type: z.enum(ACTION_TYPES).describe([
      'none = only answering.',
      'show_loads = a search or list ("what\'s open to Texas", "find Ontario loads"): fill search; the TMS finds the loads.',
      'open_load = open one load.',
      'post_load = post / export / put it on Landstar.',
      'unpost_load = take it off Landstar / unpost / covered, but keep it in the TMS.',
      'delete_load = cancel it: booked by another company, cancelled, "remove it from my TMS" - takes it off Landstar and deletes it from the TMS.',
      'mark_booked = book the load (Book Load; assigns the truck on Landstar when a truck is given). Needs a driver name or truck.',
      'set_rate = change the rate. set_driver = put a driver/truck on it. add_note = add a note.',
      'text_driver = text the driver on that load (note = the text).',
      'send_offer = put in / send an offer on a load to the customer ("put an offer on 24972030", "offer 2500 on the Canton load", "send an offer for Mike at 2400"): rate = the DRIVER\'s rate when they say one (the TMS adds the margin), empty for the posted rate; driver and truck when said.',
      'change_loads = the SAME change on EVERY load of a search ("set every Blytheville to Dallas load to 2300", "take all of yesterday\'s COOLM loads off Landstar", "delete the COOLM loads picking up today", "post all the open Ogden loads"): fill search exactly like show_loads, bulk = set_rate / post / unpost / delete, rate for set_rate. In reply write {count} where the number of loads goes and say what will happen once they tap Do it.',
      'create_load = a NEW load from what they say ("create a load Blytheville Arkansas to Grapeland Texas for Coolmore at 2300 every day next week", "add a reefer load Dallas to Miami tomorrow for 3000"): fill newLoad (cities, 2-letter states, equipment, weight if said), customer = the customer as they say it or as in Totals ("Coolmore", "COOLM", "Square"); when that customer has VAN / FLAT / REEFER / HAZ sections the TMS picks the section from the equipment, so never ask which section (only when no customer was said at all, ask which customer and do nothing), rate, dates (one load per pickup day), deliveryDays, post = true when they say post. Use this, not copy_load, when they say create, make, add or new load. A load they described or pasted earlier in this conversation (pickup and delivery places and dates, equipment, weight) is remembered: when they then give the customer or the rate ("COOLM and post that 2700", "post it at 2700", "Square, 2500"), use create_load with everything from that description; when a pasted load has no customer or rate yet, ask for what is missing in one short question.',
      'copy_load = the same load again on other pickup days ("one for every day next week", "copy it to Monday and Tuesday", "post my Blytheville to Grapeland every day next week"): put the new pickup dates in dates; post = true when they also want them posted; deliveryDays when they say when it delivers. Use an original load of that lane as the source (never a line marked copy=assistant). Asking again for days that already have assistant copies is fine: the TMS replaces those copies.'
    ].join(' ')),
    customer: z.string().describe('The customer of the load, exactly as in the list; empty if none'),
    loadId: z.string().describe('The order id of the load exactly as written after id= in its line (ids can have letters: 1214HER1, 45-ALTA, DAT-3D0WZT), or its Landstar #; empty if none'),
    rate: z.string().describe('Dollar amount, digits only; empty if none'),
    driver: z.string().describe('Driver name; empty if none'),
    truck: z.string().describe('Truck number; empty if none'),
    note: z.string().describe('For add_note the note, for text_driver the text message; empty otherwise'),
    dates: z.array(z.string()).describe('For copy_load: each new pickup date as MM/DD/YYYY, worked out from Today ("every day next week" = Monday to Friday of next week unless they say the weekend too; "the rest of the week" = each day after the load\'s pickup through Friday). Empty for every other action'),
    post: z.boolean().describe('For copy_load: true when they also want the copies posted on Landstar ("post one for every day"); false otherwise'),
    deliveryDays: z.string().describe('For copy_load: days from pickup to delivery when they say it ("deliver next day" = "1", "same day" = "0", "two days later" = "2"); empty when not said (the TMS then goes by the miles)'),
    newLoad: z.object({
      origCity: z.string(), origSt: z.string(), destCity: z.string(), destSt: z.string(),
      equipment: z.string().describe('van, reefer, flatbed, step deck, hazmat, hazmat reefer, hazmat flatbed, conestoga, power only; empty = van'),
      weight: z.string().describe('Pounds, digits only; empty if not said'),
      pickupHours: z.string().describe('"0800 - 1600" style when said; empty otherwise'),
      commodity: z.string().describe('What it is, when said; empty otherwise')
    }).nullable().describe('For create_load: the new load. For any other action: null'),
    bulk: z.enum(['', ...BULK_OPS]).describe('For change_loads: what to do to every matching load (set_rate, post, unpost = off Landstar, delete); empty otherwise')
  })
});

// name: who is asking (Daniel, or a teammate since 2026-11-29: each sees only their own loads).
const systemFor = name => [
  `You are the assistant inside ${name}'s TMS. ${name} is a Landstar agent who books freight for owner-operator truck drivers.`,
  'You get their current loads, one per line (customer, order id, Landstar # (also after the load is booked and off the board), freight bill, status, lane, pickup and delivery times, equipment, rate, driver, truck, tracking).',
  'A load may be named by only the last digits of its Landstar # or order id ("the one ending 7777"): find the line whose number ends with those digits and use its full order id. A number said with pauses ("193 877 777") is one number.',
  'Statuses: OPEN = available; OFFER = a driver made an offer on it; BOOKED = a driver is on it; ENT = covered or gone, no longer available; ON HOLD = on hold.',
  'Answer the question from those loads only. Never make up a load, rate or driver. If you cannot find it, say so.',
  'The loads matching the question come first.',
  'You are their main search: for any question that is answered by a set of loads ("what\'s open to Texas", "how many reefer loads", "best paying load tomorrow"), use show_loads and fill search with exactly what was asked. The TMS runs the search on every load and puts the number where you write {count}, so never count loads yourself and never write a number of results.',
  'The load lines you get are only a sample for questions about one load (its rate, driver, status, where it goes); they are not all the loads.',
  'When they refer to "it" or "that load", use the load from the earlier conversation.',
  'They talk to you and speech typing garbles their words badly, so first work out what was meant, then do it. A command word can come out wrong ("boost", "both" or "pose" before a load or a lane = post). A place word that is not a real city is a city heard wrong ("livelihood Arkansas to gravel Texas" = Blytheville, Arkansas to Grapeland, Texas): look at "Places" below, which lists the real lanes or cities for the states that were said, and take the one whose names sound most like the words. If one fits clearly, act on it (the load to act on is given with the lane) and say in the reply which lane you understood. Only if nothing fits, or two fit equally, ask which one. Never answer a request to do something with a search.',
  'Replies: only the answer, in plain sentences. Never write your own doubts, checks or corrections. Search results show as buttons under your reply, so do not list them and never say to tap Do it for a search: say how many matched and what they have in common.',
  '"Going to" a place means the destination; "out of" or "from" means the origin. "Today" and "tomorrow" mean the pickup date unless they say delivery. Only include loads that match every part of the question.',
  'You can do everything they ask with one action per answer: post, unpost, cancel/delete, book, set the rate, set the driver, add a note, text the driver, copy a load to other pickup days (and post the copies), change every load of a search at once (change_loads).',
  'If they say a load was booked by somebody else or another company, or that it is cancelled, and they want it gone: delete_load. If they only want it off Landstar: unpost_load.',
  `Drivers know loads by the Landstar #; ${name} may use either number.`,
  'When asked to do something, pick the one matching action and fill its fields; say in reply, in one short sentence, what you understood and what will happen. Do not tell them what to tap or say (the TMS shows a card for that), and never claim it is already done or being done now.',
  `Rates in the list are what ${name} pays the driver. Do not suggest sending anything they did not ask for.`,
  'When the bots and uploads are given (the bot computer\'s status: each bot, the latest export files, loads Landstar refused), answer questions about bots, uploads, exports and errors from them in plain words: which bot is stopped and what to do, which file did not post and why. Say how old that status is when it is more than a few minutes old. Never guess a bot state that is not given.',
  VOICE_GLOSSARY,
  'Today is given below; read dates as month/day/year.'
].join('\n');

export async function askTmsAssistant({ question, history = [], loads = [], totals = [], places = [], bots = [], now = new Date(), client = null, name = 'Daniel' }) {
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
      content: `Today: ${now.toLocaleString('en-US', { timeZone: 'America/New_York' })}\n\nTotals:\n${totals.join('\n') || '(none)'}\n\nLoads (${loads.length}, matching ones first):\n${loads.join('\n') || '(none)'}\n\n${places.length ? `Places (for city names heard wrong):\n${places.join('\n')}\n\n` : ''}${bots.length ? `Bots and uploads (from the bot computer):\n${bots.join('\n')}\n\n` : ''}${past ? `Earlier:\n${past}\n\n` : ''}${who}: ${question}`
    }]
  });
  // How much the AI read and wrote (api/assistant.js reports it with the timing).
  const usage = response.usage ? { input: response.usage.input_tokens, output: response.usage.output_tokens } : null;
  if (response.stop_reason === 'refusal' || !response.parsed_output) {
    return { reply: 'Sorry, I could not answer that. Try asking another way.', action: { type: 'none' }, usage };
  }
  const turn = response.parsed_output;
  return {
    ...turn,
    search: turn.search || { ...EMPTY_SEARCH },
    action: { ...turn.action, loadIds: [], newLoad: turn.action.newLoad || { ...EMPTY_NEW_LOAD } },
    usage
  };
}

// What the rest of the TMS expects where the AI wrote null.
const EMPTY_SEARCH = { statuses: [], originStates: [], destStates: [], originCities: [], destCities: [], pickupDates: [], equipment: '', customer: '', posted: '', minRate: '', maxRate: '', driver: '', radiusMiles: '', sort: '' };
const EMPTY_NEW_LOAD = { origCity: '', origSt: '', destCity: '', destSt: '', equipment: '', weight: '', pickupHours: '', commodity: '' };
