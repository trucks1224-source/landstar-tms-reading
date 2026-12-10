// "Today" in the TMS (Daniel 2026-11-27): what the bots did today and what needs attention,
// read from their logs and folders. The TMS server serves it at GET /api/today.
//
//   uploads   every file the upload bot sent to Landstar today, and every failure
//   rates     per account: loads checked on the board, rates raised, loads skipped (ATZ has it)
//   reviews   files waiting in Downloads/landstar-upload-review (uploads whose result is unknown)
//   chat      what came in from Google Chat today (bot/chat-inbox and its done folder)
//   problems  what Daniel must look at now (the TMS shows them in a red banner, with a sound)
//
// The parse* functions are pure (tested in today.test.js).
const fs = require('fs');
const os = require('os');
const path = require('path');

const LOG_DIR = process.env.BOT_LOG_DIR || path.join(__dirname, 'logs');
const REVIEW_DIR = process.env.UPLOAD_REVIEW_DIR || path.join(os.homedir(), 'Downloads', 'landstar-upload-review');
const CHAT_INBOX_DIR = process.env.CHAT_INBOX_DIR || path.join(__dirname, 'chat-inbox');

// Uploads failing for this long in a row (no file got through) is a problem.
const UPLOAD_FAILING_AFTER_MS = 3 * 60 * 1000;

const dayStamp = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

// "Landstar_Bulk_R_X_O_2429200___ATZ_P_1of2__1.xlsx" -> "R X O 2429200 - ATZ P". The export
// file name is the account with every space and dash turned into "_", so a run of 2+ "_" was
// " - " (or "- ") and a single "_" a space. key = letters and digits only, for matching.
function accountFromFile(fileName) {
  const base = String(fileName || '').replace(/\.(xlsx|xls|csv)$/i, '')
    .replace(/^Landstar_Bulk_/i, '')
    .replace(/(?:\s*\(\d+\))+$/, '')
    .replace(/_+\d+$/, '')
    .replace(/_\d+of\d+$/i, '')
    .replace(/_+$/, '');
  const name = base.replace(/_{2,}/g, ' - ').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  return { name, key: name.toUpperCase().replace(/[^A-Z0-9]/g, '') };
}

// The time a bot log line was written: "[09:20:41] ..." on `day` -> ms.
function lineTime(line, day) {
  const match = String(line).match(/^\[(\d{2}):(\d{2}):(\d{2})\]/);
  if (!match) return 0;
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, Number(match[1]), Number(match[2]), Number(match[3])).getTime();
}

// Upload bot log -> [{ at, file, account, ok, message }] in time order.
function parseUploadLog(text, day) {
  const events = [];
  let current = '';
  let lastAt = 0;
  for (const line of String(text || '').split(/\r?\n/)) {
    // A message that starts on a new line (">>> ACTION NEEDED ...") has no time of its own:
    // it was written with the line above.
    const at = lineTime(line, day) || lastAt;
    lastAt = at;
    const uploading = line.match(/Uploading:\s*(\S.*\.xlsx)\s*$/i);
    if (uploading) { current = uploading[1].trim(); continue; }
    const done = line.match(/Done:\s*(\S.*\.xlsx)\s*$/i);
    if (done) {
      const file = done[1].trim();
      events.push({ at, file, account: accountFromFile(file), ok: true, message: 'Posted on Landstar' });
      current = '';
      continue;
    }
    const failed = line.match(/ERROR\s+(?:\[[^\]]*\]\s*)?(?:!\s*)?(Uploads stopped:|Submission outcome unknown:)\s*(.*)$/i);
    if (failed) {
      const message = `${failed[1]} ${failed[2]}`.replace(/\s+/g, ' ').replace(/(Check C:\\\S+.*)$/i, '').trim();
      events.push({ at, file: current, account: accountFromFile(current), ok: false, unknown: /outcome unknown/i.test(failed[1]), message: message.slice(0, 300) });
      continue;
    }
    if (/ACTION NEEDED: .*Landstar login page|ACTION NEEDED: log in to Landstar/i.test(line)) {
      events.push({ at, file: '', account: accountFromFile(''), ok: false, signIn: true, message: 'The upload bot is waiting for the Landstar sign-in' });
    }
    if (/LOGGED IN TO LANDSTAR|Logged in\. Waiting for exports/i.test(line)) {
      events.push({ at, file: '', account: accountFromFile(''), ok: true, signedIn: true, message: 'Signed in to Landstar' });
    }
  }
  return events;
}

