// 🎤 Talk to the TMS (POST /api/assistant, Daniel 2026-11-28): Daniel's question + his sign-in ->
// the answer and at most one suggested action (api/_lib/tmsAssistant.js). Daniel and teammates (each their own loads). Nothing is
// changed here: the TMS does the action after Daniel taps Do it. Needs ANTHROPIC_API_KEY in Vercel.
import { getServiceClient } from './_lib/server.js';
import { loadOwnerOrders } from './_lib/driverText.js';
import { askTmsAssistant } from './_lib/tmsAssistant.js';
import { relevantLoads, searchLoads } from '../src/lib/assistantActions.js';
import { isTmsOwner } from '../src/lib/teamAdmin.js';
import { describeBotStatus } from '../src/lib/botStatusSummary.js';

const ORIGINS = ['http://127.0.0.1:5173', 'http://localhost:5173', 'https://landstar-tms-reading-cffe.vercel.app'];

export async function processAssistant({ method, authorization, body }, { getClient = getServiceClient, loadOrders = loadOwnerOrders, loadUser = loadUserOrders, loadShared = loadSharedOrders, loadBots = loadBotStatus, ask = askTmsAssistant, now = new Date() } = {}) {
  if (method !== 'POST') return { status: 405, body: { error: 'Use POST.' } };
  const db = getClient();
  if (!db) return { status: 503, body: { error: 'The website cannot check sign-ins right now.' } };
  const token = String(authorization || '').replace(/^Bearer\s+/i, '').trim();
  const { data: caller } = token ? await db.auth.getUser(token) : { data: null };
  if (!caller?.user) return { status: 401, body: { error: 'Sign in to the TMS first.' } };
  if (!process.env.ANTHROPIC_API_KEY) return { status: 503, body: { error: 'The assistant is not set up yet (the AI key goes in Vercel).' } };
  const question = String(body?.question || '').trim().slice(0, 1000);
  if (!question) return { status: 400, body: { error: 'Ask something first.' } };
  const history = Array.isArray(body?.history) ? body.history : [];
  // Daniel 2026-11-29: teammates get the assistant too, each with only their own loads.
  const owner = isTmsOwner(caller.user.id);
  // Shared customers (COOLM, AMERI, RXO SNB / VAN...) live in shared_loads, not in the private list
  // (Daniel 2026-12-09: "post one for every day next week" could not find the COOLM load).
  const own = owner ? await loadOrders(db) : await loadUser(db, caller.user.id);
  const orders = { ...own, ...(await loadShared(db, caller.user.id).catch(() => ({}))) };
  const name = owner ? 'Daniel' : String(body?.name || '').trim().slice(0, 40) || 'the agent';
  // The loads matching this question and the last few messages go first (thousands of loads
  // do not fit; Daniel 2026-11-30: "this is my main search").
  // Searches no longer depend on these lines (searchLoads below), so a short sample is enough and
  // the answer comes back faster.
  const recent = history.slice(-4).map(item => String(item?.text || '')).join(' ');
  const { lines, totals } = relevantLoads(orders, `${question} ${recent}`, now, 80);
  // Daniel only: what his bots are doing (team_data 'botStatus', written by his bot computer).
  const bots = owner ? await loadBots(db).catch(() => []) : [];
  const answer = await ask({ question, history, loads: lines, totals, bots, now, name });
  return { status: 200, body: withSearchResults(answer, orders, now) };
}

// show_loads: the TMS runs the AI's search on every current load (audit 2026-11-30: the AI's own
// counts were wrong), puts the real number in the reply and returns the loads, best first.
export const MAX_RESULTS = 100;
export function withSearchResults(answer, orders, now = new Date()) {
  // change_loads (12/09) finds its loads the same way; the TMS asks before changing them.
  if (!['show_loads', 'change_loads'].includes(answer?.action?.type)) {
    const { search, ...rest } = answer || {};
    return { ...rest, reply: String(rest.reply || '').replace(/\{count\}/g, '').trim() };
  }
  const { results, count } = searchLoads(orders, answer.search || {}, now);
  const shown = results.slice(0, MAX_RESULTS);
  const number = String(count);
  let reply = String(answer.reply || '');
  reply = reply.includes('{count}') ? reply.replace(/\{count\}/g, number) : `${number} load${count === 1 ? '' : 's'} found. ${reply}`;
  if (count > MAX_RESULTS) reply = `${reply.trim()} Showing the first ${MAX_RESULTS}.`;
  const { search, ...rest } = answer;
  return {
    ...rest,
    reply: reply.trim(),
    action: {
      ...answer.action,
      loadIds: shown.map(({ load }) => String(load.id)),
      results: shown.map(({ customer, load }) => ({ customer, loadId: String(load.id) })),
      count
    }
  };
}

// A teammate's own loads (their private app_data row; the service client reads it for that user only).
export async function loadUserOrders(db, userId) {
  const { data } = await db.from('app_data').select('value').eq('key', 'landstar_customerOrdersMap').eq('user_id', userId).maybeSingle();
  try { return JSON.parse(data?.value || '{}') || {}; } catch { return {}; }
}

// The bot computer's status (src/lib/botStatusSummary.js) as lines for the assistant.
export async function loadBotStatus(db, now = Date.now()) {
  const { data } = await db.from('team_data').select('value').eq('key', 'botStatus').maybeSingle();
  let summary = null;
  try { summary = JSON.parse(data?.value || 'null'); } catch { summary = null; }
  return describeBotStatus(summary, now);
}

// The shared customers this person owns or was added to: { customer: [loads] }.
export async function loadSharedOrders(db, userId) {
  const { data: owned } = await db.from('shared_customers').select('name').eq('owner_id', userId);
  const { data: member } = await db.from('shared_customer_members').select('customer_name').eq('user_id', userId);
  const names = [...new Set([...(owned || []).map(row => row.name), ...(member || []).map(row => row.customer_name)])];
  if (!names.length) return {};
  const { data: rows } = await db.from('shared_loads').select('customer_name, data').in('customer_name', names);
  const orders = Object.fromEntries(names.map(name => [name, []]));
  for (const row of rows || []) {
    try { orders[row.customer_name].push(JSON.parse(row.data)); } catch { /* skip a broken row */ }
  }
  return orders;
}

function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try { return JSON.parse(String(req.body || '{}')); } catch { return {}; }
}

export default async function handler(req, res) {
  const origin = String(req.headers.origin || '');
  if (ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  }
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();
  try {
    const result = await processAssistant({ method: req.method, authorization: req.headers.authorization, body: readBody(req) });
    return res.status(result.status).json(result.body);
  } catch (error) {
    console.error('Assistant failed:', error);
    return res.status(502).json({ error: 'The assistant could not answer. Try again.' });
  }
}
