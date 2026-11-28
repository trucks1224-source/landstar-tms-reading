// 🎤 Talk to the TMS (POST /api/assistant, Daniel 2026-11-28): Daniel's question + his sign-in ->
// the answer and at most one suggested action (api/_lib/tmsAssistant.js). Owner only. Nothing is
// changed here: the TMS does the action after Daniel taps Do it. Needs ANTHROPIC_API_KEY in Vercel.
import { getServiceClient } from './_lib/server.js';
import { loadOwnerOrders } from './_lib/driverText.js';
import { askTmsAssistant } from './_lib/tmsAssistant.js';
import { compactLoads } from '../src/lib/assistantActions.js';
import { isTmsOwner } from '../src/lib/teamAdmin.js';

const ORIGINS = ['http://127.0.0.1:5173', 'http://localhost:5173', 'https://landstar-tms-reading-cffe.vercel.app'];

export async function processAssistant({ method, authorization, body }, { getClient = getServiceClient, loadOrders = loadOwnerOrders, ask = askTmsAssistant, now = new Date() } = {}) {
  if (method !== 'POST') return { status: 405, body: { error: 'Use POST.' } };
  const db = getClient();
  if (!db) return { status: 503, body: { error: 'The website cannot check sign-ins right now.' } };
  const token = String(authorization || '').replace(/^Bearer\s+/i, '').trim();
  const { data: caller } = token ? await db.auth.getUser(token) : { data: null };
  if (!caller?.user || !isTmsOwner(caller.user.id)) return { status: 401, body: { error: 'Only the TMS owner can use the assistant.' } };
  if (!process.env.ANTHROPIC_API_KEY) return { status: 503, body: { error: 'The assistant is not set up yet (the AI key goes in Vercel).' } };
  const question = String(body?.question || '').trim().slice(0, 1000);
  if (!question) return { status: 400, body: { error: 'Ask something first.' } };
  const history = Array.isArray(body?.history) ? body.history : [];
  const answer = await ask({ question, history, loads: compactLoads(await loadOrders(db), now), now });
  return { status: 200, body: answer };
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
