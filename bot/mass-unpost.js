// Mass unpost: takes every posting of one customer (e.g. RXO) off the Landstar board, under this
// computer's own posting codes, hand-posted ones included; protected loads (protected-loads.json)
// always stay. Used by the TMS's "Mass unpost RXO" button (Daniel 2026-11-28): the status server
// saves the request (POST /mass-unpost), the removal bot runs it here and reports the result.
// remove-customer.js does the same from the command line.
const fs = require('fs');
const os = require('os');
const path = require('path');

const JOB_FILE = path.join(__dirname, 'mass-unpost-job.json');
const RESULT_FILE = path.join(__dirname, 'mass-unpost-result.json');
const DOWNLOADS = path.join(os.homedir(), 'Downloads');
const HELD_FOLDER = path.join(DOWNLOADS, 'landstar-held-rxo');

// Which customers a button may clear, and how their names and export files look.
const CUSTOMERS = {
  RXO: { label: 'RXO', namePattern: /R\s*X\s*O/i, number: '2429200', exportPrefix: 'Landstar_Bulk_R_X_O_' },
  // Every AMERI 18347 posting under this computer's codes, tracked by the TMS or not (Daniel 2026-12-04:
  // Jorge's old AMERI postings still showed rates on DAT and his TMS no longer knew them).
  AMERI: { label: 'AMERI', namePattern: /AMERI/i, number: '18347', exportPrefix: ['Landstar_Bulk_AMERI_18347', 'Landstar_Bulk_americo_18347'] },
  // Every posting under this computer's codes, any customer (Daniel 2026-12-12: "remove all his loads off
  // the board and start fresh again tomorrow 8:00 PM", Ivan's SNB). Waiting export files are set aside.
  ALL: { label: 'ALL', namePattern: /[\s\S]*/, number: '', exportPrefix: 'Landstar_Bulk_' },
  // The 7 PM nightly reset (bot/nightly-rxo.js, Daniel 2026-12-16): every customer except AMERI, and never a load the TMS
  // marks ⭐ Needs capacity or booked (its posting snapshot, bot/posting-maintenance.js). Waiting files, not AMERI, set aside.
  NIGHTLY: { label: 'every account but AMERI', namePattern: /[\s\S]*/, number: '', exportPrefix: 'Landstar_Bulk_', skipPattern: /AMERI|PARAMOUNT|^\s*PARA\b/i, skipNumbers: ['18347', '1522166'], keepProtected: true, heldFolder: 'landstar-held-all', keepExport: name => /^Landstar_Bulk_(?:AMERI(?:CO)?_18347|Para_)/i.test(name) }
};
// Waiting exports set aside per customer: Downloads\landstar-held-rxo, landstar-held-ameri.
const heldFolderFor = (label, spec = {}) => (spec.heldFolder ? path.join(DOWNLOADS, spec.heldFolder) : label === 'RXO' ? HELD_FOLDER : path.join(DOWNLOADS, `landstar-held-${String(label).toLowerCase()}`));

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
const writeJson = (file, value) => {
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2));
  fs.renameSync(temp, file);
};

// Other agencies' postings Daniel may clear from the board (2026-12-04: "remove all the ANP loads").
// Only codes listed here; the job takes down every available posting of that agency, except protected loads.
const AGENCIES = ['ANP'];

function requestAgencyUnpost(agency, now = Date.now()) {
  const code = String(agency || '').trim().toUpperCase();
  if (!AGENCIES.includes(code)) throw new Error(`Agency unpost is only set up for ${AGENCIES.join(', ')}`);
  const pending = readJson(JOB_FILE, null);
  if (pending) return { queued: false, pending };
  const job = { agency: code, requestedAt: now };
  writeJson(JOB_FILE, job);
  return { queued: true, job };
}

function requestMassUnpost(customer, now = Date.now()) {
  const key = String(customer || '').toUpperCase();
  if (!CUSTOMERS[key]) throw new Error(`Mass unpost is only set up for ${Object.keys(CUSTOMERS).join(', ')}`);
  const pending = readJson(JOB_FILE, null);
  if (pending) return { queued: false, pending };
  const job = { customer: key, requestedAt: now };
  writeJson(JOB_FILE, job);
  return { queued: true, job };
}

