// Alerts to Daniel's own Gmail when something needs him and he is away (Daniel 2026-11-27: "do
// 4": on 11/27 the Chat bot was stuck 1.5 hours and 16 RXO lists were missed unnoticed).
// Run by the watchdog every check. It emails (through the TMS server's Gmail connection,
// /api/paramount-email action "alertSelf", to the account's own address):
//   - every red/amber problem the Today panel shows (upload bot needs the Landstar sign-in,
//     uploads failing, Chat bot stuck, uploads to check, a bot down...)
//   - Google Chat files waiting more than 15 minutes (a question for you, or the TMS tab
//     is closed so nothing imports)
//   - a bot the watchdog restarted because it was stuck on one job (bot/stuck.js)
//   - a teammate's upload bot down or waiting for the Landstar sign-in for 15 minutes while
//     their TMS is open (team_status table, the Team status panel's data)
// A problem is emailed once it has lasted 5 minutes, once per problem (again after 4 hours if
// it is still there), and at most one email every 10 minutes (problems are grouped).
// Settings: alerts-settings.json { "enabled": true }. Tested in alerts.test.js.
const fs = require('fs');
const path = require('path');

const SETTINGS_FILE = process.env.ALERTS_SETTINGS_FILE || path.join(__dirname, 'alerts-settings.json');
const STATE_FILE = process.env.ALERTS_STATE_FILE || path.join(__dirname, 'alerts-state.json');
const EMAIL_URL = 'http://127.0.0.1:5173/api/paramount-email';
const LASTS_MS = 5 * 60 * 1000;
// Fewer emails (Daniel 2026-12-12: "I am getting way too many emails like this, can you minimize the
// emails that come in"): one email an hour at most, the same kind of problem once a day (its key changes
// with each new failure time or file list, so it used to email again for the same trouble), and no
// email for a driver's offer on the phone line (it is in 📞 Calls).
const RESEND_MS = 24 * 60 * 60 * 1000;
const UNCONFIRMED_RECENT_MS = 24 * 60 * 60 * 1000;
const QUIET_FROM_HOUR = 21;
const QUIET_UNTIL_HOUR = 6;
const isQuietHour = now => { const hour = new Date(now).getHours(); return hour >= QUIET_FROM_HOUR || hour < QUIET_UNTIL_HOUR; };
const GAP_MS = 60 * 60 * 1000;
const CHAT_WAITING_MS = 15 * 60 * 1000;
const CHECK_EVERY_MS = 60 * 1000;

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch { return fallback; }
};
function saveJson(file, value) {
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 1));
  fs.renameSync(temp, file);
}

