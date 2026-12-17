// Nightly reset (Daniel 2026-12-16). First "every day after 6:00 PM delete all our RXO loads from Landstar and start
// fresh from the list in the morning"; the same evening widened to: at 7:00 PM every load comes off Landstar, every
// account EXCEPT AMERI (contract loads, kept fresh on DAT overnight), and except loads marked ⭐ Needs capacity
// ("do not take off the loads that are marked as important ... so we can work on them overnight"). His bots and
// teammates' bots alike (runs where removal.js runs). Local time.
//   - At 7 PM, once a day, the removal bot asks for the "NIGHTLY" mass unpost (bot/mass-unpost.js): protected loads
//     (protected-loads.json, ⭐ Needs capacity and booked loads in the TMS's snapshot) stay; waiting export files
//     (not AMERI) are set aside in Downloads\landstar-held-all.
//   - From 7 PM to 6 AM no export posts by itself: files that appear are set aside the same way, except AMERI and
//     exports made by hand in the TMS (Daniel working an important load at night). The morning lists post fresh.
// Tested in nightly-rxo.test.js.
const fs = require('fs');
const os = require('os');
const path = require('path');

const CLEAR_HOUR = 19; // 7 PM (6 PM, RXO only, until the evening of 12/16)
const MORNING_HOUR = 6; // 6 AM
const STATE_FILE = process.env.NIGHTLY_RXO_FILE || path.join(__dirname, 'nightly-rxo-state.json');
const HELD_FOLDER = path.join(os.homedir(), 'Downloads', 'landstar-held-all');

const dayOf = (now = Date.now()) => {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const inNightHold = (now = Date.now()) => {
  const hour = new Date(now).getHours();
  return hour >= CLEAR_HOUR || hour < MORNING_HOUR;
};
const isExportFile = name => /^Landstar_Bulk_.*\.xlsx?$/i.test(String(name));
// AMERI and Para stay up overnight (Para: Daniel 2026-12-16 6:50 PM, "do not remove my PARA loads off the board at 7:00 PM").
const isAmeriExport = name => /^Landstar_Bulk_(?:AMERI(?:CO)?_18347|Para_)/i.test(String(name));
const isRxoExport = name => /^Landstar_Bulk_R_X_O_/i.test(String(name)) && /\.xlsx?$/i.test(String(name));
// Set aside overnight: every export except AMERI and the ones Daniel made by hand.
function heldOvernight(name, isManual = file => false) {
  return isExportFile(name) && !isAmeriExport(name) && !isManual(name);
}

function readState(file = STATE_FILE) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { return {}; }
}

// True once a day, from 7 PM to midnight, until the clear has been asked for.
function nightlyClearDue(now = Date.now(), file = STATE_FILE) {
  return new Date(now).getHours() >= CLEAR_HOUR && readState(file).day !== dayOf(now);
}
function markNightlyClear(now = Date.now(), file = STATE_FILE) {
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({ day: dayOf(now), at: now }));
  fs.renameSync(temp, file);
}

// Between 7 PM and 6 AM: export files waiting in the folder are set aside (Downloads\landstar-held-all), except
// AMERI and hand exports. (Name kept from the RXO-only version: upload.js and helper-upload.js call it.)
function holdNightRxoExports(folder, { now = Date.now(), held = HELD_FOLDER, isManual } = {}) {
  if (!inNightHold(now)) return [];
  let names = [];
  const manual = isManual || (name => { try { return require('./manual-exports').isManualExport(name, { path: path.join(folder, name) }); } catch { return false; } });
  try { names = fs.readdirSync(folder).filter(name => heldOvernight(name, manual)); } catch { return []; }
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

module.exports = { nightlyClearDue, markNightlyClear, holdNightRxoExports, inNightHold, isRxoExport, isAmeriExport, heldOvernight, dayOf, CLEAR_HOUR, MORNING_HOUR, HELD_FOLDER };
