// Teammates' bots through the cloud (Daniel 2026-12-04, option A: Jorge's Chrome never lets the TMS
// website reach his bot at 127.0.0.1, so his TMS showed the bots off, his bot never got its update
// key, and Remove all could not reach it). Instead the bot talks to the website's server:
//   1. A bot with no approved key makes its own key and asks to connect (with its posting code).
//      Daniel approves it in My Settings → Team status (TeamStatusPanel): the key's hash joins
//      teamBotKeys for that teammate. Nobody types or passes keys around.
//   2. Every minute the bot reports its status (team_data 'teamBotReports'); the teammate's TMS
//      shows it when it cannot reach the bot itself.
//   3. The teammate's TMS leaves work for the bot (team_data 'teamBotJobs': removals, Remove all);
//      the bot picks it up with its report and confirms it next time.
// Pure helpers here; api/_lib/teamBotRequest.js does the reading and writing. Tested in teamBotCloud.test.js.
import { hashKey } from './teamBotKeys.js';

export const TEAM_BOT_REQUESTS = 'teamBotRequests';
export const TEAM_BOT_REPORTS = 'teamBotReports';
export const TEAM_BOT_JOBS = 'teamBotJobs';
export const REQUEST_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
export const REPORT_FRESH_MS = 5 * 60 * 1000;
export const MAX_REQUESTS = 20;
export const MAX_JOBS = 200;
// 'assign' (Daniel 2026-12-07): Book Load's Assign Capacity, for a teammate whose browser cannot
// reach their own bot (Jorge's Chrome blocks 127.0.0.1).
// 'tracking' (Daniel 2026-12-08, teammate tracking step 1): the teammate's booked loads for their bot
// to look up in Clarity under their own Landstar sign-in. Only the newest list is kept.
export const JOB_TYPES = ['unpost', 'mass-unpost', 'assign', 'tracking', 'clear-exports'];
export const KEY_FORMAT = /^[\w-]{20,100}$/;

const clean = (value, max) => String(value ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);

// A bot asks to connect. -> the requests with this one added (newest MAX_REQUESTS, last 7 days).
export function addRequest(requests, { key, postingCode, computer }, now = Date.now()) {
  if (!KEY_FORMAT.test(String(key || ''))) throw new Error('Not a bot key.');
  const kept = Object.entries(requests || {}).filter(([, item]) => now - Number(item?.at || 0) < REQUEST_KEEP_MS);
  const next = Object.fromEntries(kept);
  next[hashKey(key)] = { postingCode: clean(postingCode, 10).toUpperCase(), computer: clean(computer, 60), at: now };
  return Object.fromEntries(Object.entries(next).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_REQUESTS));
}

// The bot's report: state and message as the bot shows them.
export function makeReport(status, now = Date.now(), computer = '') {
  return {
    state: clean(status?.state || 'off', 30),
    message: clean(status?.message || '', 160),
    removal: clean(status?.removal?.state || '', 30),
    // The removal bot's message: for teammates it carries the last AMERI pause/unpause pass.
    removalMessage: clean(status?.removal?.message || '', 320),
    rates: clean(status?.rates?.state || '', 30),
    computer: clean(computer, 60),
    // Which code the bot runs (a fingerprint of its files) and since when (12/13): shows a bot on old code.
    ...(/^[0-9a-f]{12}$/.test(String(status?.code || '')) ? { code: String(status.code) } : {}),
    ...(Number(status?.startedAt) > 0 ? { startedAt: Number(status.startedAt) } : {}),
    // File by file, and how its last update check went (12/14): which file differs, and whether the
    // updater could reach the update site at all.
    ...(() => { const files = reportCodeFiles(status?.codeFiles); return Object.keys(files).length ? { codeFiles: files } : {}; })(),
    ...(() => { const check = reportUpdateCheck(status?.updateCheck); return check ? { updateCheck: check } : {}; })(),
    // The bot's rate raises on Landstar (Daniel 2026-12-07: "ATZ is not showing banners when the
    // bots jack up the loads"): the teammate's TMS sets the load's rate and shows ⬆ RAISED.
    ...(() => { const raises = reportRaises(status?.rateRaises); return raises.length ? { raises } : {}; })(),
    // Its removal results (Daniel 2026-12-07): covered loads turn RMOV in the teammate's TMS.
    ...(() => { const removals = reportRemovals(status?.removalResults, now); return removals.length ? { removals } : {}; })(),
    // Its Assign Capacity results (Book Load): "Landstar: Assigned ..." / "NOT assigned" on the load.
    ...(() => { const assigns = reportAssigns(status?.assignResults, now); return assigns.length ? { assigns } : {}; })(),
    // Its Clarity results for the teammate's booked loads (tracking stage, ETA, stops on the load card).
    ...(() => { const tracking = reportTracking(status?.trackingResults, now); return tracking.length ? { tracking } : {}; })(),
    // Its newest export files and what is on the board under its code (12/12), for Daniel's checks.
    ...(() => { const exports = reportExports(status?.activityExports); return exports.length ? { exports } : {}; })(),
    ...(() => { const board = reportBoard(status?.boardPostings); return board ? { board } : {}; })(),
    at: now
  };
}

