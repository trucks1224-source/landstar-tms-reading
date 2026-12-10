// "Update Landstar TMS" is about to restart the bots (Daniel 2026-12-10: an update stopped the
// helper bot in the middle of Para VAN file 1 of 3). While new-pc/update.ps1 waits for the upload
// in progress to finish, it leaves bot/update-hold.json ({ at: ms }) and the bots start no new
// file. The updater removes its file when it is done; one older than HOLD_MAX_MS is ignored, so a
// leftover can never stop the bots.
const fs = require('fs');
const path = require('path');

const HOLD_FILE = process.env.UPDATE_HOLD_FILE || path.join(__dirname, 'update-hold.json');
const HOLD_MAX_MS = 15 * 60 * 1000;

function updateHoldActive(now = Date.now(), file = HOLD_FILE) {
  try {
    const at = Number(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')).at);
    return Number.isFinite(at) && at > 0 && now - at < HOLD_MAX_MS && at - now < 60 * 1000;
  } catch {
    return false;
  }
}

module.exports = { updateHoldActive, HOLD_FILE, HOLD_MAX_MS };
