import crypto from 'node:crypto';
import { getServiceClient } from './server.js';
import { readTeamBotKeys, findKeyOwner, hashKey } from './teamBotKeys.js';
import { readTeamBookings } from './teamBookings.js';
import { isTmsOwner } from '../../src/lib/teamAdmin.js';
import {
  TEAM_BOT_REQUESTS, TEAM_BOT_REPORTS, TEAM_BOT_JOBS, addRequest, makeReport, isFreshReport, takeJobs, addJob
} from './teamBotCloud.js';

// Teammates' bots through the cloud (api/_lib/teamBotCloud.js), served by api/team-key.js because
// Vercel's free plan allows only 12 website functions (2026-12-05 the deploy failed at 13). POST JSON { action, ... }:
//   request  (bot, no key yet)  { key, postingCode, computer }      -> asks Daniel to connect it
//   report   (bot, X-Team-Key)  { status, ack: [jobId], computer }  -> { jobs } (401 until approved)
//   mine     (teammate's TMS, Authorization: Bearer <Supabase token>) -> { report, fresh }
//   job      (teammate's TMS, Bearer)  { type: 'unpost'|'mass-unpost', payload } -> { ok, id }
//   offer    (teammate's TMS, Bearer)  { kind: 'rxo'|'para', text, key } -> { ok } (Daniel's chat bot posts it)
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
  // A teammate's driver offer on one of their own loads (Daniel 2026-12-07: "when ANP sends an offer
  // from her system it does not come up on the Google chat"). Teammates cannot write team_data, so the
  // server adds it to 'chatOutbox', the queue Daniel's computer hands to his chat bot every 30 seconds.
  // Olga's (ANP) bookings for the owner's Bookings Report on the website/phone (api/_lib/teamBookings.js).
  if (action === 'team-bookings') {
    const user = await signedInUser(client, authorization);
    if (!user) return { status: 401, body: { error: 'Sign in to the TMS first.' } };
    if (!isTmsOwner(user.id)) return { status: 403, body: { error: 'Only the TMS owner sees teammates\' bookings.' } };
    return { status: 200, body: { loads: await readTeamBookings(client, user.id) } };
  }
  if (action === 'offer') {
    const user = await signedInUser(client, authorization);
    if (!user) return { status: 401, body: { error: 'Sign in to the TMS first.' } };
    const kind = String(request.kind || '');
    const text = String(request.text || '').replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').trim().slice(0, 1500);
    const key = String(request.key || '').slice(0, 200);
    if (!['rxo', 'para', 'ch'].includes(kind) || !text || !key) return { status: 400, body: { error: 'Not an offer.' } };
    // manual: an offer the teammate made in the chat by hand, only written down (its replies are read).
    const manual = request.manual === true;
    const loadId = String(request.loadId || '').replace(/\D/g, '').slice(0, 12);
    const value = await readValue(client, 'chatOutbox');
    const list = Array.isArray(value) ? value : [];
    if (!list.some(item => item?.key === key)) {
      await writeValue(client, 'chatOutbox', [...list, { kind, text, key, at: now, by: user.id, ...(manual ? { manual } : {}), ...(loadId ? { loadId } : {}) }].slice(-30));
    }
    return { status: 200, body: { ok: true } };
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
