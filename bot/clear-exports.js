// 🧹 Clear export files (Daniel 2026-12-16: "How can my teammates delete all the spreadsheets that are being downloaded to upload
// to Landstar with one click every day"). The bot already deletes them after a day (upload.js cleanOldExports); this does it now:
//   - Downloads\landstar-uploaded    files already posted (AMERI ones stay 2 weeks: the refresh bot finds AMERI postings by them)
//   - Downloads\landstar-skipped-atz files left out because ATZ already had the load
//   - Downloads\landstar-old-exports old exports that were set aside
// Export files still waiting in Downloads, and files waiting for a look (review), are never touched.
const fs = require('fs');
const os = require('os');
const path = require('path');

const FOLDERS = ['landstar-uploaded', 'landstar-skipped-atz', 'landstar-old-exports'];
const AMERI_KEEP_MS = 14 * 24 * 60 * 60 * 1000;

function clearExports({ downloads = path.join(os.homedir(), 'Downloads'), now = Date.now(), isAmeri = name => require('./pause-refresh').AMERI_EXPORT.test(name) } = {}) {
  let removed = 0;
  let keptAmeri = 0;
  for (const name of FOLDERS) {
    const folder = path.join(downloads, name);
    let files = [];
    try { files = fs.readdirSync(folder); } catch { continue; }
    for (const file of files) {
      const full = path.join(folder, file);
      try {
        const stat = fs.statSync(full);
        if (!stat.isFile()) continue;
        if (name === 'landstar-uploaded' && isAmeri(file) && now - stat.mtimeMs < AMERI_KEEP_MS) { keptAmeri += 1; continue; }
        fs.unlinkSync(full);
        removed += 1;
      } catch { /* open or already gone */ }
    }
  }
  return { removed, keptAmeri };
}

module.exports = { clearExports, FOLDERS };
