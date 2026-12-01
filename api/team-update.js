import { getServiceClient } from './_lib/server.js';
import { readTeamBotKeys, findKeyOwner } from './_lib/teamBotKeys.js';

// Teammates' bots download their updates here (bot/update.js) instead of from public GitHub:
//   GET /api/team-update?file=upload.js   (header X-Team-Key: <that teammate's key>)
// Serves only bot/team-files.json and the files it lists, from the repo's main branch. With
// GITHUB_TOKEN set (a read-only token for the private repo) it reads through GitHub's API;
// without it, from the public raw address (works only while the repo is public).
const REPO = 'trucks1224-source/landstar-tms-reading';
const SAFE_NAME = /^[\w.-]+\.(js|cjs|json)$/;
const MANIFEST = 'team-files.json';

export async function readRepoFile(name, { fetchImpl = fetch, token = process.env.GITHUB_TOKEN } = {}) {
  const response = token
    ? await fetchImpl(`https://api.github.com/repos/${REPO}/contents/bot/${name}?ref=main`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github.raw', 'User-Agent': 'tms-team-update' }
    })
    : await fetchImpl(`https://raw.githubusercontent.com/${REPO}/main/bot/${name}?t=${Date.now()}`);
  if (!response.ok) throw Object.assign(new Error(`GitHub ${response.status} for ${name}`), { status: response.status });
  return response.text();
}

let manifestCache = { at: 0, names: null };

export async function processTeamUpdateRequest({ method, file, key }, { getClient = getServiceClient, readFile = readRepoFile, now = Date.now() } = {}) {
  if (method !== 'GET') return { status: 405, body: 'Use GET.' };
  const name = String(file || '');
  if (!SAFE_NAME.test(name)) return { status: 400, body: 'Unknown file.' };
  const client = getClient();
  if (!client) return { status: 503, body: 'Bot updates are not set up on the server.' };
  if (!findKeyOwner(await readTeamBotKeys(client), key)) return { status: 401, body: 'This bot key is not valid (or updates are turned off).' };
  if (name === MANIFEST) return { status: 200, body: await readFile(MANIFEST) };
  if (!manifestCache.names || now - manifestCache.at > 60000) {
    manifestCache = { at: now, names: JSON.parse(await readFile(MANIFEST)).files || [] };
  }
  if (!manifestCache.names.includes(name)) return { status: 404, body: 'Not a bot file.' };
  return { status: 200, body: await readFile(name) };
}

export const resetManifestCache = () => { manifestCache = { at: 0, names: null }; };

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const result = await processTeamUpdateRequest({ method: req.method, file: req.query?.file, key: req.headers['x-team-key'] });
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return res.status(result.status).send(result.body);
  } catch (error) {
    console.error('Team update failed:', error);
    return res.status(502).send('No update this time.');
  }
}
