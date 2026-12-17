// Uploads Landstar never confirmed (2026-11-27: six files where Landstar's last step answered
// "504 Gateway Timeout"; 2026-12-10: a file cut off when the bots restarted) wait in
// Downloads\landstar-upload-review. The bot settles them itself (Daniel 2026-12-08: "fix the errors
// and let me know when there is an error I really need to fix"):
//   - every load of the file is on the board: it did post. The file moves to landstar-uploaded (so
//     it counts as posted) and its screenshot / reply notes go to the review archive;
//   - made before a Mass unpost (its loads were taken off on purpose), more than a day old, or
//     from an earlier day (old exports are never posted late): to the archive. Its loads show as
//     not confirmed in the TMS, where they are exported again if still needed;
//   - anything else, RETRY_AFTER_MS after it was made: sent once more. Only the loads that are
//     still missing from the board go again, and never one the TMS asked to take off Landstar since
//     the file was made (bot/removal-requests.js; 2026-12-10: a second try re-posted 7 covered
//     Paramount loads). The file goes back to Downloads for the upload bot;
//   - a file that comes back after that second try waits for Daniel (the TMS shows Send again and
//     Clear for it).
// The check runs with the duplicate check's board reading, and every few minutes with the saved
// board reading (bot/board-snapshot.js), also while exports are waiting: on 2026-12-10 a cut-off
// file waited 57 minutes behind a 26-file export. Tested in review-settle.test.js.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { postingSignature, fileRowSignatures, UPLOADED_FOLDER } = require('./bot-postings');
const { readRemovalRequests } = require('./removal-requests');

const REVIEW_FOLDER = path.join(os.homedir(), 'Downloads', 'landstar-upload-review');
const ARCHIVE_FOLDER = path.join(os.homedir(), 'Downloads', 'landstar-upload-review-archive');
const MASS_UNPOST_RESULT = path.join(__dirname, 'mass-unpost-result.json');
const RETRY_AFTER_MS = 15 * 60 * 1000;
// A saved board reading judges a file only when it was taken this long after the file was made:
// Landstar finishes a file (or the bot posts its leftover drafts) within about 10 minutes.
const BOARD_AFTER_MS = 10 * 60 * 1000;
// Landstar made NO batch for the file: it answered the file itself with an error (502 / 504) and the bot
// moved on (bot/upload-batch-watch.js, Daniel 2026-12-15). Nothing of it is left for Landstar to finish,
// so its loads go again after 5 minutes instead of 15 - still only the loads that a board reading taken
// after the try does not show (12/15: both such files were "0 of N on the board" and waited 15 minutes).
const NO_BATCH_RETRY_AFTER_MS = 5 * 60 * 1000;
const NO_BATCH_BOARD_AFTER_MS = 2 * 60 * 1000;
const TOO_OLD_MS = 24 * 60 * 60 * 1000;

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
const lastMassUnpostAt = () => Number(readJson(MASS_UNPOST_RESULT, null)?.at) || 0;
const retriedFile = archiveFolder => path.join(archiveFolder, 'retried.json');
const sameLocalDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

// The mark of a file the bot already sent once more: its name AND its loads. File names repeat
// every day (Landstar_Bulk_Para_1522166___HAZ.xlsx), so a name alone marked tomorrow's file too.
function retryKey(name, signatures) {
  const loads = crypto.createHash('sha1').update([...signatures].map(String).sort().join('\n')).digest('hex').slice(0, 16);
  return `${name}|${loads}`;
}

// Marks of the last day: Set of retryKey. (Older marks, and the names the first version saved, are ignored.)
function readRetried(archiveFolder = ARCHIVE_FOLDER, now = Date.now()) {
  const list = readJson(retriedFile(archiveFolder), []);
  return new Set((Array.isArray(list) ? list : [])
    .filter(item => item && typeof item === 'object' && item.key && now - Number(item.at) < TOO_OLD_MS)
    .map(item => String(item.key)));
}

function markRetried(archiveFolder, key, now = Date.now()) {
  const list = readJson(retriedFile(archiveFolder), []);
  const kept = (Array.isArray(list) ? list : [])
    .filter(item => item && typeof item === 'object' && item.key && item.key !== key && now - Number(item.at) < TOO_OLD_MS);
  fs.mkdirSync(archiveFolder, { recursive: true });
  fs.writeFileSync(retriedFile(archiveFolder), JSON.stringify([...kept, { key, at: now }].slice(-500)));
}

// True when this review file is one the bot already sent a second time (so it waits for Daniel).
function wasRetried(filePath, retried = readRetried()) {
  try {
    return retried.has(retryKey(path.basename(filePath), fileRowSignatures(filePath).map(item => item.signature)));
  } catch {
    return false;
  }
}

function moveInto(file, folder) {
  fs.mkdirSync(folder, { recursive: true });
  let target = path.join(folder, path.basename(file));
  if (fs.existsSync(target)) {
    const { name, ext } = path.parse(target);
    target = path.join(folder, `${name} (${Date.now()})${ext}`);
  }
  fs.renameSync(file, target);
  return target;
}

