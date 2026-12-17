// Exports Daniel made by hand (he clicked Export; not an auto-export), by file name as saved in
// Downloads. The rate check lets such a file post a load ATZ already has on the board (Daniel
// 2026-12-09: "if I manually post it, yes you can go over ATZ"). Auto-exports still skip those loads.
// Written by the TMS server's save-export step (vite.config.js); kept 2 days.
const fs = require('fs');
const path = require('path');

const FILE = process.env.MANUAL_EXPORTS_FILE || path.join(__dirname, 'manual-exports.json');
const KEEP_MS = 2 * 86400000;

function readManualExports(file = FILE) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function recordManualExport(name, { file = FILE, now = Date.now() } = {}) {
  const all = readManualExports(file);
  for (const [key, at] of Object.entries(all)) if (now - Number(at) > KEEP_MS) delete all[key];
  all[String(name)] = now;
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(all));
  fs.renameSync(`${file}.tmp`, file);
}

// path (or mtimeMs): the record counts only for the file it was written for, saved within 2 minutes of it (Daniel 2026-12-16:
// a hand export of 'Landstar_Bulk_R_X_O_2429200___Haz.xlsx' in the day made that evening's automatic files of the same name
// count as hand exports, so they posted through the 7 PM - 6 AM hold).
function isManualExport(name, { file = FILE, path: filePath = '', mtimeMs = 0 } = {}) {
  const at = Number(readManualExports(file)[String(name)]) || 0;
  if (!at) return false;
  let saved = Number(mtimeMs) || 0;
  if (!saved && filePath) { try { saved = fs.statSync(filePath).mtimeMs; } catch { saved = 0; } }
  return !saved || Math.abs(at - saved) <= 2 * 60 * 1000;
}

module.exports = { recordManualExport, isManualExport, readManualExports };