// Loads the TMS reports as NOT CONFIRMED (exported 3+ hours ago, Landstar never confirmed them;
// status-server.js /unconfirmed). A report older than 30 minutes is stale (the TMS tab closed).
const UNCONFIRMED_FILE = process.env.UNCONFIRMED_FILE || path.join(__dirname, 'unconfirmed-loads.json');
// New driver offers the AI phone helper took (written by bot/phone-control.js from call_leads).
const CALL_OFFERS_FILE = process.env.CALL_OFFERS_FILE || path.join(__dirname, 'call-offers.json');
// One alert per call with an offer (Daniel 2026-11-28: "send me an alert before; don't send the
// offer automatically"). Emailed right away; nothing goes to the customer until he approves it.
function callOfferProblems(report, now = Date.now()) {
  if (!report || now - Number(report.at || 0) > 10 * 60 * 1000) return [];
  const calls = Array.isArray(report.calls) ? report.calls : [];
  // A driver with a problem on a load (Daniel 2026-11-28): right away; an urgent one (breakdown,
  // accident, not safe, cannot deliver) even during quiet hours.
  const issues = calls.filter(call => call.issue?.kind).map(call => {
    const issue = call.issue;
    const load = issue.loadId || call.knownLoad?.landstarLoadId || call.knownLoad?.loadId || '';
    const who = [call.driverName, call.truck ? `truck ${call.truck}` : '', call.from].filter(Boolean).join(', ');
    const facts = [issue.location && `at ${issue.location}`, issue.safe && `safe: ${issue.safe}`, issue.canMove && `truck moves: ${issue.canMove}`,
      issue.newEta && `new ETA ${issue.newEta}`, issue.charges && `charges: ${issue.charges}`].filter(Boolean).join('; ');
    return {
      key: `call-issue-${call.callSid}`, level: 'bad', immediate: true, urgent: Boolean(call.urgent),
      title: `${call.urgent ? 'URGENT ' : ''}Driver issue: ${issue.kind}${load ? ` on load #${load}` : ''}${who ? ` (${who})` : ''}`,
      detail: `${issue.details || call.summary || ''}${facts ? ` (${facts})` : ''} Call the driver back. In the TMS: 📞 Calls.`.trim()
    };
  });
  return [...issues, ...calls.filter(call => (call.offers || []).length).map(call => {
    const offers = call.offers.map(offer => `${Number(offer.rate) > 0 ? `$${Number(offer.rate).toLocaleString('en-US')}` : 'no rate yet'} on load #${offer.loadId}`).join(', ');
    const who = [call.driverName, call.truck ? `truck ${call.truck}` : '', call.from].filter(Boolean).join(', ');
    return {
      key: `call-offer-${call.callSid}`, level: 'bad', immediate: true,
      title: `Driver offer: ${offers}${who ? ` (${who})` : ''}`,
      detail: `${call.summary || ''} Not sent to the customer. In the TMS: 📞 Calls -> Prepare offer, check it, then Send.`.trim()
    };
  })];
}

