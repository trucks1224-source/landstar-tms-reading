// Local link between the bot and the TMS (only listens on this computer, 127.0.0.1).
//
//   GET  /status  -> { state, message, since }   (the TMS header light)
//   POST /unpost  -> { postings: [...] }          (loads that dropped off a customer's
//                     list; saved to unpost-queue.json and removed from Landstar by
//                     the bot, see unpost.js)
//   POST /assign   -> booked loads to assign on Landstar (assign.js)
//   POST /tracking -> booked Paramount loads to look up in Clarity (clarity.js)
//
// When the bot stops, the address stops answering and the TMS shows the bot as off
// (and keeps any removals waiting in the browser until the bot is back).

const http = require('http');
const fs = require('fs');
const path = require('path');
// Read once at start: a change to the switches takes effect when the bots restart (new-pc/update.ps1 restarts them
// for it since 12/15; until then a switch to save stayed in practice).
const { automaticDispatchEnabled, rxoReference, rxoDelivery, voidOnRemoveCapacity, accessorials: accessorialsSwitch, freightBillSync: freightBillSyncSwitch } = require('./automation-policy.json');
// 🔁 12/17: changes made on a booked load in the TMS (pickup / delivery times, the rate) go onto the freight bill: "freightBillSync".
const freightBillSyncMode = ['practice', 'save'].includes(freightBillSyncSwitch) ? freightBillSyncSwitch : 'off';
// 💲 12/17: accessorial charges on MercuryGate's Customer Rate (Daniel's videos): "accessorials": off | practice | save.
const accessorialsMode = ['practice', 'save'].includes(accessorialsSwitch) ? accessorialsSwitch : 'off';
const voidSwitchMode = ['practice', 'save'].includes(voidOnRemoveCapacity) ? voidOnRemoveCapacity : 'off';
// 🧾 12/15: the RXO delivery stop (name, street, appointment from RXO's full rate confirmation) has its own
// switch the same way: "rxoDelivery": "off" | "practice" | "save".
const rxoDeliveryMode = ['practice', 'save'].includes(rxoDelivery) ? rxoDelivery : 'off';
// 🧾 RXO freight bills get their Customer Reference Number (the RXO load number) by themselves (Daniel
// 2026-12-14: "add more stuff to my freight bills once you add the driver ... the customer reference
// number" -> "Yes, RXO first"). Its own switch in automation-policy.json, apart from automatic dispatch
// (which stays off): "rxoReference": "off" | "practice" (fills the form, takes a picture, cancels) | "save".
const rxoReferenceMode = ['practice', 'save'].includes(rxoReference) ? rxoReference : 'off';

const PORT = 47615;
// Tests point this at a temporary file.
const QUEUE_FILE = process.env.UNPOST_QUEUE_FILE || path.join(__dirname, 'unpost-queue.json');
const MAX_BODY = 2 * 1024 * 1024;
let status = { state: 'starting', message: 'Bot starting', since: Date.now() };
// Upload progress for the TMS: { uploaded, waiting } files this run.
let progress = null;
let server = null;