const takeRowsOut = (file, rows) => require('./rate-check').removeRows(file, rows);

// The note the uploading bot leaves beside the file (bot/upload-safety.js): when it was sent, and
// whether that bot is still on it (not finished, and its process is alive).
function sendState(file, processAlive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } }) {
  const note = require('./upload-safety').readSendNote(file);
  const at = Number(note?.at) || 0;
  const pid = Number(note?.pid) || 0;
  return { sentAt: at, sending: Boolean(at && !note.endedAt && pid > 0 && processAlive(pid)), noBatch: note?.noBatch === true };
}

// postings: the board's postings (the duplicate check's reading), or null with boardSignatures: a
//   Set of posting keys and boardAt, when that reading was taken (the saved board reading).
// only: one file name; force: send it again now, whatever its age or mark (the TMS's Send again).
// -> { settled: [names], waiting: [{ file, found, total }], archived: [names], retried: [names] }
async function settleReviewFiles(postings, {
  reviewFolder = REVIEW_FOLDER, uploadedFolder = UPLOADED_FOLDER, archiveFolder = ARCHIVE_FOLDER, log = () => {},
  now = Date.now(), massUnpostAt = lastMassUnpostAt(), retryFolder = path.dirname(reviewFolder),
  boardSignatures = null, boardAt = now, removalRequests = readRemovalRequests(), removeRows = takeRowsOut,
  only = '', force = false, processAlive = undefined
} = {}) {
  const result = { settled: [], waiting: [], archived: [], retried: [] };
  if (!fs.existsSync(reviewFolder) || (!Array.isArray(postings) && !(boardSignatures instanceof Set))) return result;
  const board = boardSignatures instanceof Set ? boardSignatures : new Set(postings.map(postingSignature));
  // A saved reading with nothing in it is a failed reading, not an empty board.
  if (boardSignatures instanceof Set && !board.size && !force) return result;
  const names = fs.readdirSync(reviewFolder);
  // Send notes whose file has left the folder (posted, or moved right after the note was written).
  for (const note of names.filter(item => / - Landstar sending\.json$/i.test(item))) {
    const base = note.replace(/ - Landstar sending\.json$/i, '');
    if (!names.includes(`${base}.xlsx`) && !names.includes(`${base}.xls`)) { try { fs.unlinkSync(path.join(reviewFolder, note)); } catch { /* gone */ } }
  }
  const retried = readRetried(archiveFolder, now);
  for (const name of names.filter(item => /\.(xlsx|xls)$/i.test(item) && (!only || item === only))) {
    const file = path.join(reviewFolder, name);
    try {
      // A bot is still sending this file: nothing is decided about it yet.
      const { sentAt, sending, noBatch } = sendState(file, processAlive);
      if (sending) continue;
      let rows = [];
      try { rows = fileRowSignatures(file); } catch { continue; }
      if (!rows.length) continue;
      const base = name.replace(/\.(xlsx|xls)$/i, '');
      const notes = names.filter(item => item !== name && item.startsWith(`${base} - Landstar`));
      const archiveNotes = () => notes.forEach(item => { try { moveInto(path.join(reviewFolder, item), archiveFolder); } catch { /* stays */ } });
      const onBoard = rows.filter(item => board.has(item.signature));
      if (onBoard.length === rows.length) {
        moveInto(file, uploadedFolder);
        archiveNotes();
        result.settled.push(name);
        log(`  ${name}: all ${rows.length} load(s) are on the board, so it did post. Cleared from the review folder.`);
        continue;
      }
      // made: when the file was last written (its loads as the TMS had them); madeAt: when it went to
      // Landstar (the uploading bot's note; a file from before that note: when it was written).
      let made = now;
      try { made = fs.statSync(file).mtimeMs; } catch { /* now */ }
      const madeAt = sentAt || made;
      const waiting = () => result.waiting.push({ file: name, found: onBoard.length, total: rows.length });
      if (!force) {
        const beforeUnpost = massUnpostAt && madeAt < massUnpostAt;
        if (beforeUnpost || now - madeAt > TOO_OLD_MS) {
          moveInto(file, archiveFolder);
          archiveNotes();
          result.archived.push(name);
          log(`  ${name}: ${beforeUnpost ? 'from before a Mass unpost (its loads were taken off on purpose)' : 'more than a day old'}; nothing to check. Moved to the review archive.`);
          continue;
        }
        // Came back after its second try: Daniel's to look at.
        if (retried.has(retryKey(name, rows.map(item => item.signature)))) { waiting(); continue; }
        // Too new to judge, or the board reading is from before Landstar could have finished it. (Sooner
        // for a file Landstar made no batch from: there is nothing for it to finish.)
        const retryAfter = noBatch ? NO_BATCH_RETRY_AFTER_MS : RETRY_AFTER_MS;
        const boardAfter = noBatch ? NO_BATCH_BOARD_AFTER_MS : BOARD_AFTER_MS;
        if (now - madeAt < retryAfter || boardAt < madeAt + boardAfter) { waiting(); continue; }
        if (!sameLocalDay(madeAt, now)) {
          moveInto(file, archiveFolder);
          archiveNotes();
          result.archived.push(name);
          log(`  ${name}: from an earlier day, and old exports are never posted late. Moved to the review archive; its ${rows.length - onBoard.length} load(s) not on the board show as not confirmed in the TMS.`);
          continue;
        }
      }
      // The second try: only the loads still missing, and none the TMS asked to take off since.
      const takenOff = item => Number(removalRequests?.[item.signature]) > made;
      const missing = rows.filter(item => !board.has(item.signature));
      const send = missing.filter(item => !takenOff(item));
      const covered = missing.length - send.length;
      if (!send.length) {
        moveInto(file, uploadedFolder);
        archiveNotes();
        result.settled.push(name);
        log(`  ${name}: nothing left to send (${onBoard.length} of ${rows.length} load(s) on the board, ${covered} taken off Landstar since). Cleared from the review folder.`);
        continue;
      }
      if (send.length < rows.length) {
        // The file as it was first sent is kept in the archive; the one that goes again has only the missing loads.
        fs.mkdirSync(archiveFolder, { recursive: true });
        try { fs.copyFileSync(file, path.join(archiveFolder, `${base} (first try ${now})${path.extname(name)}`)); } catch { /* the trimmed file still goes */ }
        const keep = new Set(send.map(item => item.row));
        await removeRows(file, rows.filter(item => !keep.has(item.row)).map(item => item.row));
      }
      const target = moveInto(file, retryFolder);
      markRetried(archiveFolder, retryKey(path.basename(target), send.map(item => item.signature)), now);
      archiveNotes();
      result.retried.push(name);
      log(`  ${name}: ${onBoard.length} of ${rows.length} load(s) on the board${covered ? `, ${covered} taken off Landstar since` : ''}; sending the other ${send.length} once more.`);
    } catch (error) {
      log(`  ! ${name}: could not be settled (${error.message}); it stays in the review folder.`);
    }
  }
  if (result.waiting.length) {
    log(`  Still to check on Landstar: ${result.waiting.map(item => `${item.file} (${item.found} of ${item.total} on the board)`).join('; ')}.`);
  }
  return result;
}