export function reportCodeFiles(files) {
  const out = {};
  if (!files || typeof files !== 'object' || Array.isArray(files)) return out;
  for (const [name, mark] of Object.entries(files).slice(0, 150)) {
    if (/^[\w.-]{1,60}$/.test(name) && /^([0-9a-f]{8}|missing)$/.test(String(mark))) out[name] = String(mark);
  }
  return out;
}
export function reportUpdateCheck(check) {
  if (!check || typeof check !== 'object' || !(Number(check.at) > 0)) return null;
  const result = ['up to date', 'update waiting', 'failed'].includes(check.result) ? check.result : '';
  if (!result) return null;
  return {
    at: Number(check.at), result,
    ...(Array.isArray(check.changed) && check.changed.length ? { changed: check.changed.slice(0, 20).map(name => clean(name, 60)) } : {}),
    ...(check.error ? { error: clean(check.error, 200) } : {})
  };
}

// The newest Assign Capacity results of the last 2 days, with what the TMS shows on the load.
export const MAX_REPORT_ASSIGNS = 30;
export function reportAssigns(results, now = Date.now()) {
  const posting = value => (value && typeof value === 'object' ? {
    originZip: clean(value.originZip, 10), destZip: clean(value.destZip, 10), pickupThru: clean(value.pickupThru, 30),
    deliveryThru: clean(value.deliveryThru, 30), weight: Number(value.weight) || 0
  } : undefined);
  return (Array.isArray(results) ? results : [])
    .filter(result => result && result.customer && result.loadId && Number(result.at) > now - 2 * 24 * 60 * 60 * 1000)
    .slice(-MAX_REPORT_ASSIGNS)
    .map(result => ({
      customer: clean(result.customer, 80),
      loadId: clean(result.loadId, 40),
      truck: clean(result.truck, 20),
      ...(result.carrierMc ? { carrierMc: clean(result.carrierMc, 12) } : {}),
      ok: Boolean(result.ok),
      ...(result.unconfirmed ? { unconfirmed: true } : {}),
      message: clean(result.message, 300),
      landstarLoadId: clean(result.landstarLoadId, 20),
      ...(result.posting ? { posting: posting(result.posting) } : {}),
      at: Number(result.at)
    }));
}

// The newest removal results of the last 2 days, only what the TMS uses (customer, load, state).
export const MAX_REPORT_REMOVALS = 100;
export function reportRemovals(results, now = Date.now()) {
  return (Array.isArray(results) ? results : [])
    .filter(result => result && result.customer && result.loadId && Number(result.at) > now - 2 * 24 * 60 * 60 * 1000)
    .slice(-MAX_REPORT_REMOVALS)
    .map(result => ({
      customer: clean(result.customer, 80),
      loadId: clean(result.loadId, 40),
      state: clean(result.state, 20),
      at: Number(result.at)
    }));
}

// The newest raises, only the fields the TMS uses (it matches the load by its posting).
export const MAX_REPORT_RAISES = 30;
export function reportRaises(raises) {
  const money = value => (Number.isFinite(Number(value)) ? Math.round(Number(value) * 100) / 100 : 0);
  return (Array.isArray(raises) ? raises : [])
    .filter(raise => raise && raise.posting && Number(raise.at) > 0 && Number(raise.to) > 0)
    .slice(-MAX_REPORT_RAISES)
    .map(raise => ({
      landstarLoadId: clean(raise.landstarLoadId, 20),
      posting: {
        originZip: clean(raise.posting.originZip, 10),
        destZip: clean(raise.posting.destZip, 10),
        pickupThru: clean(raise.posting.pickupThru, 30),
        weight: money(raise.posting.weight)
      },
      lane: clean(raise.lane, 80),
      from: money(raise.from),
      to: money(raise.to),
      competitor: clean(raise.competitor, 10),
      competitorRate: money(raise.competitorRate),
      at: Number(raise.at)
    }));
}

