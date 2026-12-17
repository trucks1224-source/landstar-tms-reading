// Raises Daniel approved in the TMS's "Over $1,500: your call" list (Daniel 2026-12-16). A posted load bumped
// again by more than $1,500 is not raised by the board check (bot/hazmat-watch.js) until he approves it; then the
// next pass raises it to the other agent's rate + $25, up to the rate he approved. Kept 2 days.
// Written by the status server (POST /approve-raise), read by the rate worker. Tested in approved-raises.test.js.
const fs = require('fs');
const path = require('path');

const FILE = process.env.APPROVED_RAISES_FILE || path.join(__dirname, 'approved-raises.json');
const KEEP_MS = 2 * 24 * 60 * 60 * 1000;

function readApproved(file = FILE, now = Date.now()) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Object.fromEntries(Object.entries(data || {}).filter(([, entry]) => now - Number(entry?.at || 0) < KEEP_MS));
  } catch {
    return {};
  }
}

function approveRaise(landstarLoadId, rate, file = FILE, now = Date.now()) {
  const id = String(landstarLoadId || '').replace(/\D/g, '');
  const value = Number(rate);
  if (!id || !(value > 0)) throw new Error('A Landstar load # and a rate are needed.');
  const data = readApproved(file, now);
  data[id] = { rate: Math.round(value), at: now };
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(data, null, 1));
  fs.renameSync(temp, file);
  return data[id];
}

// The rate Daniel approved for this posting (0 = none).
function approvedRate(landstarLoadId, approved = readApproved()) {
  return Number(approved[String(landstarLoadId || '').replace(/\D/g, '')]?.rate) || 0;
}

module.exports = { readApproved, approveRaise, approvedRate, FILE };
