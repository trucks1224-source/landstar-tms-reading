// Bot activity (Daniel 2026-12-05: "Do the bot activity view"): what happened to each export file and
// what went wrong today, for the TMS's System check -> Bot activity window (GET /activity on the
// status server). Built only from what the bots already leave behind, so nothing new is tracked:
//   - export files move through folders as they go (Downloads -> landstar-upload-review ->
//     landstar-uploaded / landstar-upload-errors / landstar-skipped-atz ...);
//   - every bot writes bot/logs/<bot>-<date>.log with a time on each line.
const fs = require('fs');
const os = require('os');
const path = require('path');

const DOWNLOADS = process.env.ACTIVITY_DOWNLOADS || path.join(os.homedir(), 'Downloads');
const LOG_DIR = process.env.ACTIVITY_LOG_DIR || path.join(__dirname, 'logs');
const EXPORT_FILE = /^Landstar_Bulk_.+\.xlsx$/i;
const RECENT_MS = 24 * 60 * 60 * 1000;
const MAX_EXPORTS = 80;
const MAX_STEPS = 8;
const MAX_PROBLEMS = 40;

// Where a file is says how far it got.
const FOLDERS = [
  { folder: '', stage: 'waiting', label: 'Waiting for the bot' },
  { folder: 'landstar-upload-review', stage: 'review', label: 'Being uploaded, or needs a look' },
  { folder: 'landstar-upload-errors', stage: 'error', label: 'Landstar refused some loads' },
  { folder: 'landstar-uploaded', stage: 'uploaded', label: 'Uploaded to Landstar' },
  { folder: 'landstar-skipped-atz', stage: 'skipped', label: 'Not uploaded: ATZ already posted every load' },
  { folder: 'landstar-old-exports', stage: 'skipped', label: 'Set aside: from before today' },
  { folder: 'landstar-held-rxo', stage: 'held', label: 'Held: RXO removed from the board' },
  { folder: 'landstar-held-ameri', stage: 'held', label: 'Held: AMERI removed from the board' }
];

// "Landstar_Bulk_R_X_O_2429200___VAN_1of2__1.xlsx" -> "R X O 2429200 - VAN (1 of 2)"
function describeFile(name) {
  const stem = name.replace(/^Landstar_Bulk_/i, '').replace(/\.xlsx$/i, '').replace(/(?:__\d+| \(\d+\))+$/, '');
  const part = stem.match(/_(\d+)of(\d+)$/);
  const base = (part ? stem.slice(0, part.index) : stem).replace(/___/g, ' - ').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  return part ? `${base} (${part[1]} of ${part[2]})` : base;
}

const stemOf = name => name.replace(/\.xlsx$/i, '').replace(/(?:__\d+| \(\d+\))+$/, '');

function todayLogFiles(now, logDir) {
  const day = new Date(now);
  const pad = value => String(value).padStart(2, '0');
  const stamp = `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
  try {
    return fs.readdirSync(logDir).filter(file => file.endsWith(`-${stamp}.log`))
      .map(file => ({ bot: file.slice(0, -`-${stamp}.log`.length), full: path.join(logDir, file) }));
  } catch {
    return [];
  }
}

// Today's log lines, oldest first: { bot, time: "HH:MM:SS", text }.
function readTodayLines(now, logDir) {
  const lines = [];
  for (const { bot, full } of todayLogFiles(now, logDir)) {
    let text = '';
    try { text = fs.readFileSync(full, 'utf8'); } catch { continue; }
    let time = '';
    for (const raw of text.split(/\r?\n/)) {
      const match = raw.match(/^\[(\d{1,2}:\d{2}:\d{2})\]\s?(.*)$/);
      if (match) time = match[1];
      const body = (match ? match[2] : raw).trim();
      if (body) lines.push({ bot, time, text: body });
    }
  }
  return lines.sort((a, b) => a.time.localeCompare(b.time));
}

// The bots print real errors as "ERROR ..." (capitals) or "! ..."; a word like "error drafts" in a
// normal line is not a problem (2026-12-05: "Processing ... Bulk Postings error drafts" was listed).
const PROBLEM_START = /^(?:ERROR\b|!|>>> ACTION NEEDED)/;
const PROBLEM_WORDS = /\bfailed\b|\brefused\b|could not|did not confirm|not answering/i;
const isProblem = text => PROBLEM_START.test(text) || PROBLEM_WORDS.test(text);

function listExports(now, downloads, isPrechecked) {
  const files = [];
  for (const { folder, stage, label } of FOLDERS) {
    const dir = folder ? path.join(downloads, folder) : downloads;
    let names = [];
    try { names = fs.readdirSync(dir).filter(name => EXPORT_FILE.test(name)); } catch { continue; }
    for (const name of names) {
      let stat;
      try { stat = fs.statSync(path.join(dir, name)); } catch { continue; }
      if (now - stat.mtimeMs > RECENT_MS) continue;
      const checked = stage === 'waiting' && isPrechecked(path.join(dir, name));
      files.push({
        file: name,
        customer: describeFile(name),
        stage: checked ? 'checked' : stage,
        label: checked ? 'Rate-checked, waiting to upload' : label,
        exportedAt: Math.round(Math.min(stat.birthtimeMs || stat.mtimeMs, stat.mtimeMs)),
        changedAt: Math.round(stat.mtimeMs)
      });
    }
  }
  return files.sort((a, b) => b.changedAt - a.changedAt).slice(0, MAX_EXPORTS);
}

function buildActivity({ now = Date.now(), downloads = DOWNLOADS, logDir = LOG_DIR, isPrechecked } = {}) {
  const checkedTest = isPrechecked || (file => { try { return require('./prechecked').isPrechecked(file); } catch { return false; } });
  const lines = readTodayLines(now, logDir);
  const exports = listExports(now, downloads, checkedTest).map(item => {
    const stem = stemOf(item.file);
    const steps = lines.filter(line => line.text.includes(stem)).slice(-MAX_STEPS)
      .map(line => ({ bot: line.bot, time: line.time, text: line.text.replace(/Landstar_Bulk_/g, '') }));
    return { ...item, steps };
  });
  // The same problem again and again (a failing check every 35 seconds) is one line with a count,
  // newest first.
  const grouped = new Map();
  for (const line of lines.filter(item => isProblem(item.text))) {
    const key = `${line.bot}|${line.text}`;
    const seen = grouped.get(key);
    grouped.set(key, { bot: line.bot, text: line.text, time: line.time, firstTime: seen ? seen.firstTime : line.time, count: (seen?.count || 0) + 1 });
  }
  const problems = [...grouped.values()].sort((a, b) => b.time.localeCompare(a.time)).slice(0, MAX_PROBLEMS);
  return { at: now, exports, problems };
}

// One bot's latest log lines today (GET /activity?log=chatbot), to see what a bot did without going to the
// bot computer (2026-12-14: the 12:56 PM RXO lists were missed and nothing said why).
function botLogLines(bot, { now = Date.now(), logDir = LOG_DIR, limit = 200 } = {}) {
  const name = String(bot || '').replace(/[^a-z0-9-]/gi, '');
  if (!name) return [];
  return readTodayLines(now, logDir).filter(line => line.bot === name).slice(-Math.min(Math.max(Number(limit) || 200, 1), 1000));
}

module.exports = { buildActivity, describeFile, botLogLines };