function readQueue() {
  try {
    const parsed = JSON.parse(fs.readFileSync(QUEUE_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeQueue(queue) {
  saveJsonFile(QUEUE_FILE, queue);
}

// Adds postings to the queue (one entry per customer + load), returns the queue size.
function enqueue(postings) {
  // Noted by posting key too: a cut-off upload that is sent again leaves these loads out (bot/removal-requests.js).
  try { require('./removal-requests').noteRemovalRequests(postings); } catch { /* the removal itself still runs */ }
  const queue = readQueue();
  const seen = new Set(queue.map(item => `${item.customer}|${item.loadId}`));
  postings.forEach(item => {
    const posting = item && item.posting;
    if (!posting || !posting.originZip || !posting.destZip || !posting.pickupThru) return;
    const key = `${item.customer}|${item.loadId}`;
    if (seen.has(key)) return;
    seen.add(key);
    // landstarLoadId: the Landstar # the TMS confirmed for its own export of this load (bot/unpost.js
    // trusts a posting with that # and the same details even if the upload record missed it).
    const landstarLoadId = String(item.landstarLoadId || '').replace(/\D/g, '');
    queue.push({
      customer: String(item.customer || ''), loadId: String(item.loadId || ''), attempts: 0,
      ...(landstarLoadId ? { landstarLoadId } : {}),
      posting: {
        originZip: String(posting.originZip), destZip: String(posting.destZip),
        pickupThru: String(posting.pickupThru), deliveryThru: String(posting.deliveryThru || ''),
        weight: Number(posting.weight) || 0
      }
    });
  });
  writeQueue(queue);
  return queue.length;
}

// ---------- Assign Capacity queue (loads booked in the TMS) ----------
// POST /assign -> { bookings: [{ customer, loadId, truck, driver, posting }] }. The bot
// finds each load's Landstar posting and assigns the BCO with that tractor number
// (see assign.js). Results are reported back through GET /status (assignResults).
const ASSIGN_QUEUE_FILE = process.env.ASSIGN_QUEUE_FILE || path.join(__dirname, 'assign-queue.json');
// Results are kept in files so the helper bot (helper.js, its own process) and the main bot
// share them: whichever process serves /status reads them fresh.
const RESULTS_FILE = process.env.BOT_RESULTS_FILE || path.join(__dirname, 'bot-results.json');
const UNCONFIRMED_FILE = process.env.UNCONFIRMED_FILE || path.join(__dirname, 'unconfirmed-loads.json');
const HELPER_STATUS_FILE = process.env.HELPER_STATUS_FILE || path.join(__dirname, 'helper-status.json');
const IS_HELPER = process.env.BOT_ROLE === 'helper';
const IS_REMOVAL = process.env.BOT_ROLE === 'removal';
const IS_RATES = process.env.BOT_ROLE === 'rates';
const IS_REFRESH = process.env.BOT_ROLE === 'refresh';
const REMOVAL_STATUS_FILE = process.env.REMOVAL_STATUS_FILE || path.join(__dirname, 'removal-status.json');
// Refresh bot (refresh-bot.js): pauses and unpauses AMERI and hazmat postings.
const REFRESH_STATUS_FILE = process.env.REFRESH_STATUS_FILE || path.join(__dirname, 'refresh-status.json');

function readRefreshStatus() {
  try {
    const parsed = JSON.parse(fs.readFileSync(REFRESH_STATUS_FILE, 'utf8'));
    return Date.now() - Number(parsed.at) < 90000 ? parsed : { state: 'off', message: 'Refresh bot is not running' };
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Could not read refresh bot status:', error.message);
    return { state: 'off', message: 'Refresh bot is not running' };
  }
}
const RATES_STATUS_FILE = process.env.RATES_STATUS_FILE || path.join(__dirname, 'rates-status.json');

function readRatesStatus() {
  try {
    const parsed = readJsonSettled(RATES_STATUS_FILE);
    return Date.now() - Number(parsed.at) < 90000 ? parsed : { state: 'off', message: 'Rate worker is not running' };
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Could not read rate worker status:', error.message);
    return { state: 'off', message: 'Rate worker is not running' };
  }
}

// A status file caught while another bot replaces it can read as half a file: try once more
// (2026-11-27: "Could not read removal bot status: Unexpected end of JSON input" all day).
function readJsonSettled(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    pause(80);
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }
}

function readRemovalStatus() {
  try {
    const parsed = readJsonSettled(REMOVAL_STATUS_FILE);
    return Date.now() - Number(parsed.at) < 90000 ? parsed : { state: 'off', message: 'Removal bot is not running' };
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Could not read removal bot status:', error.message);
    return { state: 'off', message: 'Removal bot is not running' };
  }
}

function removalActive() {
  return ['logged-in', 'working', 'signing-in', 'starting'].includes(readRemovalStatus().state);
}

function readResults() {
  try {
    const parsed = JSON.parse(fs.readFileSync(RESULTS_FILE, 'utf8'));
    return {
      assign: parsed.assign || [], tracking: parsed.tracking || {}, mercurygate: parsed.mercurygate || [],
      rates: parsed.rates || [], errorDrafts: parsed.errorDrafts || [], miles: parsed.miles || []
    };
  } catch {
    return { assign: [], tracking: {}, mercurygate: [], rates: [], errorDrafts: [], miles: [] };
  }
}

// Saves a small JSON file: write a copy, then swap it in. The project folder is in OneDrive, which
// briefly locks files while it syncs them (EPERM on the swap, 2026-11-23: it stopped the rates
// bot's hazmat check). So the swap is retried, then the file is written in place.
const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function saveJsonFile(file, value) {
  const text = JSON.stringify(value);
  const temp = `${file}.${process.pid}.tmp`;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      fs.writeFileSync(temp, text);
      fs.renameSync(temp, file);
      return;
    } catch (error) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
      pause(60 * (attempt + 1));
    }
  }
  fs.writeFileSync(file, text);
  try { fs.unlinkSync(temp); } catch { /* already gone */ }
}

function updateResults(change) {
  saveJsonFile(RESULTS_FILE, change(readResults()));
}

// The helper bot's light: { state, message, at } written by helper.js every few seconds.
function readHelperStatus() {
  try {
    const parsed = readJsonSettled(HELPER_STATUS_FILE);
    return Date.now() - Number(parsed.at) < 90000 ? parsed : { state: 'off', message: 'Helper bot is not running' };
  } catch {
    return { state: 'off', message: 'Helper bot is not running' };
  }
}

// The helper takes Assign Capacity, Clarity and MercuryGate off the main bot while it runs.
function helperActive() {
  const helper = readHelperStatus();
  return helper.state === 'logged-in' || helper.state === 'working';
}