// Rate-check log -> { accountKey: { name, checked, raised, skippedAtz, raises: [...] } }.
function parseRatesLog(text) {
  const byAccount = {};
  let current = null;
  const entry = account => {
    byAccount[account.key] = byAccount[account.key] || { name: account.name, checked: 0, raised: 0, skippedAtz: 0, raises: [] };
    return byAccount[account.key];
  };
  for (const line of String(text || '').split(/\r?\n/)) {
    const header = line.match(/Rate check:\s*(\S.*\.xlsx)/i);
    if (header) { current = entry(accountFromFile(header[1])); continue; }
    if (!current || !/\brow \d+:/i.test(line)) continue;
    current.checked += 1;
    if (/SKIPPED - already posted by ATZ/i.test(line)) current.skippedAtz += 1;
    const raise = line.match(/row \d+:\s*(.+?)\s+on\s+\S+\s+\$(\d+)\s*->\s*\$(\d+)\s*\(top:\s*(\w+)/i);
    if (raise) {
      current.raised += 1;
      if (current.raises.length < 20) current.raises.push({ lane: raise[1], from: Number(raise[2]), to: Number(raise[3]), agency: raise[4] });
    }
  }
  return byAccount;
}

// Where clicking a problem takes Daniel (POST /api/go, Daniel 2026-11-27: "take me to exactly
// where the error is"): a bot's window, the review folder, or starting the watchdog.
const GO_FOR_HEALTH_ROW = { upload: 'upload', helper: 'helper', removal: 'removal', rates: 'rates', emailbot: 'emailbot', watchdog: 'watchdog' };

// What needs Daniel now, from the parsed day. health = the system check report (rows).
// [{ key, level: 'bad'|'warn', title, detail, go }]
const CHAT_STUCK_AFTER_MS = 10 * 60 * 1000;

function findProblems({ uploads = [], reviews = [], health = null, chatBot = null, now = Date.now() }) {
  const problems = [];
  // Uploads failing: the newest upload event is a failure and nothing got through since.
  const fileEvents = uploads.filter(event => event.file || event.signIn || event.signedIn);
  const last = fileEvents[fileEvents.length - 1];
  if (last && !last.ok) {
    let firstFailure = last.at;
    for (let index = fileEvents.length - 1; index >= 0 && !fileEvents[index].ok; index -= 1) firstFailure = fileEvents[index].at;
    if (last.signIn) {
      problems.push({ key: `upload-signin-${firstFailure}`, level: 'bad', title: 'Upload bot needs the Landstar sign-in', detail: 'Sign in to Landstar in the upload bot window (far-left screen). Nothing posts until then.', go: 'upload' });
    } else if (now - firstFailure >= UPLOAD_FAILING_AFTER_MS || last.unknown) {
      const failures = fileEvents.filter(event => !event.ok && event.at >= firstFailure).length;
      problems.push({
        key: `upload-failing-${firstFailure}`, level: 'bad',
        title: last.unknown ? `Upload of ${last.account.name || 'a file'} may not have posted` : `Uploads to Landstar are failing (${failures} in a row since ${new Date(firstFailure).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })})`,
        // 12/09: Daniel exported again after a cut-off upload. Its loads are finished by the bot's draft
        // cleanup (posted, or deleted when already on the board) within about 10 minutes: say so.
        detail: `${last.unknown ? 'No need to export again: loads left as drafts are posted (or deleted if already on the board) by the bot within about 10 minutes. ' : ''}${last.message}${last.file ? ` (${last.file})` : ''}`,
        go: 'upload'
      });
    }
  }
  // Only uploads the bot already sent once more and that still did not post are Daniel's to check
  // (bot/review-settle.js settles the rest; Daniel 2026-12-08: "only alarms that really need my attention").
  reviews = reviews.filter(item => item.retried);
  if (reviews.length) {
    problems.push({
      key: `reviews-${reviews.map(item => item.file).sort().join('|')}`, level: 'warn',
      title: `${reviews.length} upload${reviews.length === 1 ? '' : 's'} to check on Landstar`,
      detail: `Landstar never confirmed these, even after the bot sent the missing loads a second time. Check Bulk Postings, then use Send again or Clear on each: ${reviews.map(item => item.account.name || item.file).join(', ')}`,
      go: 'review-folder',
      // For the TMS's Send again / Clear buttons (bot/review-settle.js handleReviewFile).
      reviewFiles: reviews.map(item => ({ file: item.file, name: item.account.name || item.file, at: item.at }))
    });
  }
  for (const row of health?.rows || []) {
    if (!['bad', 'warn'].includes(row.level) || row.id === 'restart') continue;
    problems.push({ key: `health-${row.id}-${row.detail}`, level: row.level, title: `${row.label}: ${row.detail}`, detail: row.fix || '', go: GO_FOR_HEALTH_ROW[row.id] || '' });
  }
  if (chatBot && chatBot.state === 'signing-in') {
    problems.push({ key: `chat-signin-${chatBot.pid}`, level: 'warn', title: 'Google Chat bot needs the Google sign-in', detail: chatBot.message || 'Sign in in the Chrome window it opened, then close that window.', go: 'chatbot' });
  } else if (chatBot && Number(chatBot.failingSince) && now - Number(chatBot.failingSince) >= CHAT_STUCK_AFTER_MS) {
    // Still "running", but every check fails (2026-11-27: 16 RXO lists missed in 1.5 hours).
    const minutes = Math.round((now - Number(chatBot.failingSince)) / 60000);
    problems.push({
      key: `chat-stuck-${chatBot.failingSince}`, level: 'bad',
      title: `Google Chat bot can't read the chats (failing for ${minutes} min)`,
      detail: `${chatBot.message || ''} New lists are not coming in. Look at the Chat bot window; if it stays stuck, close it and the watchdog starts it again.`.trim(),
      go: 'chatbot'
    });
  } else if (chatBot && chatBot.state === 'blocked') {
    problems.push({ key: `chat-blocked-${chatBot.message}`, level: 'bad', title: 'Google Chat bot stopped', detail: chatBot.message || '', go: 'chatbot' });
  }
  return problems;
}

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return ''; }
}