// A customer list that has not come in by its usual time (Daniel 2026-11-28). From the chat
// imports of the past week (bot/chat-inbox/done): each list's usual first arrival of the day (the
// earliest seen on at least 2 days); if none came today by that time + 90 minutes (before 6 PM),
// one alert for that list today.
const LIST_NAMES = [
  ['big list', /big list/i], ['fbs', /\bfbs?\b|flatbed/i], ['reefer', /reefer/i], ['haz', /\bhaz/i],
  ['$$', /\$\s*\$/], ['lowes', /lowe'?s/i], ['panels', /panel|solar/i]
];
const listNameOf = item => (item?.kind === 'para' && item?.type === 'picture' ? 'Para list'
  : (LIST_NAMES.find(([, pattern]) => pattern.test(String(item?.label || ''))) || [])[0] || '');
const minutesOfDay = time => { const date = new Date(time); return date.getHours() * 60 + date.getMinutes(); };
const dayKey = time => { const date = new Date(time); return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`; };

function missingListProblems(items, now = Date.now()) {
  const hour = new Date(now).getHours();
  if (hour >= 18) return [];
  const today = dayKey(now);
  const firstByListDay = new Map(); // list -> Map(day -> earliest minute)
  for (const item of items || []) {
    const at = Number(item?.savedAt) || 0;
    const name = listNameOf(item);
    if (!name || !at || now - at > 8 * 86400000) continue;
    const days = firstByListDay.get(name) || new Map();
    const day = dayKey(at);
    days.set(day, Math.min(days.get(day) ?? Infinity, minutesOfDay(at)));
    firstByListDay.set(name, days);
  }
  const nowMinutes = minutesOfDay(now);
  const problems = [];
  for (const [name, days] of firstByListDay) {
    if (days.has(today)) continue;
    const pastDays = [...days.values()];
    if (pastDays.length < 2) continue;
    const usual = Math.min(...pastDays);
    if (nowMinutes < usual + 90) continue;
    const usualText = new Date(2000, 0, 1, Math.floor(usual / 60), usual % 60).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    problems.push({
      key: `missing-list-${name}-${today}`, level: 'warn', resendMs: 24 * 60 * 60 * 1000,
      title: `The ${name} has not come in today (usually by ${usualText})`,
      detail: 'Check the customer chat: the list may not have been sent, or the Chat bot may need a look.'
    });
  }
  return problems;
}

function unconfirmedProblem(report, now = Date.now()) {
  const loads = Array.isArray(report?.loads) ? report.loads : [];
  if (now - Number(report?.at || 0) > 30 * 60 * 1000) return null;
  // Only loads exported in the last day: older ones (pickups long gone) kept every email coming
  // (2026-11-28: 186 loads, most from 11/12-11/25, emailed every few hours). One email a day.
  const recent = loads.filter(load => now - (Date.parse(load.exportedAt) || 0) < UNCONFIRMED_RECENT_MS);
  if (!recent.length) return null;
  return {
    key: `unconfirmed-${new Date(now).toDateString()}`, level: 'bad', resendMs: 24 * 60 * 60 * 1000,
    title: `${recent.length} load${recent.length === 1 ? '' : 's'} exported 3+ hours ago never reached Landstar`,
    detail: `${recent.slice(0, 8).map(load => `${load.customer} #${load.id}${load.route ? ` (${load.route})` : ''}`).join('; ')}${recent.length > 8 ? `; and ${recent.length - 8} more` : ''}. In the TMS: Landstar -> Errors, then check Bulk Postings or export them again.`
  };
}

// Chat files waiting longer than CHAT_WAITING_MS: one problem.
function chatWaitingProblem(items, now = Date.now()) {
  const old = (items || []).filter(item => now - Number(item.savedAt || item.at || now) >= CHAT_WAITING_MS);
  if (!old.length) return null;
  const oldest = Math.min(...old.map(item => Number(item.savedAt || item.at || now)));
  return {
    key: `chat-waiting-${oldest}`, level: 'warn',
    title: `${old.length} Google Chat file${old.length === 1 ? '' : 's'} waiting for you (oldest ${Math.round((now - oldest) / 60000)} min)`,
    detail: `${old.map(item => `${item.chat || 'Chat'}: ${item.label || item.fileName || item.type}`).join('; ')}. A list with a new name or a picture needs you to pick the account in the TMS; if the TMS tab is closed, nothing imports until it is opened.`
  };
}

// Bots the watchdog restarted because they were stuck (bot/stuck.js): one email each, right away.
function stuckRestartProblems(events, now = Date.now()) {
  return (events || []).filter(event => now - Number(event.at || 0) < 15 * 60 * 1000).map(event => ({
    key: `stuck-${event.label}-${event.at}`, level: 'warn', immediate: true,
    title: `${event.label} was stuck and has been restarted`,
    detail: `It showed "${event.message}" for ${event.minutes} minutes without moving on. The watchdog restarted it; check that it is working again.`
  }));
}

// Teammates' bots (team_status, written by each teammate's TMS every 2 minutes). Only while their
// TMS is open: a closed TMS after hours is normal. Daniel's own bots are in the Today panel already.
const TMS_OWNER_ID = '1ad2f272-4490-4fe8-9c7d-bd692e107f8a'; // src/lib/teamAdmin.js
const TEAM_ROW_FRESH_MS = 6 * 60 * 1000; // src/lib/teamStatus.js TEAM_STATUS_STALE_MS
const TEAM_DOWN_MS = 15 * 60 * 1000;
const TEAM_BOT_OK = /^(logged-in|uploading|working|starting)$/;
const clockText = time => new Date(time).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
function teamProblems(rows, now = Date.now()) {
  const problems = [];
  for (const row of rows || []) {
    if (!row?.user_id || row.user_id === TMS_OWNER_ID) continue;
    if (now - (Date.parse(row.updated_at) || 0) > TEAM_ROW_FRESH_MS) continue;
    const who = `${row.name || 'A teammate'}${row.posting_code ? ` (${row.posting_code})` : ''}`;
    const lastExport = Date.parse(row.last_export_at) || 0;
    const exportNote = lastExport ? ` Their last export was at ${clockText(lastExport)}.` : '';
    if (!TEAM_BOT_OK.test(String(row.bot_state || ''))) {
      problems.push({
        key: `team-${row.user_id}-bot-${row.bot_state || 'off'}`, level: 'bad', lastsMs: TEAM_DOWN_MS,
        title: `${who}: ${row.bot_state === 'signing-in' ? 'upload bot is waiting for the Landstar sign-in' : 'upload bot is not running'}`,
        detail: `${row.bot_message || 'Upload bot is not running'}. Their TMS is open, so loads they export are not posted until this is fixed.${exportNote}`
      });
    } else if (/need Landstar review/i.test(String(row.bot_message || ''))) {
      problems.push({
        key: `team-${row.user_id}-review`, level: 'warn', lastsMs: TEAM_DOWN_MS, resendMs: 24 * 60 * 60 * 1000,
        title: `${who}: exports are waiting for a Landstar review`, detail: row.bot_message
      });
    }
  }
  return problems;
}

// team_status rows through Supabase with the server key from .env (read every 2 minutes at most).
let teamRows = { at: 0, rows: [] };
async function readTeamRows(fetchImpl = fetch, now = Date.now()) {
  if (now - teamRows.at < 2 * 60 * 1000) return teamRows.rows;
  teamRows.at = now;
  require('./workspace').loadEnv();
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return teamRows.rows = [];
  const response = await fetchImpl(`${SUPABASE_URL}/rest/v1/team_status?select=*`, {
    headers: { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}` },
    signal: AbortSignal.timeout(15000)
  });
  teamRows.rows = response.ok ? await response.json() : teamRows.rows;
  return teamRows.rows;
}

