// Which postings the TMS asked to take off Landstar, and when (Daniel 2026-12-10: the second try of
// a cut-off upload re-posted 7 Paramount loads that were covered while the file waited). Every
// removal request the TMS sends (status-server.js POST /unpost) is noted here by its posting key
// (origin ZIP | destination ZIP | pickup end | weight); bot/review-settle.js leaves such a load out
// when it sends a file again. Kept for KEEP_MS.
const fs = require('fs');
const path = require('path');
const { signature } = require('./bot-postings');

// Beside the removal queue (the tests keep both in a scratch folder: UNPOST_QUEUE_FILE).
const REQUESTS_FILE = process.env.REMOVAL_REQUESTS_FILE
  || path.join(process.env.UNPOST_QUEUE_FILE ? path.dirname(process.env.UNPOST_QUEUE_FILE) : __dirname, 'removal-requests.json');
const KEEP_MS = 3 * 24 * 60 * 60 * 1000;

function readRemovalRequests(file = REQUESTS_FILE) {
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch {
    return {};
  }
}

// postings: [{ posting: { originZip, destZip, pickupThru, weight } }] as the TMS sends them.
function noteRemovalRequests(postings, now = Date.now(), file = REQUESTS_FILE) {
  const keys = (Array.isArray(postings) ? postings : [])
    .map(item => item?.posting)
    .filter(posting => posting && posting.originZip && posting.destZip && posting.pickupThru)
    .map(posting => signature(posting.originZip, posting.destZip, posting.pickupThru, posting.weight));
  if (!keys.length) return 0;
  const saved = readRemovalRequests(file);
  for (const [key, at] of Object.entries(saved)) if (now - Number(at) > KEEP_MS) delete saved[key];
  keys.forEach(key => { saved[key] = now; });
  const temp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(saved));
    fs.renameSync(temp, file);
  } catch {
    try { fs.writeFileSync(file, JSON.stringify(saved)); } catch { /* noted next time */ }
    try { fs.unlinkSync(temp); } catch { /* gone */ }
  }
  return keys.length;
}

module.exports = { readRemovalRequests, noteRemovalRequests, REQUESTS_FILE, KEEP_MS };