function readMassUnpost() {
  return { pending: readJson(JOB_FILE, null), result: readJson(RESULT_FILE, null) };
}

// Waiting export files of that customer are set aside first, so the upload bot does not post
// them again right after the board is cleared (not deleted: Downloads\landstar-held-rxo).
function holdWaitingExports(prefix, folder = DOWNLOADS, held = HELD_FOLDER, keep = () => false) {
  // One prefix or several (AMERI files: "AMERI_18347..." or "americo_18347..."), any letter case.
  const prefixes = (Array.isArray(prefix) ? prefix : [prefix]).map(text => String(text).toLowerCase());
  let names = [];
  try { names = fs.readdirSync(folder).filter(name => prefixes.some(p => name.toLowerCase().startsWith(p)) && /\.xlsx$/i.test(name) && !keep(name)); } catch { return 0; }
  if (names.length) fs.mkdirSync(held, { recursive: true });
  let moved = 0;
  for (const name of names) {
    try {
      fs.renameSync(path.join(folder, name), path.join(held, name));
      moved += 1;
      try { fs.unlinkSync(path.join(folder, `${name}.helper-lock`)); } catch { /* no lock */ }
    } catch { /* in use: left for the next run */ }
  }
  return moved;
}

// The customer of each posting, from the portal (the board list does not carry it).
async function readPostingCustomers(portal, ids) {
  return portal.evaluate(async ids => {
    let token = null;
    for (const store of [sessionStorage, localStorage]) {
      for (let i = 0; i < store.length; i += 1) {
        const key = store.key(i);
        if (/oidc\.user/i.test(key)) { try { token = JSON.parse(store.getItem(key)).access_token; } catch { /* next */ } }
      }
    }
    if (!token) throw new Error('Not signed in to the Landstar portal');
    const out = [];
    for (let i = 0; i < ids.length; i += 10) {
      out.push(...await Promise.all(ids.slice(i, i + 10).map(async id => {
        const response = await fetch(`/loadboards/v1/availableLoad/agent/PORTAL/${id}`, { headers: { Authorization: `Bearer ${token}` } });
        const body = await response.json().catch(() => ({}));
        return { id, customerNumber: body?.data?.customerNumber, customerName: body?.data?.customerName };
      })));
    }
    return out;
  }, ids);
}

async function massUnpost(context, customer, log = console.log) {
  const spec = CUSTOMERS[String(customer || '').toUpperCase()];
  if (!spec) throw new Error(`Mass unpost is only set up for ${Object.keys(CUSTOMERS).join(', ')}`);
  const { openBoard, OWN_POSTING_CODES } = require('./rate-check');
  const { listPostings, cancelPostings, protectedLoadIds } = require('./dedupe');
  const held = holdWaitingExports(spec.exportPrefix, DOWNLOADS, heldFolderFor(spec.label, spec), spec.keepExport);
  const board = await openBoard(context, log);
  const postings = await listPostings(board, OWN_POSTING_CODES, log);
  const portal = await context.newPage();
  try {
    await portal.goto('https://portal.landstaronline.com/agent', { waitUntil: 'domcontentloaded' }).catch(() => {});
    await portal.waitForURL(/portal\.landstaronline\.com\/agent/, { timeout: 60000 }).catch(() => {});
    await portal.waitForTimeout(6000);
    const details = await readPostingCustomers(portal, [...new Set(postings.map(posting => posting.LoadId))]);
    const skipped = item => Boolean(spec.skipPattern) && (spec.skipPattern.test(String(item.customerName || '')) || (spec.skipNumbers || []).includes(String(item.customerNumber || '')));
    // keepProtected: a posting the TMS marks ⭐ Needs capacity or booked (its snapshot) stays up.
    const { readSnapshot, isProtectedPosting } = require('./posting-maintenance');
    const snapshot = spec.keepProtected ? readSnapshot() : null;
    const byId = new Map(postings.map(posting => [String(posting.LoadId), posting]));
    // By its details, or by its Landstar # (12/16: load 32352020, marked Needs capacity, came off at 7 PM).
    const keptNumbers = new Set((snapshot?.loads || []).map(load => String(load.landstarLoadId || '')).filter(Boolean));
    const keptByTms = item => Boolean(snapshot) && (keptNumbers.has(String(item.id))
      || (byId.has(String(item.id)) && isProtectedPosting(byId.get(String(item.id)), snapshot)));
    const keptCount = spec.keepProtected ? details.filter(item => keptByTms(item)).length : 0;
    const matches = details.filter(item => (spec.namePattern.test(String(item.customerName || ''))
      || String(item.customerNumber || '') === spec.number) && !skipped(item) && !keptByTms(item));
    const protectedIds = protectedLoadIds();
    const targets = matches.filter(item => !protectedIds.has(String(item.id))).map(item => item.id);
    log(`Mass unpost ${spec.label}: ${targets.length} posting(s) under ${OWN_POSTING_CODES.join(', ')}; ${matches.length - targets.length} protected kept${spec.keepProtected ? `, ${keptCount} kept for the TMS (Needs capacity or booked, of ${(snapshot?.loads || []).length} on its list)` : ''}; ${held} waiting export file(s) set aside.`);
    const removed = targets.length ? await cancelPostings(portal, targets, log, { confirmedAllOwnAvailable: true }) : 0;
    const after = await listPostings(await openBoard(context, log), OWN_POSTING_CODES, log);
    const left = new Set(after.map(posting => String(posting.LoadId)));
    const stillUp = targets.filter(id => left.has(String(id))).length;
    return { customer: spec.label, found: targets.length, removed, stillUp, protectedKept: matches.length - targets.length, held };
  } finally {
    await portal.close().catch(() => {});
  }
}