// The bot's Clarity results of the last 2 days (one per load, as GET /status gives them). Each is
// kept as the bot wrote it (the TMS reads many of its fields), within a size limit.
export const MAX_REPORT_TRACKING = 50;
export function reportTracking(results, now = Date.now()) {
  return (Array.isArray(results) ? results : [])
    .filter(result => result && typeof result === 'object' && result.key && result.customer && result.loadId
      && Number(result.at) > now - 2 * 24 * 60 * 60 * 1000)
    .slice(-MAX_REPORT_TRACKING)
    .map(result => JSON.parse(JSON.stringify(result)))
    .filter(result => JSON.stringify(result).length <= 6000);
}

export const isFreshReport = (report, now = Date.now()) => Boolean(report?.at) && now - Number(report.at) < REPORT_FRESH_MS;

// The bot's waiting work, after removing what it confirmed. -> { jobs (left), give (to send now) }
export function takeJobs(jobs, userId, acked = []) {
  const done = new Set((acked || []).map(String));
  const mine = (jobs?.[userId] || []).filter(job => !done.has(String(job.id)));
  return { jobs: { ...(jobs || {}), [userId]: mine }, give: mine };
}

// The teammate's TMS leaves a job. -> jobs with it added (newest MAX_JOBS per teammate).
export function addJob(jobs, userId, { type, payload }, id, now = Date.now()) {
  if (!JOB_TYPES.includes(type)) throw new Error('Unknown job.');
  if (type === 'unpost' && !Array.isArray(payload?.postings)) throw new Error('No postings.');
  if (type === 'assign' && !Array.isArray(payload?.bookings)) throw new Error('No bookings.');
  if (type === 'mass-unpost' && !['AMERI', 'RXO'].includes(String(payload?.customer || '').toUpperCase())) throw new Error('Unknown customer.');
  if (type === 'tracking' && !Array.isArray(payload?.loads)) throw new Error('No loads.');
  if (JSON.stringify(payload || {}).length > 500000) throw new Error('Too big.');
  // A new tracking list replaces one the bot has not picked up yet.
  const kept = (jobs?.[userId] || []).filter(job => type !== 'tracking' || job.type !== 'tracking');
  const mine = [...kept, { id, type, payload: type === 'tracking' ? { loads: payload.loads.slice(0, 50) } : payload, at: now }].slice(-MAX_JOBS);
  return { ...(jobs || {}), [userId]: mine };
}

// Daniel approves a bot for a teammate: its key hash joins that teammate's keys (newest 3).
export function approveRequest(keys, requests, hash, userId, email, now = new Date().toISOString()) {
  if (!requests?.[hash]) throw new Error('That request is gone.');
  const entry = keys?.[userId] || { email, revoked: false, keys: [] };
  const nextKeys = {
    ...(keys || {}),
    [userId]: { ...entry, email: email || entry.email, revoked: false, keys: [...(entry.keys || []).filter(item => item.hash !== hash), { hash, at: now }].slice(-3) }
  };
  const nextRequests = { ...requests };
  delete nextRequests[hash];
  return { keys: nextKeys, requests: nextRequests };
}

// The newest export files and where each stands (uploaded, needs review, failed...). The bot lists
// them newest first (bot/activity.js); until 12/14 this kept the LAST 15, so a busy bot's report
// showed only its 15 oldest files of the day and none of the uploads happening now.
export function reportExports(exports) {
  return (Array.isArray(exports) ? exports : []).slice().sort((a, b) => (Number(b?.changedAt) || 0) - (Number(a?.changedAt) || 0)).slice(0, 15).map(item => ({
    file: clean(item?.file, 90), customer: clean(item?.customer, 60), stage: clean(item?.stage, 30), label: clean(item?.label, 120),
    exportedAt: Number(item?.exportedAt) || 0, changedAt: Number(item?.changedAt) || 0
  }));
}
// The board under the bot's posting code: when it was read, how many postings, their Landstar #s.
export function reportBoard(board) {
  if (!board || typeof board !== 'object' || !board.postings) return null;
  const ids = Object.values(board.postings).map(item => clean(item?.loadId, 12)).filter(Boolean).slice(0, 3000);
  return { at: Number(board.at) || 0, count: ids.length, ids };
}
