// Which of our Landstar postings the board rate check already raised once (Daniel, 2026-12-08):
// "always bump the agents the first time; if the agent comes back and bumps you, that's when you
// apply that $1500". Per LOAD, not per agency code: some agencies use several codes to trick him,
// so after the first raise on a load, any later bump (any code) is matched only up to +$1,500.
const fs = require('fs');
const path = require('path');

const MAX_RAISE = 1500;
const HISTORY_FILE = process.env.RAISE_HISTORY_FILE || path.join(__dirname, 'raise-history.json');
const KEEP_MS = 21 * 86400000;

const agencyKey = agency => String(agency || '').trim().toUpperCase();
const entryKey = (loadId, agency) => `${String(loadId)}|${agencyKey(agency)}`;

// The raise target, held to +$1,500 over our rate when this agent already bumped us back
// on this load. A load with no rate yet ($0) is never held.
function capRaise(from, wanted) {
  if (!(Number(from) > 0)) return { to: Number(wanted), capped: false };
  const limit = Number(from) + MAX_RAISE;
  return Number(wanted) > limit ? { to: limit, capped: true, wanted: Number(wanted) } : { to: Number(wanted), capped: false };
}

function readHistory(file = HISTORY_FILE) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

// True once we raised this load before, whichever agency code we beat then.
function hasBeaten(history, loadId) {
  const prefix = `${String(loadId)}|`;
  return Object.keys(history).some(key => key.startsWith(prefix));
}

// Remembers the agent we just beat on this load (and drops entries older than 3 weeks).
function recordBeaten(loadId, agency, { file = HISTORY_FILE, now = Date.now() } = {}) {
  if (String(loadId ?? '') === '') return;
  const history = readHistory(file);
  for (const [key, at] of Object.entries(history)) if (now - Number(at) > KEEP_MS) delete history[key];
  history[entryKey(loadId, agency)] = now;
  try {
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(history));
    fs.renameSync(`${file}.tmp`, file);
  } catch (error) {
    console.error('Could not save the raise history:', error.message);
  }
}

module.exports = { MAX_RAISE, capRaise, readHistory, hasBeaten, recordBeaten, HISTORY_FILE };
