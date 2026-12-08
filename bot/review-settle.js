// Uploads Landstar never confirmed (2026-11-27: six files where Landstar's last step answered
// "504 Gateway Timeout") wait in Downloads\landstar-upload-review, and the TMS shows "uploads to
// check on Landstar" until someone deletes them. When the duplicate check reads the board,
// every file whose loads are ALL posted did go through: it moves to landstar-uploaded (so it
// counts as posted) and its screenshot/reply notes go to the review archive. A file with any
// load missing stays for Daniel to check. Tested in review-settle.test.js.
// Settled by the bot too (Daniel 2026-12-08: "fix the errors and let me know when there is an error
// I really need to fix"): a file from before a Mass unpost (its loads were taken off on purpose) or
// more than a day old goes to the archive; any other file 30+ minutes old is uploaded once more
// (moved back to Downloads; the duplicate check removes the older copy of a load already up).
// Only a file that came back after that one extra try waits for Daniel.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { postingSignature, fileSignatures, UPLOADED_FOLDER } = require('./bot-postings');

const REVIEW_FOLDER = path.join(os.homedir(), 'Downloads', 'landstar-upload-review');
const ARCHIVE_FOLDER = path.join(os.homedir(), 'Downloads', 'landstar-upload-review-archive');
const MASS_UNPOST_RESULT = path.join(__dirname, 'mass-unpost-result.json');
const RETRY_AFTER_MS = 30 * 60 * 1000;
const TOO_OLD_MS = 24 * 60 * 60 * 1000;

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
const lastMassUnpostAt = () => Number(readJson(MASS_UNPOST_RESULT, null)?.at) || 0;
const retriedFile = archiveFolder => path.join(archiveFolder, 'retried.json');
// Review files already uploaded once more by the bot (names), so the next time they wait for Daniel.
function readRetried(archiveFolder = ARCHIVE_FOLDER) {
  const list = readJson(retriedFile(archiveFolder), []);
  return new Set(Array.isArray(list) ? list.map(String) : []);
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

// { settled: [file names], waiting: [{ file, found, total }] }
function settleReviewFiles(postings, {
  reviewFolder = REVIEW_FOLDER, uploadedFolder = UPLOADED_FOLDER, archiveFolder = ARCHIVE_FOLDER, log = () => {},
  now = Date.now(), massUnpostAt = lastMassUnpostAt(), retryFolder = path.dirname(reviewFolder)
} = {}) {
  const result = { settled: [], waiting: [], archived: [], retried: [] };
  if (!fs.existsSync(reviewFolder) || !Array.isArray(postings)) return result;
  const board = new Set(postings.map(postingSignature));
  const names = fs.readdirSync(reviewFolder);
  for (const name of names.filter(item => /\.(xlsx|xls)$/i.test(item))) {
    const file = path.join(reviewFolder, name);
    let signatures = [];
    try { signatures = fileSignatures(file); } catch { continue; }
    if (!signatures.length) continue;
    const found = signatures.filter(signature => board.has(signature)).length;
    if (found < signatures.length) {
      const base = name.replace(/.(xlsx|xls)$/i, '');
      const notes = names.filter(item => item !== name && item.startsWith(`${base} - Landstar`));
      let madeAt = now;
      try { madeAt = fs.statSync(file).mtimeMs; } catch { /* now */ }
      const retried = readRetried(archiveFolder);
      if ((massUnpostAt && madeAt < massUnpostAt) || now - madeAt > TOO_OLD_MS) {
        moveInto(file, archiveFolder);
        notes.forEach(item => { try { moveInto(path.join(reviewFolder, item), archiveFolder); } catch { /* stays */ } });
        result.archived.push(name);
        log(`  ${name}: ${massUnpostAt && madeAt < massUnpostAt ? 'from before a Mass unpost (its loads were taken off on purpose)' : 'more than a day old'}; nothing to check. Moved to the review archive.`);
        continue;
      }
      if (now - madeAt >= RETRY_AFTER_MS && !retried.has(name) && retryFolder) {
        moveInto(file, retryFolder);
        notes.forEach(item => { try { moveInto(path.join(reviewFolder, item), archiveFolder); } catch { /* stays */ } });
        fs.mkdirSync(archiveFolder, { recursive: true });
        fs.writeFileSync(retriedFile(archiveFolder), JSON.stringify([...retried, name].slice(-500)));
        result.retried.push(name);
        log(`  ${name}: ${found} of ${signatures.length} load(s) on the board; uploading it once more.`);
        continue;
      }
      result.waiting.push({ file: name, found, total: signatures.length });
      continue;
    }
    moveInto(file, uploadedFolder);
    const base = name.replace(/\.(xlsx|xls)$/i, '');
    names.filter(item => item !== name && item.startsWith(`${base} - Landstar`))
      .forEach(item => { try { moveInto(path.join(reviewFolder, item), archiveFolder); } catch { /* stays */ } });
    result.settled.push(name);
    log(`  ${name}: all ${signatures.length} load(s) are on the board, so it did post. Cleared from the review folder.`);
  }
  if (result.waiting.length) {
    log(`  Still to check on Landstar: ${result.waiting.map(item => `${item.file} (${item.found} of ${item.total} on the board)`).join('; ')}.`);
  }
  return result;
}

module.exports = { settleReviewFiles, readRetried, REVIEW_FOLDER, ARCHIVE_FOLDER, RETRY_AFTER_MS };