// The kind of a problem: its key without the part that changes each time (failure time, files, pid).
const KINDS = /^(upload-signin|upload-failing|reviews|health-[^-]+|chat-signin|chat-stuck|chat-blocked|chat-waiting|stuck-[^-]+|unconfirmed|missing-list|team-[^-]+-(?:bot|review)|call-issue|call-offer)/;
function kindOf(key) {
  return String(key || '').match(KINDS)?.[1] || String(key || '');
}

// Which problems to email now: { send: [problems], state } (pure, for the tests).
function planAlerts(rawProblems, state = {}, now = Date.now()) {
  // A driver's offer on the phone line: in 📞 Calls, no email (urgent driver issues still email).
  const problems = rawProblems.filter(problem => kindOf(problem.key) !== 'call-offer');
  const next = { seen: { ...(state.seen || {}) }, sent: { ...(state.sent || {}) }, kinds: { ...(state.kinds || {}) }, lastEmailAt: Number(state.lastEmailAt) || 0 };
  const current = new Set(problems.map(problem => problem.key));
  // Forget problems that went away (so they alert again if they come back later).
  for (const key of Object.keys(next.seen)) if (!current.has(key)) delete next.seen[key];
  for (const key of Object.keys(next.sent)) if (!current.has(key)) delete next.sent[key];
  const due = [];
  for (const problem of problems) {
    if (!next.seen[problem.key]) next.seen[problem.key] = now;
    if (!problem.immediate && now - next.seen[problem.key] < (problem.lastsMs ?? LASTS_MS)) continue;
    if (next.sent[problem.key] && now - next.sent[problem.key] < (problem.resendMs || RESEND_MS)) continue;
    // The same kind of trouble already emailed today (urgent driver issues excepted).
    const kindSent = next.kinds[kindOf(problem.key)];
    if (!problem.urgent && kindSent && now - kindSent < RESEND_MS) continue;
    due.push(problem);
  }
  // Quiet hours (Daniel 2026-11-28: "I don't want to get bombarded"): nothing between 9 PM and
  // 6 AM; whatever is still wrong goes out at 6 AM.
  // Urgent driver issues (breakdown, accident...) go out even then.
  // An urgent one also skips the 10-minute gap between emails.
  const sendNow = isQuietHour(now) ? due.filter(problem => problem.urgent) : due;
  const urgent = sendNow.some(problem => problem.urgent);
  if (!sendNow.length || (!urgent && now - next.lastEmailAt < GAP_MS)) return { send: [], state: next };
  for (const problem of sendNow) { next.sent[problem.key] = now; next.kinds[kindOf(problem.key)] = now; }
  for (const [kind, at] of Object.entries(next.kinds)) if (now - at >= RESEND_MS) delete next.kinds[kind];
  next.lastEmailAt = now;
  return { send: sendNow, state: next };
}

