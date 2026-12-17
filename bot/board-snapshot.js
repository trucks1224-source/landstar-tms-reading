// Live board snapshot (Daniel 2026-11-28: the TMS's posted count must be exactly what is on
// Landstar, and drivers only know Landstar's load numbers). Every BOARD_SNAPSHOT_MS the removal bot
// reads every live posting under this computer's codes and saves them by posting key (origin ZIP |
// destination ZIP | pickup end | weight); the TMS reads it (GET /board-postings) and matches its
// loads (src/lib/boardPostings.js).
const fs = require('fs');
const path = require('path');

const SNAPSHOT_FILE = process.env.BOARD_SNAPSHOT_FILE || path.join(__dirname, 'board-postings.json');
const BOARD_SNAPSHOT_MS = 10 * 60 * 1000;

function readBoardSnapshot() {
  try { return JSON.parse(fs.readFileSync(SNAPSHOT_FILE, 'utf8')); } catch { return null; }
}

// Board postings -> { key: { loadId, agency, revenue } } (newest posting wins a duplicate key).
function snapshotFromPostings(postings, now = Date.now()) {
  const { postingSignature } = require('./bot-postings');
  const byKey = {};
  for (const posting of postings || []) {
    const key = postingSignature(posting);
    const postedAt = Number(String(posting.OrderDate || '').match(/-?\d+/)?.[0]) || 0;
    if (byKey[key] && byKey[key].postedAt > postedAt) continue;
    byKey[key] = { loadId: String(posting.LoadId), agency: String(posting.Agency || '').trim(), revenue: Number(posting.TotalRevenue) || 0, postedAt };
  }
  return { at: now, count: Object.keys(byKey).length, postings: byKey };
}

async function takeBoardSnapshot(context, log = console.log) {
  const { openBoard, OWN_POSTING_CODES } = require('./rate-check');
  const { listPostings } = require('./dedupe');
  const board = await openBoard(context, () => {});
  const postings = await listPostings(board, OWN_POSTING_CODES, () => {});
  // Which codes this copy covers (12/14), so the TMS leaves other agents' postings alone even when
  // none of a code's postings is live.
  const snapshot = { ...snapshotFromPostings(postings), codes: OWN_POSTING_CODES.map(code => String(code).trim().toUpperCase()) };
  const temp = `${SNAPSHOT_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(snapshot));
  fs.renameSync(temp, SNAPSHOT_FILE);
  log(`Board snapshot: ${snapshot.count} live posting(s) under ${OWN_POSTING_CODES.join(', ')}.`);
  return snapshot;
}

module.exports = { BOARD_SNAPSHOT_MS, readBoardSnapshot, snapshotFromPostings, takeBoardSnapshot };