// The saved board reading (bot/board-snapshot.js), for the checks between duplicate checks and the
// TMS's Send again: { boardSignatures, boardAt } or null when there is none worth using.
function savedBoard(now = Date.now(), maxAgeMs = 20 * 60 * 1000) {
  const snapshot = require('./board-snapshot').readBoardSnapshot();
  const keys = Object.keys(snapshot?.postings || {});
  if (!snapshot?.at || now - Number(snapshot.at) > maxAgeMs || !keys.length) return null;
  return { boardSignatures: new Set(keys), boardAt: Number(snapshot.at) };
}

// The TMS's buttons on a review file (vite.config.js /api/review-file):
//   'resend' sends it again now (the loads still missing from the last board reading, none taken off since);
//   'clear' moves it, with its notes, to the review archive.
async function handleReviewFile(name, action, options = {}) {
  const reviewFolder = options.reviewFolder || REVIEW_FOLDER;
  const archiveFolder = options.archiveFolder || ARCHIVE_FOLDER;
  const fileName = path.basename(String(name || ''));
  if (!/^[^\\/:*?"<>|]+\.(xlsx|xls)$/i.test(fileName) || !fs.existsSync(path.join(reviewFolder, fileName))) {
    return { ok: false, message: 'That file is no longer waiting: it was posted, sent again or cleared already.' };
  }
  if (action === 'clear') {
    const base = fileName.replace(/\.(xlsx|xls)$/i, '');
    moveInto(path.join(reviewFolder, fileName), archiveFolder);
    fs.readdirSync(reviewFolder).filter(item => item.startsWith(`${base} - Landstar`))
      .forEach(item => { try { moveInto(path.join(reviewFolder, item), archiveFolder); } catch { /* stays */ } });
    return { ok: true, message: `Cleared ${fileName}.` };
  }
  if (action !== 'resend') return { ok: false, message: 'Unknown action.' };
  const lines = [];
  const board = options.board === undefined ? savedBoard(options.now) : options.board;
  const result = await settleReviewFiles(null, {
    ...options, reviewFolder, archiveFolder, only: fileName, force: true, log: line => lines.push(line.trim()),
    boardSignatures: board?.boardSignatures || new Set(), boardAt: board?.boardAt || 0
  });
  const done = result.retried.length || result.settled.length;
  return { ok: Boolean(done), message: lines.join(' ') || 'Nothing was sent.' };
}

module.exports = { settleReviewFiles, readRetried, wasRetried, retryKey, savedBoard, handleReviewFile, REVIEW_FOLDER, ARCHIVE_FOLDER, RETRY_AFTER_MS, BOARD_AFTER_MS };