function buildAlertEmail(problems, now = Date.now()) {
  const time = new Date(now).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  const subject = problems.length === 1
    ? `TMS needs you: ${problems[0].title}`
    : `TMS needs you: ${problems.length} things (${problems[0].title}...)`;
  const text = [
    `As of ${time}, your TMS computer reports:`,
    '',
    ...problems.flatMap(problem => [`${problem.level === 'bad' ? '[!]' : '[ ]'} ${problem.title}`, problem.detail ? `    ${problem.detail}` : '', '']),
    'Open the TMS (Today panel) to see more. You get at most one email an hour, and each kind of problem once a day.',
    'To turn these emails off: bot\\alerts-settings.json -> "enabled": false.'
  ].filter((line, index, lines) => line !== '' || lines[index - 1] !== '').join('\n');
  return { subject, text };
}

let lastCheck = 0;
let running = false;
// One pass (the watchdog calls it every 10 seconds; it runs at most once a minute).
async function checkAlerts({ log = console.log, now = Date.now(), fetchImpl = fetch } = {}) {
  if (running || now - lastCheck < CHECK_EVERY_MS) return [];
  const settings = { enabled: true, ...readJson(SETTINGS_FILE, {}) };
  if (!settings.enabled) return [];
  running = true;
  lastCheck = now;
  try {
    delete require.cache[require.resolve('./today')];
    const { readToday } = require('./today');
    const { readChatStatus } = require('./chat-inbox');
    const problems = [...(readToday({ chatBot: readChatStatus(now), now }).problems || [])];
    try {
      const inbox = require('./chat-inbox');
      const items = typeof inbox.listInbox === 'function' ? inbox.listInbox() : [];
      const waiting = chatWaitingProblem(items, now);
      if (waiting) problems.push(waiting);
    } catch { /* no inbox */ }
    const unconfirmed = unconfirmedProblem(readJson(UNCONFIRMED_FILE, null), now);
    if (unconfirmed) problems.push(unconfirmed);
    problems.push(...callOfferProblems(readJson(CALL_OFFERS_FILE, null), now));
    problems.push(...stuckRestartProblems(require('./stuck').readStuckRestarts(), now));
    try {
      problems.push(...teamProblems(await readTeamRows(fetchImpl, now), now));
    } catch (error) { log(`Teammates' bot status could not be read: ${error.message}`); }
    try {
      const doneDir = path.join(__dirname, 'chat-inbox', 'done');
      const items = fs.readdirSync(doneDir).filter(name => name.endsWith('.json'))
        .map(name => readJson(path.join(doneDir, name), null)).filter(Boolean);
      problems.push(...missingListProblems(items, now));
    } catch { /* no chat history yet */ }
    const { send, state } = planAlerts(problems, readJson(STATE_FILE, {}), now);
    if (send.length) {
      const { subject, text } = buildAlertEmail(send, now);
      const response = await fetchImpl(EMAIL_URL, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'alertSelf', subject, text }), signal: AbortSignal.timeout(30000)
      });
      if (!response.ok) {
        const reason = await response.text().catch(() => '');
        log(`Alert email could not be sent (HTTP ${response.status}): ${reason.slice(0, 200)}. Trying again in a minute.`);
        return [];
      }
      log(`Alert emailed to you: ${send.map(problem => problem.title).join(' | ')}`);
    }
    saveJson(STATE_FILE, state);
    return send;
  } catch (error) {
    log(`Alert check failed: ${error.message}`);
    return [];
  } finally {
    running = false;
  }
}

module.exports = { checkAlerts, planAlerts, buildAlertEmail, chatWaitingProblem, unconfirmedProblem, callOfferProblems, missingListProblems, stuckRestartProblems, teamProblems, LASTS_MS, GAP_MS, RESEND_MS };