function readAssignQueue() {
  try {
    const parsed = JSON.parse(fs.readFileSync(ASSIGN_QUEUE_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeAssignQueue(queue) {
  saveJsonFile(ASSIGN_QUEUE_FILE, queue);
}

// One entry per customer + load; a newer request for the same load (another truck) replaces it.
function enqueueAssign(bookings) {
  const queue = readAssignQueue();
  bookings.forEach(item => {
    const posting = item && item.posting;
    const truck = String(item?.truck || '').trim();
    // An approved carrier is booked by MC number instead of a BCO truck (AMERI 18347- ATZ).
    const carrierMc = String(item?.carrierMc || '').replace(/\D/g, '');
    if ((!truck && !carrierMc) || !posting || !posting.originZip || !posting.destZip || !posting.pickupThru) return;
    const key = `${item.customer}|${item.loadId}`;
    const entry = {
      customer: String(item.customer || ''), loadId: String(item.loadId || ''), truck: carrierMc ? '' : truck,
      ...(carrierMc ? { carrierMc } : {}),
      ...(carrierMc && String(item.carrierName || '').trim() ? { carrierName: String(item.carrierName).trim().slice(0, 120) } : {}),
      // The carrier's own pay for Landstar's Pay Capacity (bot/assign.js). Dropped here before 12/17 2 PM, so every carrier
      // booking reached the bot with none and was refused "no carrier pay on the load" (2555744, B C Freight).
      ...(carrierMc && Number(item.carrierPay) > 0 ? { carrierPay: Math.round(Number(item.carrierPay) * 100) / 100 } : {}),
      driver: String(item.driver || ''), attempts: 0, recoverPosting: item.recoverPosting === true,
      // Book Load posts a load that is not on Landstar first (Daniel 2026-12-10; bot/assign.js
      // judgeMissingPosting). askToPost: say so at once when the load has no posting, so the TMS posts
      // it. waitForPosting: the TMS just sent the load to Landstar - keep looking for its posting.
      ...(item.askToPost === true ? { askToPost: true } : {}),
      ...(item.waitForPosting === true ? { waitForPosting: true, queuedAt: Date.now() } : {}),
      posting: {
        originZip: String(posting.originZip), destZip: String(posting.destZip),
        pickupThru: String(posting.pickupThru), deliveryThru: String(posting.deliveryThru || ''),
        weight: Number(posting.weight) || 0
      }
    };
    // The load is booked at an agreed rate: its posting is never raised (bot/booking-posts.js).
    if (entry.waitForPosting) {
      try { require('./booking-posts').noteBookingPost(entry.posting); } catch (error) { console.error(`Could not note a booked load's posting: ${error.message}`); }
    }
    const index = queue.findIndex(existing => `${existing.customer}|${existing.loadId}` === key);
    if (index >= 0) queue[index] = entry; else queue.push(entry);
  });
  writeAssignQueue(queue);
  return queue.length;
}

// The bookings to work on now: one that waits for its posting to show on Landstar (nextTryAt, set by
// bot/assign.js) is left out until then, so the bots go on posting and checking meanwhile.
function dueAssignQueue(now = Date.now()) {
  return readAssignQueue().filter(item => !(Number(item && item.nextTryAt) > now));
}

// Finished assignments for the TMS to show: { customer, loadId, truck, ok, message, at }.
function reportAssignResult(result) {
  start();
  updateResults(results => ({ ...results, assign: [...results.assign, { ...result, at: Date.now() }].slice(-50) }));
}

// ---------- Paramount tracking (Clarity) ----------
// POST /tracking -> { loads: [{ key, customer, loadId, truck, pickupCity, pickupState }] }
// replaces the list of booked loads the bot looks up in Clarity (see clarity.js); the
// results come back through GET /status (trackingResults, newest per load).
const TRACKING_WATCH_FILE = process.env.TRACKING_WATCH_FILE || path.join(__dirname, 'tracking-watch.json');

// Freight bills from Daniel's recent "BCO Load Detail" emails (the TMS reads them from Gmail).
const TRACKING_BILLS_FILE = process.env.TRACKING_BILLS_FILE || path.join(__dirname, 'tracking-bills.json');

function readTrackingBills() {
  try {
    const parsed = JSON.parse(fs.readFileSync(TRACKING_BILLS_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed.map(String).filter(bill => /^\d{5,}$/.test(bill)).slice(0, 30) : [];
  } catch {
    return [];
  }
}

// Freight bills the helper found more than one MercuryGate route for (duplicates).
// The TMS shows a banner for each until the extra route is deleted.
const DUPLICATE_BILLS_FILE = process.env.DUPLICATE_BILLS_FILE || path.join(__dirname, 'duplicate-bills.json');

function readDuplicateBills() {
  try {
    const parsed = JSON.parse(fs.readFileSync(DUPLICATE_BILLS_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function reportDuplicateBills(bills) {
  try { saveJsonFile(DUPLICATE_BILLS_FILE, bills || []); } catch { /* reported next round */ }
}

function readTrackingWatch() {
  try {
    const parsed = JSON.parse(fs.readFileSync(TRACKING_WATCH_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function setTrackingWatch(loads) {
  const list = (loads || [])
    .filter(item => item && (String(item.truck || '').trim() || /^\d{5,}$/.test(String(item.freightBill || ''))) && String(item.loadId || '').trim())
    .slice(0, 50)
    .map(item => ({
      key: String(item.key || `${item.customer}|${item.loadId}`), customer: String(item.customer || ''),
      loadId: String(item.loadId), truck: String(item.truck || '').trim(),
      pickupCity: String(item.pickupCity || ''), pickupState: String(item.pickupState || ''),
      billTo: ['rxo', 'any'].includes(item.billTo) ? item.billTo : 'paramount',
      ...(/^\d{5,}$/.test(String(item.freightBill || '')) ? { freightBill: String(item.freightBill) } : {})
    }));
  saveJsonFile(TRACKING_WATCH_FILE, list);
  const keys = new Set(list.map(item => item.key));
  updateResults(results => ({ ...results, tracking: Object.fromEntries(Object.entries(results.tracking).filter(([key]) => keys.has(key))) }));
  return list.length;
}

function reportTrackingResults(list) {
  start();
  updateResults(results => {
    const tracking = { ...results.tracking };
    (list || []).forEach(result => { tracking[result.key] = { ...result, at: Date.now() }; });
    return { ...results, tracking };
  });
}

// ---------- MercuryGate jobs (booked Paramount loads) ----------
// POST /mercurygate -> { jobs: [{ customer, loadId, freightBill, step: 'booked'|'pickedUp', mode: 'practice'|'save' }] }
// queued in mercurygate-queue.json; the bot runs them (mercurygate-job.js) and reports through
// GET /status (mercurygateResults). GET /shots/<name>.png serves the bot's screenshots of them.
const MG_QUEUE_FILE = process.env.MG_QUEUE_FILE || path.join(__dirname, 'mercurygate-queue.json');
const SHOTS_DIR = path.join(__dirname, 'mercurygate-shots');


function readMercuryGateQueue() {
  try {
    const parsed = JSON.parse(fs.readFileSync(MG_QUEUE_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeMercuryGateQueue(queue) {
  fs.writeFileSync(MG_QUEUE_FILE, JSON.stringify(queue, null, 1));
}

// One entry per load + step; a newer request (e.g. practice -> save) replaces it.
function enqueueMercuryGate(jobs, { dispatch = automaticDispatchEnabled, referenceMode = rxoReferenceMode, deliveryMode = rxoDeliveryMode, voidMode = voidSwitchMode, chargesMode = accessorialsMode, syncMode = freightBillSyncMode } = {}) {
  if (!dispatch && referenceMode === 'off' && deliveryMode === 'off' && voidMode === 'off' && chargesMode === 'off' && syncMode === 'off') throw new Error('Automatic dispatch is disabled. Finish dispatch manually after Assign Capacity.');
  const queue = readMercuryGateQueue();
  (jobs || []).forEach(job => {
    const loadId = String(job?.loadId || '').trim();
    const freightBill = String(job?.freightBill || '').trim();
    if (!/^\d{5,}$/.test(loadId) || !/^\d{5,}$/.test(freightBill)) return;
    // The RXO jobs (reference, delivery stop) run in the mode their own switch says, whatever was asked;
    // the dispatch jobs (stops, notes, PDF) only with automatic dispatch on.
    const ownMode = job.step === 'reference' ? referenceMode : job.step === 'delivery' ? deliveryMode : job.step === 'void' ? voidMode : job.step === 'accessorials' ? chargesMode : ['times', 'rate'].includes(job.step) ? syncMode : '';
    if (ownMode ? ownMode === 'off' : !dispatch) return;
    const step = ownMode ? job.step : job.step === 'pickedUp' ? 'pickedUp' : 'booked';
    const entry = { customer: String(job.customer || ''), loadId, freightBill, step, mode: ownMode || (job.mode === 'save' ? 'save' : 'practice'), attempts: 0 };
    // The charges to add: MercuryGate's names and amounts (src/app/accessorials.js), at most 20.
    if (step === 'accessorials') {
      entry.charges = (Array.isArray(job.charges) ? job.charges : []).slice(0, 20)
        .map(item => ({ name: String(item?.name || '').slice(0, 60), amount: Number(item?.amount) }))
        .filter(item => item.name && Number.isFinite(item.amount) && item.amount > 0);
      if (!entry.charges.length) return;
    }
    // 🔁 Freight bill sync: the new windows ({ early: { date: 'MM/DD/YYYY', time: 'HH:MM' }, late }) or the new rate.
    if (step === 'times') {
      const ok = value => /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(String(value?.date || '')) && /^\d{2}:\d{2}$/.test(String(value?.time || ''));
      const window = value => (value && ok(value.early) && ok(value.late) ? { early: { date: value.early.date, time: value.early.time }, late: { date: value.late.date, time: value.late.time } } : null);
      entry.times = { pickup: window(job.times?.pickup), drop: window(job.times?.drop) };
      if (!entry.times.pickup && !entry.times.drop) return;
    }
    if (step === 'rate') {
      entry.amount = Math.round(Number(job.amount) * 100) / 100;
      if (!(entry.amount > 0 && entry.amount < 100000)) return;
    }
    const index = queue.findIndex(item => item.loadId === loadId && item.step === step);
    if (index >= 0) queue[index] = entry; else queue.push(entry);
  });
  writeMercuryGateQueue(queue);
  return queue.length;
}

function reportMercuryGateResult(result) {
  start();
  updateResults(results => ({ ...results, mercurygate: [...results.mercurygate, { ...result, at: Date.now() }].slice(-30) }));
}

// A posting the rate watch raised on Landstar (hazmat-watch.js). The TMS matches it to the
// load by its posting (origin ZIP, destination ZIP, pickup end, weight), sets the load's rate
// to the new board rate and shows a "rate raised" warning. Served as /status rateRaises.
// Landstar's (PCMiler) miles the posting bot put into "Bill as Miles" (bot/landstar-miles.js), for the
// TMS: the same miles on the load and for that lane's next imports. Newest 500 lanes.
function reportLandstarMiles(changes) {
  start();
  try {
    const at = Date.now();
    const fresh = changes.map(change => ({
      origCity: change.from.city, origSt: change.from.state, origZip: change.from.postal,
      destCity: change.to.city, destSt: change.to.state, destZip: change.to.postal, miles: change.miles, at
    }));
    updateResults(results => ({ ...results, miles: [...results.miles, ...fresh].slice(-500) }));
  } catch (error) {
    console.error('Could not record Landstar miles for the TMS:', error.message);
  }
}
function reportRateRaise(raise) {
  start();
  try {
    updateResults(results => ({ ...results, rates: [...results.rates, { ...raise, at: Date.now() }].slice(-300) }));
  } catch (error) {
    // The raise is already saved on Landstar; only the TMS note is missed.
    console.error('Could not record the rate raise for the TMS:', error.message);
  }
}

// What happened to each load queued for removal (unpost.js): 'removed', 'gone' (not on the
// board) or 'failed'. Its own file, written only by the removal bot, so the other bots'
// writes to bot-results.json can never drop it. Served as /status removalResults.
const REMOVAL_RESULTS_FILE = process.env.REMOVAL_RESULTS_FILE || path.join(__dirname, 'removal-results.json');
function readRemovalResults() {
  try {
    const parsed = JSON.parse(fs.readFileSync(REMOVAL_RESULTS_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
function reportRemovalResults(results) {
  if (!Array.isArray(results) || !results.length) return;
  try {
    const at = Date.now();
    saveJsonFile(REMOVAL_RESULTS_FILE, [...readRemovalResults(), ...results.map(result => ({ ...result, at }))].slice(-3000));
  } catch (error) {
    console.error('Could not record the removal results for the TMS:', error.message);
  }
}

// A Bulk Postings error draft the error bot deleted (error-drafts.js), with Landstar's reasons.
// Served as /status errorDrafts; the TMS shows a banner and badges the matching load.
function reportErrorDraft(draft) {
  start();
  try {
    updateResults(results => ({ ...results, errorDrafts: [...results.errorDrafts, { ...draft, at: Date.now() }].slice(-300) }));
  } catch (error) {
    console.error('Could not record the deleted error draft for the TMS:', error.message);
  }
}

// The program running this process ("upload.js" for the posting bot).
const SCRIPT = path.basename(require.main?.filename || process.argv[1] || '');

function start() {
  // Test scripts set BOT_NO_STATUS=1 so they never show up as the bot in the TMS.
  if (server || process.env.BOT_NO_STATUS === '1' || IS_HELPER || IS_REMOVAL || IS_RATES) return;
  // Only the posting bot serves this address. One-off scripts that sign in to Landstar through
  // the same code (analyze, remove-customer, explore-clarity...) used to take it while the
  // posting bot was down, so the watchdog and the TMS took them for the posting bot
  // (2026-11-23: the posting bot stayed down 6 minutes).
  if (SCRIPT !== 'upload.js') return;
  server = http.createServer((req, res) => {
    // The TMS page (localhost or its live site) calls this; the Private-Network
    // header lets Chrome allow a web page to reach this local address.
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    res.setHeader('Cache-Control', 'no-store');
    const route = req.url.split('?')[0];
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    // Google Chat inbox and chat settings (teammates' chat bot, bot/team-chat.js). Customer lists:
    // only the TMS itself (its website or the local TMS) may read them, never another web page.
    if (route === '/chat-inbox' || route.startsWith('/chat-inbox/') || route === '/chat-config' || route === '/team-key') {
      const origin = String(req.headers.origin || '');
      if (!/^(https:\/\/landstar-tms-reading[\w-]*\.vercel\.app|https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?)$/.test(origin)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Only the TMS can read the chat inbox.' }));
        return;
      }
      const chatInbox = require('./chat-inbox');
      const reply = (code, value) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
      const readBody = handle => {
        let body = '';
        req.on('data', chunk => { body += chunk; if (body.length > 20000) req.destroy(); });
        req.on('end', () => { try { handle(JSON.parse(body || '{}')); } catch (error) { reply(400, { error: error.message }); } });
      };
      try {
        if (req.method === 'GET' && route === '/chat-inbox') return reply(200, { items: chatInbox.listInbox(), bot: chatInbox.readChatStatus() });
        if (req.method === 'GET' && route === '/chat-inbox/file') {
          const name = new URL(req.url, 'http://x').searchParams.get('name');
          const bytes = fs.readFileSync(chatInbox.inboxFilePath(name));
          res.writeHead(200, { 'Content-Type': chatInbox.contentTypeOf(name) });
          res.end(bytes);
          return;
        }
        if (req.method === 'POST' && route === '/chat-inbox/done') return readBody(body => reply(200, { done: chatInbox.markInboxDone(body.name) }));
        if (req.method === 'GET' && route === '/chat-config') {
          const config = chatInbox.readChatConfig();
          return reply(200, { enabled: config.enabled, chats: config.chats.map(({ name, url }) => ({ name, url })), team: process.env.TEAM_AUTO_UPDATE === '1', bot: chatInbox.readChatStatus() });
        }
        // Only a teammate's bot takes chat settings from the TMS; Daniel's chats are set up by hand.
        if (req.method === 'POST' && route === '/chat-config') {
          if (process.env.TEAM_AUTO_UPDATE !== '1') return reply(409, { error: 'This bot\'s Google Chat settings are set by hand (bot/chat-bot-config.json).' });
          return readBody(body => {
            const config = require('./team-chat').teamChatConfig(body);
            saveJsonFile(chatInbox.CONFIG_FILE, config);
            reply(200, { ok: true, ...config });
          });
        }
        // A teammate's bot update key (bot/update.js): the teammate's TMS asks whether the bot has a
        // working one and, if not, gets one from the website and drops it here. The key is never sent back.
        if (route === '/team-key') {
          const update = require('./update');
          if (process.env.TEAM_AUTO_UPDATE !== '1') return reply(200, { team: false, hasKey: false });
          if (req.method === 'GET') return reply(200, { team: true, hasKey: update.hasWorkingKey() });
          if (req.method === 'POST') return readBody(body => { update.saveTeamKey(body.key); reply(200, { ok: true }); });
        }
        return reply(405, { error: 'Unknown chat request' });
      } catch (error) {
        return reply(404, { error: error.message });
      }
    }
    // 🧾 Loads that left the TMS and what took them out (bot/load-removals.js, Daniel 2026-12-17). Only the TMS
    // itself may write here; anyone on this computer may read (GET /load-removals?date=YYYY-MM-DD&limit=50).
    if (route === '/load-removals') {
      const send = (code, value) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
      let removals;
      try { removals = require('./load-removals'); } catch (error) { return send(503, { error: error.message }); }
      if (req.method === 'GET') {
        const query = new URL(req.url, 'http://x').searchParams;
        try { return send(200, removals.readRemovals({ date: query.get('date') || '', limit: query.get('limit') })); } catch (error) { return send(500, { error: error.message }); }
      }
      if (req.method === 'POST') {
        const origin = String(req.headers.origin || '');
        if (origin && !/^(https:\/\/landstar-tms-reading[\w-]*\.vercel\.app|https?:\/\/(127\.0\.0\.1|localhost|10\.\d+\.\d+\.\d+)(:\d+)?)$/.test(origin)) return send(403, { error: 'Only the TMS can write the removal log.' });
        let body = '';
        req.on('data', chunk => { body += chunk; if (body.length > removals.MAX_BODY) req.destroy(); });
        req.on('end', () => {
          try { send(200, { saved: removals.appendRemoval(JSON.parse(body || '{}')) }); } catch (error) { send(400, { error: error.message }); }
        });
        return;
      }
      return send(405, { error: 'GET or POST' });
    }
    // Bot activity for the TMS's System check (bot/activity.js): each export's step and today's problems.
    if (req.method === 'GET' && route === '/activity') {
      try {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        const logOf = new URL(req.url, 'http://x').searchParams;
        res.end(JSON.stringify(logOf.get('log')
          ? { lines: require('./activity').botLogLines(logOf.get('log'), { limit: logOf.get('limit') }) }
          : require('./activity').buildActivity()));
      } catch (error) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: error.message }));
      }
      return;
    }
    if (req.method === 'GET' && route === '/status') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      const shared = readResults();
      const duplicates = readDuplicateBills();
      res.end(JSON.stringify({ ...status, ...(progress ? { progress } : {}), helper: readHelperStatus(), removal: readRemovalStatus(), rates: readRatesStatus(),
        postingRefresh: require('./refresh').readRefreshStatus(),
        massUnpost: require('./mass-unpost').readMassUnpost(),
        repostResults: require('./repost-check').readRepostResults(),
        // Daniel's email bot only; a teammate's bot (team-files.json) has no rxo-counters.js
        // (2026-12-04: Olga's bot crashed on it every 5 minutes).
        rxoCounters: (() => { try { return require('./rxo-counters').readCounters().counters.slice(-30); } catch { return []; } })(),
        clarityFreight: require('./clarity-freight').readClarityFreight(),
        coordination: { dedicatedRates: process.argv.includes('--dedicated-rates') },
        // Which program answers here, so the watchdog and System check can tell it is the posting bot.
        bot: { pid: process.pid, script: SCRIPT },
        ...(shared.assign.length ? { assignResults: shared.assign } : {}),
        ...(Object.keys(shared.tracking).length ? { trackingResults: Object.values(shared.tracking) } : {}),
        ...(shared.mercurygate.length ? { mercurygateResults: shared.mercurygate } : {}),
        ...(shared.rates.length ? { rateRaises: shared.rates } : {}),
        ...(shared.miles.length ? { landstarMiles: shared.miles } : {}),
        ...(shared.errorDrafts.length ? { errorDrafts: shared.errorDrafts } : {}),
        ...(duplicates.length ? { duplicateBills: duplicates } : {}),
        // Only results newer than ?removalsSince= (the TMS sends the newest it has seen).
        ...(() => {
          const since = Number(new URL(req.url, 'http://x').searchParams.get('removalsSince')) || 0;
          const removals = readRemovalResults().filter(result => Number(result.at) > since);
          return removals.length ? { removalResults: removals } : {};
        })() }));
      return;
    }
    // Which postings are confirmed on Landstar (the upload ledger: every file Landstar took),
    // so the TMS marks a load Posted only once its upload went through (Daniel 2026-11-27).
    // Loads the TMS marks NOT CONFIRMED (exported 3+ hours ago, never confirmed by Landstar), so the
    // alert email can tell Daniel (bot/alerts.js). The TMS sends the full list every few minutes.
    if (req.method === 'POST' && route === '/unconfirmed') {
      let body = '';
      req.on('data', chunk => { body += chunk; if (body.length > 200000) req.destroy(); });
      req.on('end', () => {
        try {
          const loads = (JSON.parse(body || '{}').loads || []).slice(0, 500).map(load => ({
            customer: String(load.customer || ''), id: String(load.id || ''), exportedAt: String(load.exportedAt || ''), route: String(load.route || '')
          }));
          saveJsonFile(UNCONFIRMED_FILE, { at: Date.now(), loads });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
        } catch (error) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: error.message }));
        }
      });
      return;
    }
    // TMS "Mass unpost RXO" button: saved here, run by the removal bot (bot/mass-unpost.js).
    // 🧹 Clear export files (TMS button, 12/16): bot/clear-exports.js.
    if (req.method === 'POST' && route === '/clear-exports') {
      try {
        const result = require('./clear-exports').clearExports();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, ...result }));
      } catch (error) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: error.message }));
      }
      return;
    }
    if (req.method === 'POST' && route === '/mass-unpost') {
      let body = '';
      req.on('data', chunk => { body += chunk; if (body.length > 2000) req.destroy(); });
      req.on('end', () => {
        try {
          const request = JSON.parse(body || '{}');
          const massUnpost = require('./mass-unpost');
          const result = request.agency ? massUnpost.requestAgencyUnpost(request.agency) : massUnpost.requestMassUnpost(request.customer);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, ...result }));
        } catch (error) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: error.message }));
        }
      });
      return;
    }
    // Loads that fell off the board: the removal bot asks Landstar why (bot/repost-check.js).
    if (req.method === 'POST' && route === '/repost-check') {
      let body = '';
      req.on('data', chunk => { body += chunk; if (body.length > 100000) req.destroy(); });
      req.on('end', () => {
        try {
          const result = require('./repost-check').requestRepostCheck(JSON.parse(body || '{}').loads);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, ...result }));
        } catch (error) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: error.message }));
        }
      });
      return;
    }
    // What is live on the Landstar board right now (bot/board-snapshot.js, refreshed every 10 minutes).
    if (req.method === 'GET' && route === '/board-postings') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(require('./board-snapshot').readBoardSnapshot() || { at: 0, postings: {} }));
      return;
    }
    if (req.method === 'GET' && route === '/posted') {
      const since = Number(new URL(req.url, 'http://x').searchParams.get('since')) || 0;
      let ledger = {};
      try {
        require('./bot-postings').uploadedSignatures();
        ledger = JSON.parse(fs.readFileSync(path.join(__dirname, 'uploaded-ledger.json'), 'utf8')) || {};
      } catch { /* none yet */ }
      const signatures = Object.entries(ledger).filter(([, at]) => Number(at) > since);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ signatures }));
      return;
    }
    if (req.method === 'GET' && route.startsWith('/shots/')) {
      const name = path.basename(decodeURIComponent(route.slice('/shots/'.length)));
      const file = path.join(SHOTS_DIR, name);
      if (!/^[\w.-]+\.png$/.test(name) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'image/png' });
      fs.createReadStream(file).pipe(res);
      return;
    }
    // A teammate's own RXO offer (12/16): their TMS hands it to their own chat bot, which posts it in LANDJA18 from their Google
    // account. Refused (409) while that chat bot is not running, so the TMS falls back to Daniel's chat bot.
    // Daniel's Accept click on a Para rate confirmation (bot/para-accept.js): the helper bot fills, signs and submits it.
    if (req.method === 'POST' && route === '/para-accept') {
      let body = '';
      req.on('data', chunk => { body += chunk; if (body.length > 4000) req.destroy(); });
      req.on('end', () => {
        try {
          const entry = require('./para-accept').queueParaAccept(JSON.parse(body || '{}'));
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, order: entry.order }));
        } catch (error) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: error.message }));
        }
      });
      return;
    }
    if (req.method === 'POST' && route === '/chat-outbox') {
      let body = '';
      req.on('data', chunk => { body += chunk; if (body.length > 4000) req.destroy(); });
      req.on('end', () => {
        try {
          const request = JSON.parse(body || '{}');
          const inbox = require('./chat-inbox');
          const ready = inbox.readChatConfig().chats.some(chat => chat.kind === request.kind) && inbox.readChatStatus().state !== 'off';
          if (!ready) { res.writeHead(409, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Your chat bot is not running.' })); return; }
          const result = require('./chat-outbox').addToOutbox(request);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, ...result }));
        } catch (error) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: error.message }));
        }
      });
      return;
    }
    // "Over $1,500: your call" Approve on a posted load (src/app/raiseApprovals.js, 12/16): the rate worker raises it
    // on its next pass (bot/approved-raises.js).
    if (req.method === 'POST' && route === '/approve-raise') {
      let body = '';
      req.on('data', chunk => { body += chunk; if (body.length > 10000) req.destroy(); });
      req.on('end', () => {
        try {
          const request = JSON.parse(body || '{}');
          const saved = require('./approved-raises').approveRaise(request.landstarLoadId, request.rate);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, ...saved }));
        } catch (error) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: error.message }));
        }
      });
      return;
    }
    if (req.method === 'POST' && route === '/mercurygate') {
      if (!automaticDispatchEnabled && rxoReferenceMode === 'off' && rxoDeliveryMode === 'off' && voidSwitchMode === 'off' && accessorialsMode === 'off' && freightBillSyncMode === 'off') {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Automatic dispatch is disabled. Finish dispatch manually after Assign Capacity.' }));
        return;
      }
      let body = '';
      req.on('data', chunk => {
        body += chunk;
        if (body.length > MAX_BODY) req.destroy();
      });
      req.on('end', () => {
        try {
          const jobs = (JSON.parse(body || '{}').jobs) || [];
          if (!Array.isArray(jobs)) throw new Error('jobs must be a list');
          const queued = enqueueMercuryGate(jobs);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, queued }));
        } catch (error) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: error.message }));
        }
      });
      return;
    }
    if (req.method === 'POST' && route === '/tracking') {
      let body = '';
      req.on('data', chunk => {
        body += chunk;
        if (body.length > MAX_BODY) req.destroy();
      });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const loads = parsed.loads || [];
          if (!Array.isArray(loads)) throw new Error('loads must be a list');
          const watching = setTrackingWatch(loads);
          if (Array.isArray(parsed.candidateBills)) {
            fs.writeFileSync(TRACKING_BILLS_FILE, JSON.stringify(parsed.candidateBills.map(String).filter(bill => /^\d{5,}$/.test(bill)).slice(0, 30)));
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, watching }));
        } catch (error) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: error.message }));
        }
      });
      return;
    }
    if (req.method === 'POST' && route === '/assign') {
      let body = '';
      req.on('data', chunk => {
        body += chunk;
        if (body.length > MAX_BODY) req.destroy();
      });
      req.on('end', () => {
        try {
          const bookings = (JSON.parse(body || '{}').bookings) || [];
          if (!Array.isArray(bookings)) throw new Error('bookings must be a list');
          const queued = enqueueAssign(bookings);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          // postFirst: this bot waits for the posting of a load Book Load posts first (waitForPosting).
          res.end(JSON.stringify({ ok: true, received: bookings.length, queued, postFirst: true }));
        } catch (error) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: error.message }));
        }
      });
      return;
    }
    if (req.method === 'POST' && route === '/posting-maintenance') {
      const origin = req.headers.origin;
      if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Only the local TMS can update posting protection.' }));
        return;
      }
      let body = '';
      req.on('data', chunk => {
        body += chunk;
        if (body.length > MAX_BODY) req.destroy();
      });
      req.on('end', () => {
        try {
          const count = require('./posting-maintenance').saveSnapshot(JSON.parse(body || '{}').loads);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, protected: count }));
        } catch (error) {
          console.error('Posting protection update failed:', error.message);
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: error.message }));
        }
      });
      return;
    }
    // 🔒 Loads locked at their rate (bot/rate-locks.js, Daniel 2026-12-09): the TMS sends every key.
    if (req.method === 'POST' && route === '/rate-locks') {
      const origin = req.headers.origin;
      if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Only the local TMS can lock rates.' }));
        return;
      }
      let body = '';
      req.on('data', chunk => {
        body += chunk;
        if (body.length > MAX_BODY) req.destroy();
      });
      req.on('end', () => {
        try {
          const saved = require('./rate-locks').writeRateLocks(JSON.parse(body || '{}').keys);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, locked: saved }));
        } catch (error) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: error.message }));
        }
      });
      return;
    }
    if (req.method === 'POST' && route === '/unpost') {
      let body = '';
      req.on('data', chunk => {
        body += chunk;
        if (body.length > MAX_BODY) req.destroy();
      });
      req.on('end', () => {
        try {
          const postings = (JSON.parse(body || '{}').postings) || [];
          if (!Array.isArray(postings)) throw new Error('postings must be a list');
          const queued = enqueue(postings);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, received: postings.length, queued }));
        } catch (error) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: error.message }));
        }
      });
      return;
    }
    res.writeHead(404); res.end();
  });
  // Another bot window already serving this address is fine; just skip.
  server.on('error', () => { server = null; });
  // Bot computer (TMS_SERVE_LAN=1 in .env, Daniel 2026-12-04): the main computer's TMS reaches the
  // bots through its Windows port forward; the firewall only lets the home network in.
  try { require('./workspace').loadEnv(); } catch { /* no .env: this computer only */ }
  server.listen(PORT, process.env.TMS_SERVE_LAN === '1' ? '0.0.0.0' : '127.0.0.1');
  server.unref(); // never keeps the bot running by itself
}

