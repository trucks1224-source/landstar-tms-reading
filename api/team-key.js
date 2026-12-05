import { getServiceClient } from './_lib/server.js';
import { isTmsOwner } from '../src/lib/teamAdmin.js';
import { readTeamBotKeys, saveTeamBotKeys, addKey, makeKey } from './_lib/teamBotKeys.js';
import { processTeamBotRequest } from './_lib/teamBotRequest.js';

// A teammate's TMS gets a key for its bot's updates:
//   POST /api/team-key   (Authorization: Bearer <the signed-in teammate's Supabase token>)
// The TMS hands the key straight to the bot on that computer (POST 127.0.0.1:47615/team-key), so
// nobody types or passes keys around. Refused when the owner turned that teammate's updates off.
export async function processTeamKeyRequest({ method, authorization }, { getClient = getServiceClient, newKey = makeKey } = {}) {
  if (method !== 'POST') return { status: 405, body: { error: 'Use POST.' } };
  const client = getClient();
  if (!client) return { status: 503, body: { error: 'Bot keys are not set up: the server needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.' } };
  const token = String(authorization || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return { status: 401, body: { error: 'Sign in to the TMS first.' } };
  const { data: caller, error: callerError } = await client.auth.getUser(token);
  if (callerError || !caller?.user) return { status: 401, body: { error: 'Your sign-in has expired.' } };
  if (isTmsOwner(caller.user.id)) return { status: 400, body: { error: 'The owner\'s bot updates from the project itself.' } };
  const keys = await readTeamBotKeys(client);
  if (keys[caller.user.id]?.revoked) return { status: 403, body: { error: 'Bot updates are turned off for this account.' } };
  const key = newKey();
  await saveTeamBotKeys(client, addKey(keys, caller.user.id, caller.user.email || '', key));
  return { status: 200, body: { key } };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    // Bots through the cloud also come here (a JSON body with an action), to stay within the 12 functions.
    const result = req.body && typeof req.body === 'object' && req.body.action
      ? await processTeamBotRequest({ method: req.method, body: req.body, teamKey: req.headers['x-team-key'], authorization: req.headers.authorization })
      : await processTeamKeyRequest({ method: req.method, authorization: req.headers.authorization });
    return res.status(result.status).json(result.body);
  } catch (error) {
    console.error('Team bot key failed:', error);
    return res.status(500).json({ error: 'No bot key this time.' });
  }
}