// This file is loaded fresh on every check by processes that run for days (the watchdog's alert
// check, bot/alerts.js; the TMS server). What it loads must be fresh too: after the update of
// 2026-12-10 the watchdog still held the older bot/review-settle.js, and its alert check failed
// every minute with "wasRetried is not a function". These few files keep nothing in memory.
function freshReviewSettle() {
  for (const name of ['./bot-postings', './removal-requests', './upload-safety', './review-settle']) {
    try { delete require.cache[require.resolve(name)]; } catch { /* not loaded yet */ }
  }
  return require('./review-settle');
}

// Upload files waiting for review (the .xlsx files; their screenshots and replies sit beside them).
function readReviews(dir = REVIEW_DIR, retried = null) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  names = names.filter(name => /\.xlsx$/i.test(name));
  if (!names.length) return [];
  let wasRetried = () => false;
  try {
    const settle = freshReviewSettle();
    const marks = retried || settle.readRetried();
    if (typeof settle.wasRetried === 'function') wasRetried = file => settle.wasRetried(file, marks);
  } catch { /* the list still shows; nothing is marked "sent twice" */ }
  return names.map(name => {
    let at = 0;
    try { at = fs.statSync(path.join(dir, name)).mtimeMs; } catch { /* unknown */ }
    // Sent a second time already (by its name and its loads: file names repeat every day).
    return { file: name, at, account: accountFromFile(name), retried: wasRetried(path.join(dir, name)) };
  }).sort((a, b) => a.at - b.at);
}

// Google Chat items saved today (waiting and done), newest first.
function readChatToday(day, dir = CHAT_INBOX_DIR) {
  const items = [];
  for (const [folder, done] of [[dir, false], [path.join(dir, 'done'), true]]) {
    let names = [];
    try { names = fs.readdirSync(folder); } catch { continue; }
    for (const name of names.filter(item => item.endsWith('.json'))) {
      try {
        const meta = JSON.parse(fs.readFileSync(path.join(folder, name), 'utf8'));
        if (dayStamp(new Date(meta.savedAt)) !== day) continue;
        items.push({ at: meta.savedAt, chat: meta.chat, type: meta.type, label: meta.label || meta.fileName || '', done });
      } catch { /* skip */ }
    }
  }
  return items.sort((a, b) => b.at - a.at);
}

// Everything for the TMS: { day, uploads, rates, reviews, chat, problems }.
function readToday({ health = null, chatBot = null, now = Date.now() } = {}) {
  const day = dayStamp(new Date(now));
  const uploads = parseUploadLog(readText(path.join(LOG_DIR, `upload-${day}.log`)), day);
  const rates = parseRatesLog(readText(path.join(LOG_DIR, `rates-${day}.log`)));
  const reviews = readReviews();
  const chat = readChatToday(day);
  return { day, at: now, uploads, rates, reviews, chat, problems: findProblems({ uploads, reviews, health, chatBot, now }) };
}

module.exports = { accountFromFile, parseUploadLog, parseRatesLog, findProblems, readToday, readReviews, UPLOAD_FAILING_AFTER_MS };
