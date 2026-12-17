// The helper bot also posts export files (Daniel 2026-12-08: "make my imports and exports faster",
// option 2: "let the helper bot upload files too, two at a time").
//
// A 26-file Reefer list took about 30 minutes to post because only the posting bot uploaded, one
// file after another (about 70 seconds each). Now, while a long list is waiting, the helper
// uploads files from the BACK of the list in its own browser window, the same way the posting
// bot does (bot/bulk-upload.js + upload-safety.js submitFileOnce):
//   - only files the rate check already finished (prechecked.js), never an unchecked file;
//   - only while at least HELPER_UPLOAD_MIN_READY files are waiting, and never one of the first
//     MAIN_BATCH_FILES (the posting bot's next round), so the two don't reach for the same file;
//   - each file is locked to one bot while it is posted (prechecked.js claim), and
//     submitFileOnce moves it out of Downloads before it is sent, so it can never go twice;
//   - a file Landstar does not confirm goes to the upload-review folder, never resent.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { isPrechecked, isLockedByHelper, claim, release } = require('./prechecked');
const { hotFirst } = require('./export-order');
const { reviewFiles, assertUploadReady, submitFileOnce } = require('./upload-safety');

const DOWNLOADS = path.join(os.homedir(), 'Downloads');
const FILE_PATTERN = /^Landstar_Bulk_.*\.(xlsx|xls)$/i;
// Daniel 2026-12-10 ("make my exports go faster"): helpers join from 4 waiting files (was 8) and leave
// the posting bot only its next file (was its next 5). The posting bot claims the files of its round
// before it starts them (rate-work.js withExportOwnership) and skips files a helper holds, so a file
// is never sent by two bots. The rate worker posts this way too once it has nothing to check (rates.js).
const MAIN_BATCH_FILES = 1; // the posting bot's next file is always left to it
// 2 since 12/15 (Daniel: "what else can I do to make them faster"): Landstar takes 1-3 minutes to post a file 1 time in
// 10, so a second file waiting behind one is posted by another bot at the same time (was 4).
const HELPER_UPLOAD_MIN_READY = 2;
const FILE_SETTLE_MS = 5000;

const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
const fileHash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function uploadedHashes(folder) {
  const done = path.join(folder, 'landstar-uploaded');
  const files = (fs.existsSync(done) ? fs.readdirSync(done).map(name => path.join(done, name)) : [])
    .concat(reviewFiles(path.join(folder, 'landstar-upload-review')))
    .concat(reviewFiles(path.join(folder, 'landstar-upload-errors')));
  const hashes = new Set();
  for (const file of files) {
    try { if (fs.statSync(file).isFile()) hashes.add(fileHash(file)); } catch { /* moved meanwhile */ }
  }
  return hashes;
}

// Export files waiting to be posted: today's and finished downloading, in the posting bot's order
// (bot/export-order.js). Cheap (no file reads): the helper looks every few seconds.
function waitingExports(folder = DOWNLOADS, now = Date.now()) {
  let names = [];
  // 7 PM-6 AM: exports set aside, except AMERI, Para and hand exports (Daniel 12/16). Only the real Downloads folder.
  if (folder === DOWNLOADS) { try { require('./nightly-rxo').holdNightRxoExports(folder); } catch { /* next look */ } }
  try { names = fs.readdirSync(folder).filter(name => FILE_PATTERN.test(name)); } catch { return []; }
  return hotFirst(names.map(name => path.join(folder, name)).filter(file => {
    try {
      const stat = fs.statSync(file);
      // Files from before today are set aside by the posting bot, never posted late (stale-exports.js).
      return stat.isFile() && stat.size > 0 && now - stat.mtimeMs >= FILE_SETTLE_MS && sameDay(stat.mtimeMs, now);
    } catch { return false; }
  }));
}