async function massUnpostAgency(context, agency, log = console.log) {
  const code = String(agency || '').trim().toUpperCase();
  if (!AGENCIES.includes(code)) throw new Error(`Agency unpost is only set up for ${AGENCIES.join(', ')}`);
  const { openBoard } = require('./rate-check');
  const { listPostings, cancelPostings, protectedLoadIds } = require('./dedupe');
  const board = await openBoard(context, log);
  const ids = [...new Set((await listPostings(board, [code], log)).map(posting => String(posting.LoadId)))];
  const protectedIds = protectedLoadIds();
  const targets = ids.filter(id => !protectedIds.has(id));
  log(`Agency unpost ${code}: ${targets.length} available posting(s); ${ids.length - targets.length} protected kept.`);
  const portal = await context.newPage();
  try {
    const removed = targets.length ? await cancelPostings(portal, targets, log, { confirmedAllOwnAvailable: true, codes: [code] }) : 0;
    const left = new Set((await listPostings(await openBoard(context, log), [code], log)).map(posting => String(posting.LoadId)));
    const stillUp = targets.filter(id => left.has(id)).length;
    return { customer: code, agency: code, found: targets.length, removed, stillUp, protectedKept: ids.length - targets.length, held: 0 };
  } finally {
    await portal.close().catch(() => {});
  }
}

// Called by the removal bot each loop: runs a waiting request once and saves its result.
async function runPendingMassUnpost(context, log = console.log) {
  const job = readJson(JOB_FILE, null);
  if (!job) return false;
  let result;
  try {
    const run = job.agency ? massUnpostAgency(context, job.agency, log) : massUnpost(context, job.customer, log);
    result = { ...(await run), at: Date.now(), requestedAt: job.requestedAt };
  } catch (error) {
    result = { customer: job.customer || job.agency, error: error.message, at: Date.now(), requestedAt: job.requestedAt };
  }
  writeJson(RESULT_FILE, result);
  try { fs.unlinkSync(JOB_FILE); } catch { /* already gone */ }
  log(result.error ? `Mass unpost ${job.customer || job.agency} failed: ${result.error}` : `Mass unpost ${result.customer}: removed ${result.removed} of ${result.found}; still on the board: ${result.stillUp}.`);
  return true;
}

module.exports = { CUSTOMERS, AGENCIES, requestAgencyUnpost, massUnpostAgency, requestMassUnpost, readMassUnpost, holdWaitingExports, massUnpost, runPendingMassUnpost };
