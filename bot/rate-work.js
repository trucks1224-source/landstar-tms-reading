const fs = require('fs');
const path = require('path');
const { claim, release, isPrechecked, markPrechecked, isLockedByHelper } = require('./prechecked');
const { hotFirst } = require('./export-order');

// The rate worker is down (stopped, or waiting for a Landstar login) for RATES_FALLBACK_MS while
// exports wait: the upload bot checks them itself (Daniel 2026-12-09: 6 exports waited on a rate
// worker that needed a login). -> { since, takeOver }; pass `since` back in on the next call.
const RATES_FALLBACK_MS = 5 * 60 * 1000;
function rateWorkerFallback(ratesStatus, since = 0, now = Date.now(), after = RATES_FALLBACK_MS) {
  const up = ['working', 'logged-in'].includes(String(ratesStatus?.state || ''));
  if (up) return { since: 0, takeOver: false };
  const start = since || now;
  return { since: start, takeOver: now - start >= after };
}

function dedicatedRatesReady(status) {
  if (status?.coordination?.dedicatedRates !== true) return false;
  const helper = status.helper;
  return !helper || helper.state === 'off' || helper.dedicatedRates === true;
}

async function withExportOwnership(files, work) {
  const owned = [];
  try {
    for (const file of files) {
      if (!claim(file)) throw new Error(`Export is already owned by another worker: ${path.basename(file)}`);
      owned.push(file);
    }
    return await work();
  } finally {
    for (const file of owned) release(file);
  }
}

function pendingRateFiles(folder, now = Date.now()) {
  // Exports saved to the Desktop are moved into this folder first (desktop-exports.js).
  try { require('./desktop-exports').collectDesktopExports(folder, { now }); } catch { /* next check */ }
  // Hazmat first, then the shortest exports (bot/export-order.js; Daniel 2026-11-29).
  return hotFirst(fs.readdirSync(folder)
    .filter(name => /^Landstar_Bulk_.*\.(xlsx|xls)$/i.test(name))
    .map(name => path.join(folder, name))
    .filter(file => {
      try {
        const stat = fs.statSync(file);
        return stat.isFile() && stat.size > 0 && now - stat.mtimeMs >= 5000 && !isPrechecked(file);
      } catch (error) {
        if (error.code === 'ENOENT') return false;
        throw error;
      }
    }));
}

// Teammates' rate worker helps the posting bot (Daniel 2026-12-07: "ANP exports are going really
// slow"): the posting bot rate-checks and uploads the first ASSIST_SKIP files of the list itself,
// so the worker rate-checks from the back of the rest, newest-last first. The posting bot then
// uploads those without checking them again; the two never claim the same file at once (prechecked.js).
const ASSIST_SKIP = 5; // = upload.js WATCH_BATCH_FILES
function assistRateFiles(folder, now = Date.now()) {
  try { require('./desktop-exports').collectDesktopExports(folder, { now }); } catch { /* next check */ }
  const all = hotFirst(fs.readdirSync(folder)
    .filter(name => /^Landstar_Bulk_.*\.(xlsx|xls)$/i.test(name))
    .map(name => path.join(folder, name))
    .filter(file => {
      try {
        const stat = fs.statSync(file);
        return stat.isFile() && stat.size > 0 && now - stat.mtimeMs >= 5000 && !isLockedByHelper(file);
      } catch (error) {
        if (error.code === 'ENOENT') return false;
        throw error;
      }
    }));
  return all.slice(ASSIST_SKIP).filter(file => !isPrechecked(file)).reverse();
}

async function prepareRateFile(file, { check, skippedFolder }) {
  if (!claim(file)) return { state: 'busy' };
  try {
    if (!fs.existsSync(file)) return { state: 'missing' };
    if (isPrechecked(file)) return { state: 'ready' };
    const results = await check(file);
    const result = results?.[0];
    if (results?.length !== 1 || result?.filePath !== file
      || !Number.isInteger(result.remaining) || result.remaining < 0 || !Array.isArray(result.skips)) {
      throw new Error('Rate worker did not confirm the requested export. Posting remains blocked.');
    }
    if (result.remaining === 0) {
      fs.mkdirSync(skippedFolder, { recursive: true });
      const extension = path.extname(file);
      const base = path.basename(file, extension);
      let destination = path.join(skippedFolder, path.basename(file));
      for (let i = 1; fs.existsSync(destination); i++) destination = path.join(skippedFolder, `${base}__${i}${extension}`);
      fs.renameSync(file, destination);
      return { state: 'skipped', result };
    }
    markPrechecked(file);
    return { state: 'ready', result };
  } finally {
    release(file);
  }
}

// What the rate worker does next. Waiting exports come before the board-rate sweep (which
// can take 15+ minutes), unless the sweep has been put off a whole extra interval.
// lastTask: an overdue sweep takes turns with the exports (Daniel 2026-12-02: the sweep stopped
// for the waiting exports, but being overdue it was picked again every time, so 7 exports waited
// over an hour while it checked one posting a minute). The sweep resumes where it stopped.
//
// 12/15 (Daniel: "Why are my exports stuck" / "How can I make my exports go faster"): taking turns one
// for one was the slow part. Every sweep turn costs about a minute (open the board, list ~1,200
// postings) and then checked ONE posting before making way again, so a file that takes 10 seconds to
// rate-check went out every 70 seconds: 13 Reefer files took 14.5 minutes, and the 35-file export of
// 10:11 AM took 37 minutes to prepare. (The 16 Van files after a restart, sweep not overdue: under 4
// minutes.) Now an overdue sweep takes a turn only when
//   - the exports are not moving (exportStuck: the last file could not be prepared), so a stuck
//     export still cannot hold the sweep off forever, or
//   - exports have been prepared back to back for EXPORT_RUN_MAX_MS (a list that never ends),
// and rates.js lets that turn work SWEEP_TURN_MIN_MS before it makes way, so it is worth its setup.
const EXPORT_RUN_MAX_MS = 15 * 60 * 1000;
const SWEEP_TURN_MIN_MS = 3 * 60 * 1000;
function nextRateTask({ files, hazmatEnabled, hazmatDueAt, intervalMs, now = Date.now(), lastTask = '', exportStuck = false, exportRunSince = 0 }) {
  const due = hazmatEnabled && now >= hazmatDueAt;
  const overdue = due && files && now >= hazmatDueAt + intervalMs && lastTask !== 'sweep-overdue';
  const longRun = exportRunSince > 0 && now - exportRunSince >= EXPORT_RUN_MAX_MS;
  if (overdue && (exportStuck || longRun)) return 'sweep-overdue';
  if (files) return 'export';
  return due ? 'sweep' : 'idle';
}

module.exports = { pendingRateFiles, assistRateFiles, ASSIST_SKIP, prepareRateFile, withExportOwnership, dedicatedRatesReady, nextRateTask, EXPORT_RUN_MAX_MS, SWEEP_TURN_MIN_MS, rateWorkerFallback, RATES_FALLBACK_MS };
