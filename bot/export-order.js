// Which waiting exports go first (Daniel 2026-11-29: "make my imports and exports faster"; hot lists
// first). Before, files went in name order, so 34 reefer files ("REEFER_1of34" ...) could hold up a
// 3-file list for 19 minutes. Now, for the rate check and the upload alike:
//   1. hazmat exports first;
//   2. then the exports with the fewest files (a short list never waits behind a 34-file batch);
//   3. then oldest export first; each export's files stay in order (1of34, 2of34, ... 10of34).
const path = require('path');
const fs = require('fs');

// "Landstar_Bulk_R_X_O_2429200___REEFER_3of34 (1).xlsx" -> { group: 'R_X_O_2429200___REEFER', part: 3, of: 34 }
function exportParts(file) {
  const name = path.win32.basename(String(file || '')).replace(/\s*\(\d+\)(?=\.xlsx?$)/i, '').replace(/\.xlsx?$/i, '');
  const found = name.match(/^Landstar_Bulk_(.*?)(?:_(\d+)of(\d+))?$/i);
  const group = found ? found[1] : name;
  return { group, part: found && found[2] ? Number(found[2]) : 1, of: found && found[3] ? Number(found[3]) : 1 };
}

const isHazmatGroup = group => /(^|_)haz/i.test(group);

function hotFirst(files, { mtime = file => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } } } = {}) {
  const info = (files || []).map(file => ({ file, ...exportParts(file), at: mtime(file) }));
  // An export is all files of one group; its age is its oldest file.
  const oldest = new Map();
  for (const item of info) oldest.set(item.group, Math.min(oldest.get(item.group) ?? Infinity, item.at || 0));
  return info.sort((a, b) => (isHazmatGroup(b.group) - isHazmatGroup(a.group))
    || (a.of - b.of)
    || (oldest.get(a.group) - oldest.get(b.group))
    || a.group.localeCompare(b.group)
    || (a.part - b.part)).map(item => item.file);
}

module.exports = { hotFirst, exportParts };
