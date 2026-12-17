// Which bot runs the board rate check (Daniel 2026-12-16: "give it its own bot. Always make sure to prioritize AMERI
// loads"). On Daniel's bot PC the refresh bot runs it in its own Chrome window, between AMERI pause/unpause passes, so it
// never stops for exports. It says so in rate-watch-owner.json every loop; the rate worker (rates.js) then leaves the check
// to it, and takes it back by itself if the refresh bot stops (no word for 10 minutes). Tested in rate-watch-owner.test.js.
const fs = require('fs');
const path = require('path');

const FILE = process.env.RATE_WATCH_OWNER_FILE || path.join(__dirname, 'rate-watch-owner.json');
// 10 minutes (3 until the evening of 12/16: a slow Landstar search kept the refresh bot from saying so for 4 minutes, and
// the rate worker started its own check too, so both checked).
const FRESH_MS = 10 * 60 * 1000;

function claimRateWatch(pid = process.pid, now = Date.now(), file = FILE) {
  try {
    const temp = `${file}.${pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify({ pid, at: now }));
    fs.renameSync(temp, file);
  } catch { /* the rate worker simply keeps the check */ }
}

// True while the refresh bot has the rate check (it said so in the last 3 minutes).
function refreshBotHasRateWatch(now = Date.now(), file = FILE) {
  try {
    const owner = JSON.parse(fs.readFileSync(file, 'utf8'));
    return now - Number(owner?.at || 0) < FRESH_MS;
  } catch {
    return false;
  }
}

module.exports = { claimRateWatch, refreshBotHasRateWatch, FILE };
