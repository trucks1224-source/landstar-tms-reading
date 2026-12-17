// 🧾 Load removal log, bot side (Daniel 2026-12-17; the TMS side is src/lib/removalLog.js). The TMS sends one
// record per save that took loads out of the list (POST /load-removals on the posting bot's server); each goes
// as one line in logs/load-removals-YYYY-MM-DD.jsonl. GET /load-removals?date=2026-12-17&limit=50 reads them
// back, newest last, so the loads that left the TMS and what took them out can be read from the main PC.
const fs = require('fs');
const path = require('path');

const LOG_DIR = process.env.ACTIVITY_LOG_DIR || path.join(__dirname, 'logs');
const MAX_BODY = 600 * 1024;

const dayOf = (now = Date.now()) => {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const fileOf = (day, logDir = LOG_DIR) => path.join(logDir, `load-removals-${day}.jsonl`);

// One record (an object with a loads list) -> one line in today's file. Returns false for anything else.
function appendRemoval(record, { now = Date.now(), logDir = LOG_DIR } = {}) {
  if (!record || typeof record !== 'object' || !Array.isArray(record.loads) || !record.loads.length) return false;
  fs.mkdirSync(logDir, { recursive: true });
  fs.appendFileSync(fileOf(dayOf(now), logDir), `${JSON.stringify({ ...record, received: new Date(now).toISOString() })}\n`);
  return true;
}

// The day's records (default today), the last `limit` of them.
function readRemovals({ date = '', limit = 100, now = Date.now(), logDir = LOG_DIR } = {}) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(date)) ? String(date) : dayOf(now);
  let text = '';
  try { text = fs.readFileSync(fileOf(day, logDir), 'utf8'); } catch { return { date: day, records: [] }; }
  const records = text.split('\n').filter(Boolean).map(line => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);
  const keep = Math.min(Math.max(Number(limit) || 100, 1), 1000);
  return { date: day, total: records.length, records: records.slice(-keep) };
}

module.exports = { appendRemoval, readRemovals, MAX_BODY, dayOf };
