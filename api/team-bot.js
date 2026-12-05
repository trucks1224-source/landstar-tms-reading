import crypto from 'node:crypto';
import { getServiceClient } from './_lib/server.js';
import { readTeamBotKeys, findKeyOwner, hashKey } from './_lib/teamBotKeys.js';
import {
  TEAM_BOT_REQUESTS, TEAM_BOT_REPORTS, TEAM_BOT_JOBS, addRequest, makeReport, isFreshReport, takeJobs, addJob
} from './_lib/teamBotCloud.js';

// Teammates' bots through the cloud (api/_lib/teamBotCloud.js). POST JSON { action, ... }:
//   request  (bot, no key yet)  { key, postingCode, computer }      -> asks Daniel to connect it
//   report   (bot, X-Team-Key)  { status, ack: [jobId], computer }  -> { jobs } (401 until approved)
//   mine     (teammate's TMS, Authorization: Bearer <Supabase token>) -> { report, fresh }
//   job      (teammate's TMS, Bearer)  { type: 'unpost'|'mass-unpost', payload } -> { ok, id }
async function readValue(client, key) {
  const { data, error } = await client.from('team_data').select('value').eq('key', key).maybeSingle();
  if (error) throw error;
  try { return data?.value ? JSON.parse(data.value) || {} : {}; } catch { return {}; }
}
async function writeValue(client, key, value) {
  const { error } = await client.from('team_data').upsert({ key, value: JSON.stringify(value), updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (error) throw error;
}
async function signedInUser(client, authorization) {
  const token = String(authorization || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return null;
  const { data, error } = await client.auth.getUser(token);
  return error ? null : data?.user || null;
}

export async function processTeamBotRequest({ method, body, teamKey, authorization }, { getClient = getServiceClient, now = Date.now(), newId = () => crypto.randomUUID() } = {}) {
  if (method !== 'POST') return { status: 405, body: { error: 'Use POST.' } };
  const client = getClient();
  if (!client) return { status: 503, body: { error: 'The team server is not set up.' } };
  const request = typeof body === 'string' ? JSON.parse(body || '{}') : (body || {});
  const action = String(request.action || '');

  if (action === 'request') {
    const requests = addRequest(await readValue(client, TEAM_BOT_REQUESTS), request, now);
    await writeValue(client, TEAM_BOT_REQUESTS, requests);
    return { status: 200, body: { ok: true, waiting: true } };
  }
  if (action === 'report') {
    const owner = findKeyOwner(await readTeamBotKeys(client), teamKey);
    if (!owner) {
      const waiting = Boolean((await readValue(client, TEAM_BOT_REQUESTS))[hashKey(teamKey)]);
      return { status: 401, body: { error: 'This bot is not connected yet.', waiting } };
    }
    const reports = await readValue(client, TEAM_BOT_REPORTS);
    reports[owner.userId] = makeReport(request.status, now, request.computer);
    await writeValue(client, TEAM_BOT_REPORTS, reports);
    const jobsBefore = await readValue(client, TEAM_BOT_JOBS);
    const { jobs, give } = takeJobs(jobsBefore, owner.userId, request.ack);
    if (JSON.stringify(jobs) !== JSON.stringify(jobsBefore)) await writeValue(client, TEAM_BOT_JOBS, jobs);
    return { status: 200, body: { ok: true, jobs: give } };
  }
  if (action === 'mine' || action === 'job') {
    const user = await signedInUser(client, authorization);
    if (!user) return { status: 401, body: { error: 'Sign in to the TMS first.' } };
    if (action === 'mine') {
      const report = (await readValue(client, TEAM_BOT_REPORTS))[user.id] || null;
      return { status: 200, body: { report, fresh: isFreshReport(report, now) } };
    }
    const id = newId();
    const jobs = addJob(await readValue(client, TEAM_BOT_JOBS), user.id, { type: request.type, payload: request.payload }, id, now);
    await writeValue(client, TEAM_BOT_JOBS, jobs);
    return { status: 200, body: { ok: true, id } };
  }
  return { status: 400, body: { error: 'Unknown action.' } };
}

export default async function handler(req, res) {
  try {
    const result = await processTeamBotRequest({
      method: req.method, body: req.body, teamKey: req.headers['x-team-key'], authorization: req.headers.authorization
    });
    return res.status(result.status).json(result.body);
  } catch (error) {
    console.error('Team bot request failed:', error);
    return res.status(400).json({ error: error.message || 'Team bot request failed.' });
  }
}
