// Which waiting exports go first (Daniel 2026-11-29: "make my imports and exports faster"; hot lists
// first). Before, files went in name order, so 34 reefer files ("REEFER_1of34" ...) could hold up a
// 3-file list for 19 minutes. Now, for the rate check and the upload alike:
//   0. a file holding a load just booked in the TMS (Book Load posts it so its truck can be assigned,
//      bot/booking-posts.js): before everything (Daniel 2026-12-15, "Yes, booked first": #24995117 waited
//      behind a 19-file Reefer list while its driver could not be put on it);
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

// Does the file hold a just-booked load? Read only while some booking waits for its posting, and once per
// version of the file.
const bookedCache = new Map();
function holdsBooking(file, at) {
  const { readBookingPosts, bookingRows } = require('./booking-posts');
  if (!Object.keys(readBookingPosts()).length) return false;
  const key = `${file}|${at}`;
  if (!bookedCache.has(key)) {
    if (bookedCache.size > 500) bookedCache.clear();
    bookedCache.set(key, bookingRows(file).size > 0);
  }
  return bookedCache.get(key);
}

function hotFirst(files, { mtime = file => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } }, booked = holdsBooking } = {}) {
  const info = (files || []).map(file => {
    const at = mtime(file);
    let isBooked = false;
    try { isBooked = Boolean(booked(file, at)); } catch { /* ordered as before */ }
    return { file, ...exportParts(file), at, booked: isBooked };
  });
  // An export is all files of one group; its age is its oldest file.
  const oldest = new Map();
  for (const item of info) oldest.set(item.group, Math.min(oldest.get(item.group) ?? Infinity, item.at || 0));
  return info.sort((a, b) => (b.booked - a.booked)
    || (isHazmatGroup(b.group) - isHazmatGroup(a.group))
    || (a.of - b.of)
    || (oldest.get(a.group) - oldest.get(b.group))
    || a.group.localeCompare(b.group)
    || (a.part - b.part)).map(item => item.file);
}

module.exports = { hotFirst, exportParts };
