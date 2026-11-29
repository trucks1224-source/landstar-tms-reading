// ⏱ Where the time goes from a chat list to the Landstar board (Daniel 2026-11-29: "how can you make
// my imports and exports faster?"). Run: node bot/import-timing.js [YYYY-MM-DD]
// For each batch of chat lists (saved within 10 minutes of each other) it prints:
//   saved -> taken      the TMS picking the lists up (takenAt, written when the TMS imports them)
//   taken -> exported   the TMS importing and exporting (first "New export(s)" in the upload log)
//   exported -> posted  rate check + upload (last "Done:" before the next batch)
const fs = require('fs');
const path = require('path');

const BATCH_GAP_MS = 10 * 60 * 1000;

function dayOf(time) {
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

// "[10:07:58]   Done: Landstar_Bulk_..." -> times (ms) of matching lines on that day.
function logTimes(file, day, pattern) {
  if (!fs.existsSync(file)) return [];
  const [y, m, d] = day.split('-').map(Number);
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(line => pattern.test(line)).map(line => {
    const found = line.match(/^\[(\d{2}):(\d{2}):(\d{2})\]/) || line.match(/^\[(\d{1,2}):(\d{2})(?::(\d{2}))? ?(AM|PM)\]/);
    if (!found) return null;
    let hour = Number(found[1]);
    if (found[4] === 'PM' && hour < 12) hour += 12;
    if (found[4] === 'AM' && hour === 12) hour = 0;
    return new Date(y, m - 1, d, hour, Number(found[2]), Number(found[3] || 0)).getTime();
  }).filter(Boolean);
}

// Pure, for the tests: lists [{ label, savedAt, takenAt }], export starts and upload dones (ms).
function batchTimings(lists, exportStarts, uploadDones) {
  const sorted = [...lists].sort((a, b) => a.savedAt - b.savedAt);
  const batches = [];
  for (const item of sorted) {
    const last = batches[batches.length - 1];
    if (last && item.savedAt - last.items[last.items.length - 1].savedAt <= BATCH_GAP_MS) last.items.push(item);
    else batches.push({ items: [item] });
  }
  return batches.map((batch, index) => {
    const saved = Math.min(...batch.items.map(item => item.savedAt));
    const takenTimes = batch.items.map(item => item.takenAt).filter(Boolean);
    const taken = takenTimes.length ? Math.max(...takenTimes) : null;
    const nextSaved = batches[index + 1] ? Math.min(...batches[index + 1].items.map(item => item.savedAt)) : Infinity;
    const exported = exportStarts.find(time => time >= (taken || saved) && time < nextSaved) || null;
    const dones = uploadDones.filter(time => exported && time >= exported && time < nextSaved);
    const posted = dones.length ? Math.max(...dones) : null;
    const minutes = (from, to) => (from && to ? Math.round((to - from) / 6000) / 10 : null);
    return {
      saved, labels: batch.items.map(item => item.label || '?'),
      pickup: minutes(saved, taken), tms: minutes(taken || saved, exported), boards: minutes(exported, posted), total: minutes(saved, posted)
    };
  });
}

if (require.main === module) {
  const day = process.argv[2] || dayOf(Date.now());
  const doneDir = path.join(__dirname, 'chat-inbox', 'done');
  const lists = fs.existsSync(doneDir) ? fs.readdirSync(doneDir).filter(name => name.endsWith('.json')).map(name => {
    try { return JSON.parse(fs.readFileSync(path.join(doneDir, name), 'utf8')); } catch { return null; }
  }).filter(item => item && item.savedAt && dayOf(item.savedAt) === day) : [];
  const uploadLog = path.join(__dirname, 'logs', `upload-${day}.log`);
  const rows = batchTimings(lists, logTimes(uploadLog, day, /New export\(s\): Landstar_Bulk_/), logTimes(uploadLog, day, /Done: Landstar_Bulk_/));
  if (!rows.length) console.log(`No chat lists on ${day}.`);
  const show = value => (value == null ? '  ?  ' : `${String(value).padStart(5)}`);
  for (const row of rows) {
    console.log(`${new Date(row.saved).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}  pickup ${show(row.pickup)} min · TMS import+export ${show(row.tms)} min · rate check+upload ${show(row.boards)} min · total ${show(row.total)} min  (${row.labels.join(', ')})`);
  }
}

module.exports = { batchTimings, logTimes };
