// Old exports are set aside, never posted late (Daniel 2026-11-30: Ivan's bot had 409 export files
// waiting, mostly from earlier exports that never went up; posting them later puts old lists back on
// the board as duplicates. "It should not export any older list than the ones that imported today":
// each chat list replaces the old one). Before the bot looks for files to upload, every
// Landstar_Bulk_... file in Downloads saved before today (local midnight) is moved into
// Downloads\landstar-old-exports, which the bot does not upload from. They stay there 7 days in case
// one is wanted (move it back into Downloads to post it), then are deleted.
const fs = require('fs');
const path = require('path');

const FILE_PATTERN = /^Landstar_Bulk_.*\.(xlsx|xls)$/i;
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const OLD_FOLDER = 'landstar-old-exports';

// When the file was saved: the earlier of created and last changed (a rate check rewrites the file,
// which would make an old export look new by its change time alone).
function savedAt(stat) {
  const times = [stat.mtimeMs, stat.birthtimeMs].filter(time => Number.isFinite(time) && time > 0);
  return times.length ? Math.min(...times) : 0;
}

function freeName(folder, name) {
  if (!fs.existsSync(path.join(folder, name))) return name;
  const ext = path.extname(name);
  const base = name.slice(0, -ext.length);
  for (let i = 2; ; i += 1) {
    const next = `${base} (old ${i})${ext}`;
    if (!fs.existsSync(path.join(folder, next))) return next;
  }
}

// Local midnight that starts the day of `now`.
function startOfDay(now) {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

// Returns the names moved. Files being rate-checked (a .helper-lock next to them) are left alone.
function setAsideStaleExports(folder, { now = Date.now() } = {}) {
  const today = startOfDay(now);
  let names = [];
  try { names = fs.readdirSync(folder); } catch { return []; }
  const target = path.join(folder, OLD_FOLDER);
  const moved = [];
  for (const name of names) {
    if (!FILE_PATTERN.test(name)) continue;
    const full = path.join(folder, name);
    try {
      const stat = fs.statSync(full);
      if (!stat.isFile() || savedAt(stat) >= today) continue;
      if (fs.existsSync(`${full}.helper-lock`)) continue;
      fs.mkdirSync(target, { recursive: true });
      fs.renameSync(full, path.join(target, freeName(target, name)));
      moved.push(name);
    } catch { /* locked or already gone; next time */ }
  }
  return moved;
}

// Deletes set-aside exports older than KEEP_MS (by when they were moved there).
function cleanOldExportsFolder(folder, { now = Date.now() } = {}) {
  const target = path.join(folder, OLD_FOLDER);
  let names = [];
  try { names = fs.readdirSync(target); } catch { return 0; }
  let removed = 0;
  for (const name of names) {
    const full = path.join(target, name);
    try {
      const stat = fs.statSync(full);
      if (stat.isFile() && now - stat.ctimeMs > KEEP_MS) { fs.unlinkSync(full); removed += 1; }
    } catch { /* next time */ }
  }
  return removed;
}

module.exports = { setAsideStaleExports, cleanOldExportsFolder, savedAt, startOfDay, OLD_FOLDER };