// The file the helper may post now, or null: the last rate-checked, unlocked, never-posted file
// after the posting bot's next round. waiting: waitingExports() order.
function pickFileForHelper(waiting, { prechecked = isPrechecked, locked = isLockedByHelper, uploaded } = {}) {
  if (!waiting || waiting.length < HELPER_UPLOAD_MIN_READY) return null;
  for (const file of waiting.slice(MAIN_BATCH_FILES).reverse()) {
    try {
      if (locked(file) || !prechecked(file)) continue;
      if (uploaded && uploaded(file)) continue; // an identical copy was posted before
      return file;
    } catch { /* moved meanwhile */ }
  }
  return null;
}

function nextHelperUpload(folder = DOWNLOADS) {
  let done = null;
  const uploaded = file => {
    done = done || uploadedHashes(folder);
    return done.has(fileHash(file));
  };
  return pickFileForHelper(waitingExports(folder), { uploaded });
}

// Cheap check (no file reads): is there a file another bot could post now?
function postingHelpWanted(folder = DOWNLOADS) {
  try { return Boolean(pickFileForHelper(waitingExports(folder))); } catch { return false; }
}

// Opens Bulk Postings in the helper's window. The helper is already signed in (openBoard); if
// Landstar shows no upload button in 3 minutes, nothing is sent and the helper does other work.
async function openHelperBulkPostings(page) {
  const { BULK_POSTINGS_URL, waitForBulkPostingsReady } = require('./bulk-upload');
  if (!/portal\.landstaronline\.com\/agent\/bulk-postings/i.test(page.url())) {
    await page.goto(BULK_POSTINGS_URL, { waitUntil: 'domcontentloaded' }).catch(() => {});
  }
  const ready = await waitForBulkPostingsReady(page, 3 * 60 * 1000);
  if (!ready.ready) throw new Error('Bulk Postings did not finish loading in the helper window (signed out, or Landstar is slow). Nothing was sent.');
}

// Posts one waiting export file (from the back of a long list). Returns the result line, or null
// when there was nothing for the helper to post.
// who: the bot doing it, for the log ('helper' or 'rate worker').
async function uploadForPostingBot(context, log = console.log, folder = DOWNLOADS, { who = 'helper' } = {}) {
  const { uploadOne, assertPostingEnabled } = require('./bulk-upload');
  const file = nextHelperUpload(folder);
  if (!file || !claim(file)) return null;
  try {
    assertPostingEnabled();
    // The posting bot may have taken it between the pick and the claim.
    if (!fs.existsSync(file) || !isPrechecked(file)) return null;
    const { getWorkPage } = require('./rate-check');
    const page = await getWorkPage(context);
    await openHelperBulkPostings(page);
    await assertUploadReady(page, path.join(folder, 'landstar-upload-review'));
    log(`  Posting ${path.basename(file)} for the posting bot (long export list)...`);
    let result;
    try {
      result = await submitFileOnce(page, file, {
        reviewFolder: path.join(folder, 'landstar-upload-review'),
        uploadedFolder: path.join(folder, 'landstar-uploaded'),
        submit: uploadOne,
        verify: target => {
          if (!isPrechecked(target)) throw new Error('Export changed after its rate check. Left for the posting bot.');
        }
      });
    } catch (error) {
      if (!error.uncertainUpload) throw error;
      log(`  ! ${error.message}`);
      if (error.file) {
        const shot = `${error.file.replace(/\.xlsx$/i, '')} - Landstar screen.png`;
        await page.screenshot({ path: shot, fullPage: true }).catch(() => {});
      }
      return `${path.basename(file)}: Landstar did not confirm it; it is in the upload-review folder (not resent).`;
    }
    if (result.state === 'drafts') {
      log(`  ! ${path.basename(file)}: ${result.message}`);
      return `${path.basename(file)}: ${result.message}`;
    }
    return `${path.basename(file)}: posted by the ${who}.`;
  } finally {
    release(file);
  }
}

module.exports = { waitingExports, pickFileForHelper, nextHelperUpload, uploadForPostingBot, postingHelpWanted, HELPER_UPLOAD_MIN_READY, MAIN_BATCH_FILES };
