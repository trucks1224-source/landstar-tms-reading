// 🔒 Loads Daniel locked at their rate (src/app/rateLocks.js, Daniel 2026-12-09): the rate worker and
// the export rate check never raise them. The TMS sends the keys (POST /rate-locks, status-server.js);
// they are kept in bot/rate-locks.json. rateLockKey must stay the same as the TMS's (rateLocks.test.js).
const fs = require('fs');
const path = require('path');

const LOCKS_FILE = process.env.RATE_LOCKS_FILE || path.join(__dirname, 'rate-locks.json');
const zip5 = value => String(value ?? '').trim().slice(0, 5);
const day = value => {
  const match = String(value ?? '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/);
  if (!match) return '';
  return `${match[1].padStart(2, '0')}/${match[2].padStart(2, '0')}/${match[3].slice(-2)}`;
};
const pounds = value => Math.round(Number(String(value ?? '').replace(/[^\d.]/g, '')) || 0);

function rateLockKey(originZip, destZip, pickup, weight) {
  return [zip5(originZip), zip5(destZip), day(pickup), pounds(weight)].join('|');
}

function readRateLocks() {
  try { return new Set(JSON.parse(fs.readFileSync(LOCKS_FILE, 'utf8')).keys || []); } catch { return new Set(); }
}

function writeRateLocks(keys) {
  const list = [...new Set((Array.isArray(keys) ? keys : []).map(String).filter(key => /^\d{5}\|\d{5}\|\d\d\/\d\d\/\d\d\|\d+$/.test(key)))].slice(0, 5000);
  const temp = `${LOCKS_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({ at: Date.now(), keys: list }));
  fs.renameSync(temp, LOCKS_FILE);
  return list.length;
}

function isRateLocked(originZip, destZip, pickup, weight, locks = readRateLocks()) {
  return locks.has(rateLockKey(originZip, destZip, pickup, weight));
}

module.exports = { rateLockKey, readRateLocks, writeRateLocks, isRateLocked, LOCKS_FILE };
