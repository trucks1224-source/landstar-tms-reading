// 🎤 Talk to the TMS (POST /api/assistant, Daniel 2026-11-28): Daniel's question + his sign-in ->
// the answer and at most one suggested action (api/_lib/tmsAssistant.js). Daniel and teammates (each their own loads). Nothing is
// changed here: the TMS does the action after Daniel taps Do it. Needs ANTHROPIC_API_KEY in Vercel.
import { getServiceClient } from './_lib/server.js';
import { loadOwnerOrders } from './_lib/driverText.js';
import { askTmsAssistant } from './_lib/tmsAssistant.js';
import { locate } from './_lib/nearby.js';
import { relevantLoads, withSearchResults as searchInOrders, MAX_RESULTS } from '../src/lib/assistantActions.js';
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
  const started = Date.now();
  // Daniel 2026-11-29: teammates get the assistant too, each with only their own loads.
  const owner = isTmsOwner(caller.user.id);
  const name = owner ? 'Daniel' : String(body?.name || '').trim().slice(0, 40) || 'the agent';
  // Daniel only: what his bots are doing (team_data 'botStatus', written by his bot computer). Read
  // while the loads are read.
  const botsReading = owner ? loadBots(db).catch(() => []) : Promise.resolve([]);
  // ⚡ The TMS page already has every load (Daniel 2026-12-11, "make my assistant faster": an answer took
  // about 6 seconds, 1.5 to 2 of them spent here reading 16 MB of loads for every question). When the
  // page sends the lines for this question itself, nothing is read here and the page runs the search on
  // its own loads (clientSearch). A page from before that change sends none and gets the old path.
  const context = clientContext(body?.context);
  let orders = null;
  // When the shared accounts cannot be read the answer says so (12/10: it used to answer as if those
  // loads did not exist).
  let sharedMissing = false;
  let picked = context;
  if (!context) {
    // Shared customers (COOLM, AMERI, RXO SNB / VAN...) live in shared_loads, not in the private list
    // (Daniel 2026-12-09: "post one for every day next week" could not find the COOLM load).
    const [own, shared] = await Promise.all([
      owner ? loadOrders(db) : loadUser(db, caller.user.id),
      loadShared(db, caller.user.id).catch(() => { sharedMissing = true; return {}; })
    ]);
    orders = { ...own, ...shared };
    // The loads matching this question and the last few messages go first (thousands of loads
    // do not fit; Daniel 2026-11-30: "this is my main search"). Searches do not depend on these
    // lines (withSearchResults below), so a short sample is enough.
    const recent = history.slice(-4).map(item => String(item?.text || '')).join(' ');
    picked = relevantLoads(orders, question, now, 80, recent);
  }
  const bots = await botsReading;
  const dataMs = Date.now() - started;
  const { usage = null, ...answer } = await ask({ question, history, loads: picked.lines, totals: picked.totals, places: picked.places, bots, now, name });
  // Where the time went, for the TMS's record of questions (src/app/assistantLog.js) and the website's log.
  const timing = { dataMs, aiMs: Date.now() - started - dataMs, totalMs: Date.now() - started, fromPage: Boolean(context), ...(usage ? { tokensIn: usage.input, tokensOut: usage.output } : {}) };
  console.log(`assistant timing ${JSON.stringify(timing)}`);
  if (context) return { status: 200, body: { ...answer, clientSearch: true, timing } };
  const result = withSearchResults(answer, orders, now);
  if (sharedMissing) result.reply = (String(result.reply || '').trim() + ' (I could not read your shared accounts just now, so their loads are missing from this answer. Ask again in a moment.)').trim();
  return { status: 200, body: { ...result, timing } };
}

// The lines the TMS page picked for this question (relevantLoads run in the page): plain text, bounded.
// A page can only describe its own loads, and the answer only suggests an action the page then carries
// out on its own data. -> { lines, totals, places } or null (no lines sent: read the loads here).
const CONTEXT_LIMITS = { lines: [100, 700], totals: [150, 300], places: [60, 2500] };
export function clientContext(raw) {
  if (!raw || !Array.isArray(raw.lines)) return null;
  const clean = (list, [most, longest]) => (Array.isArray(list) ? list : []).slice(0, most)
    .map(item => String(item ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').slice(0, longest));
  return { lines: clean(raw.lines, CONTEXT_LIMITS.lines), totals: clean(raw.totals, CONTEXT_LIMITS.totals), places: clean(raw.places, CONTEXT_LIMITS.places) };
}

// show_loads / change_loads on the website: the shared search (src/lib/assistantActions.js) with the
// website's own place finder.
export { MAX_RESULTS };
export function withSearchResults(answer, orders, now = new Date()) {
  return searchInOrders(answer, orders, now, { locate });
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
// Every row is read, 1,000 at a time: the database never answers more than 1,000 rows at once. Daniel
// 2026-12-10 ("it says the loads are not there"): one request got the first 1,000 of 8,447 shared
// loads (6 of 123 AMERI, 31 of 117 COOLM FLAT, 272 of 4,895 RXO VAN), so for the assistant most
// shared loads did not exist. Kept for a minute, so a conversation does not read them again for
// every question.
const SHARED_PAGE = 1000;
const SHARED_CACHE_MS = 60 * 1000;
const sharedCache = new Map();
export async function loadSharedOrders(db, userId, now = Date.now()) {
  const cached = sharedCache.get(userId);
  if (cached && now - cached.at < SHARED_CACHE_MS) return cached.value;
  const { data: owned } = await db.from('shared_customers').select('name').eq('owner_id', userId);
  const { data: member } = await db.from('shared_customer_members').select('customer_name').eq('user_id', userId);
  const names = [...new Set([...(owned || []).map(row => row.name), ...(member || []).map(row => row.customer_name)])];
  if (!names.length) return {};
  const readPage = from => db.from('shared_loads').select('customer_name, data').in('customer_name', names)
    .order('customer_name').order('load_id').range(from, from + SHARED_PAGE - 1);
  // A page that fails is read once more before the whole read counts as failed.
  const page = async from => { const first = await readPage(from); return first.error ? readPage(from) : first; };
  const rows = [];
  let pages = 0;
  try {
    const counted = await db.from('shared_loads').select('load_id', { count: 'exact', head: true }).in('customer_name', names);
    if (!counted.error && Number.isInteger(counted.count)) pages = Math.max(1, Math.ceil(counted.count / SHARED_PAGE));
  } catch { /* read page by page */ }
  if (pages) {
    const answers = await Promise.all(Array.from({ length: pages }, (_, index) => page(index * SHARED_PAGE)));
    for (const { data, error } of answers) {
      if (error) throw error;
      rows.push(...(data || []));
    }
  }
  // No count, or rows added since it (the last page came back full): read on until a short page.
  if (!pages || rows.length >= pages * SHARED_PAGE) {
    for (let from = rows.length; ; from += SHARED_PAGE) {
      const { data, error } = await page(from);
      if (error) throw error;
      rows.push(...(data || []));
      if (!data || data.length < SHARED_PAGE) break;
    }
  }
  const orders = Object.fromEntries(names.map(name => [name, []]));
  for (const row of rows) {
    try { orders[row.customer_name].push(JSON.parse(row.data)); } catch { /* skip a broken row */ }
  }
  sharedCache.set(userId, { at: now, value: orders });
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
    // The browser asks permission before each question from the local TMS; let it remember the answer
    // for two hours instead of asking every time (12/11: about 0.15 seconds per question).
    res.setHeader('Access-Control-Max-Age', '7200');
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
