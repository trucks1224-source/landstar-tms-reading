// Nightly RXO reset (Daniel 2026-12-16: "Every day after 6:00 PM I want you to delete all our RXO loads from
// Landstar and start fresh from the list in the morning"; his bots and teammates' bots alike).
//   - After 6 PM, once a day, the removal bot asks for "Mass unpost RXO" (bot/mass-unpost.js): every RXO
//     posting under this computer's codes comes off the board (protected loads stay) and waiting RXO export
//     files are set aside in Downloads\landstar-held-rxo (not deleted).
//   - From 6 PM to 6 AM no RXO export is posted: any that appears is set aside the same way, so nothing
//     goes back up overnight. The morning lists (in the chat around 7 AM) post fresh.
// Runs where removal.js runs: Daniel's bot PC and every teammate's computer (team-removal.js). Local time.
const fs = require('fs');
const os = require('os');
const path = require('path');

const CLEAR_HOUR = 18; // 6 PM
const MORNING_HOUR = 6; // 6 AM
const RXO_PREFIX = 'landstar_bulk_r_x_o_';
const STATE_FILE = process.env.NIGHTLY_RXO_FILE || path.join(__dirname, 'nightly-rxo-state.json');

const dayOf = (now = Date.now()) => {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const inNightHold = (now = Date.now()) => {
  const hour = new Date(now).getHours();
  return hour >= CLEAR_HOUR || hour < MORNING_HOUR;
};
const isRxoExport = name => String(name).toLowerCase().startsWith(RXO_PREFIX) && /\.xlsx?$/i.test(name);

function readState(file = STATE_FILE) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { return {}; }
}

// True once a day, from 6 PM to midnight, until the clear has been asked for.
function nightlyClearDue(now = Date.now(), file = STATE_FILE) {
  return new Date(now).getHours() >= CLEAR_HOUR && readState(file).day !== dayOf(now);
}
function markNightlyClear(now = Date.now(), file = STATE_FILE) {
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({ day: dayOf(now), at: now }));
  fs.renameSync(temp, file);
}

// Between 6 PM and 6 AM: RXO export files waiting in the folder are set aside (Downloads\landstar-held-rxo).
function holdNightRxoExports(folder, { now = Date.now(), held = path.join(os.homedir(), 'Downloads', 'landstar-held-rxo') } = {}) {
  if (!inNightHold(now)) return [];
  let names = [];
  try { names = fs.readdirSync(folder).filter(isRxoExport); } catch { return []; }
  const moved = [];
  for (const name of names) {
    try {
      fs.mkdirSync(held, { recursive: true });
      fs.renameSync(path.join(folder, name), path.join(held, name));
      try { fs.unlinkSync(path.join(folder, `${name}.helper-lock`)); } catch { /* no lock */ }
      moved.push(name);
    } catch { /* in use: tried again on the next look */ }
  }
  return moved;
}

module.exports = { nightlyClearDue, markNightlyClear, holdNightRxoExports, inNightHold, isRxoExport, dayOf, CLEAR_HOUR, MORNING_HOUR };