function setStatus(state, message = '') {
  if (IS_RATES) {
    const rateState = state === 'logged-in' && /^(Rate-checking|Checking)/i.test(message) ? 'working' : state;
    // A status note that cannot be saved must never stop a rate check (it is written again in seconds).
    try {
      saveJsonFile(RATES_STATUS_FILE, { state: rateState, message, at: Date.now(), pid: process.pid });
    } catch (error) {
      console.error('Could not save the rate worker status (it is tried again shortly):', error.message);
    }
    return;
  }
  if (IS_REMOVAL) {
    saveJsonFile(REMOVAL_STATUS_FILE, { state, message, at: Date.now(), pid: process.pid });
    return;
  }
  if (IS_REFRESH) {
    try {
      saveJsonFile(REFRESH_STATUS_FILE, { state, message, at: Date.now(), pid: process.pid });
    } catch (error) {
      console.error('Could not save the refresh bot status (it is tried again shortly):', error.message);
    }
    return;
  }
  if (IS_HELPER) {
    // openBoard() etc. report "signing-in"/"logged-in": that is the helper's own light.
    try { saveJsonFile(HELPER_STATUS_FILE, {
      state, message, at: Date.now(), pid: process.pid, dedicatedRates: process.argv.includes('--dedicated-rates')
    }); } catch { /* next time */ }
    return;
  }
  start();
  if (status.state !== state || status.message !== message) status = { state, message, since: Date.now() };
}

function setProgress(next) {
  start();
  progress = next ? { uploaded: Number(next.uploaded) || 0, waiting: Number(next.waiting) || 0 } : null;
}

module.exports = {
  // True when this process opened the posting bot's status address (only upload.js does).
  servingStatus: () => Boolean(server),
  readRatesStatus, RATES_STATUS_FILE,
  readRemovalStatus, removalActive, REMOVAL_STATUS_FILE,
  readRefreshStatus, REFRESH_STATUS_FILE,
  readHelperStatus, helperActive, HELPER_STATUS_FILE, readResults,
  setStatus, setProgress, PORT, readQueue, writeQueue, enqueue, QUEUE_FILE,
  readAssignQueue, dueAssignQueue, writeAssignQueue, enqueueAssign, reportAssignResult, ASSIGN_QUEUE_FILE,
  readTrackingWatch, setTrackingWatch, reportTrackingResults, TRACKING_WATCH_FILE, readTrackingBills,
  readDuplicateBills, reportDuplicateBills,
  readMercuryGateQueue, writeMercuryGateQueue, enqueueMercuryGate, reportMercuryGateResult,
  reportRateRaise, reportLandstarMiles, reportErrorDraft, reportRemovalResults, readRemovalResults, REMOVAL_RESULTS_FILE
};
