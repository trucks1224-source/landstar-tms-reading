// Removes Landstar postings for loads that dropped off a customer's list.
//
// When a customer's list is imported into the TMS (every customer, Nolan included),
// loads that were posted to Landstar and are no longer
// on the list are sent here (status-server.js -> unpost-queue.json). Landstar postings
// carry no customer load number, so a posting is matched on everything the TMS
// exported: origin ZIP, destination ZIP, pickup end, delivery end and weight. Only
// bulk-uploaded postings (SourceSystemID PORTAL) under your own posting codes are
// removed. A request with no matching posting (already gone, or never posted) is
// retried a few times and then dropped.

const path = require('path');
const fs = require('fs');
const zipcodes = require('zipcodes');
const { openBoard, OWN_POSTING_CODES } = require('./rate-check');
const { listPostings, cancelPostings, STATES } = require('./dedupe');
const { readQueue, writeQueue, setStatus, QUEUE_FILE, reportRemovalResults } = require('./status-server');

const MAX_ATTEMPTS = 3;
// Between tries (Daniel 2026-12-16, "make my removal bot smarter and faster"): a load with no posting on the board is looked for
// again in 5 minutes (a fresh upload can take that long to show), one Landstar would not cancel in 1 minute. Until 12/16 the
// next try came 10 seconds later: 3 board reads and sign-ins in 30 seconds for loads that were already off Landstar.
const MISSING_RETRY_MS = 5 * 60 * 1000;
const STILL_POSTED_RETRY_MS = 60 * 1000;
// The queued loads whose turn it is now.
const dueQueue = (queue, now = Date.now()) => (queue || []).filter(item => !(Number(item.retryAt) > now));
// Up to this many queued loads get a log line each; a longer list is summed up in one line.
const LIST_EACH_UP_TO = 25;

// Both workers can reach this queue during a handover. Only one may cancel postings.
function claimUnpostQueue() {
  const file = `${QUEUE_FILE}.lock`;
  try {
    fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    let owner;
    try { owner = Number(fs.readFileSync(file, 'utf8')); } catch (readError) {
      if (readError.code === 'ENOENT') return null;
      throw readError;
    }
    if (!Number.isInteger(owner) || owner <= 0) throw new Error('Invalid removal queue lock; check the worker before clearing it.');
    try { process.kill(owner, 0); } catch (processError) {
      if (processError.code !== 'ESRCH') throw processError;
      fs.unlinkSync(file);
    }
    return null;
  }
  return () => fs.unlinkSync(file);
}

const clean = value => String(value ?? '').trim().toUpperCase();

// Board postings that are the exported posting described by `request`.
function findMatchingPostings(boardPostings, request, ownCodes = OWN_POSTING_CODES) {
  const want = request || {};
  const codes = new Set(ownCodes.map(clean));
  return boardPostings.filter(load =>
    clean(load.SourceSystemID) === 'PORTAL'
    && codes.has(clean(load.Agency))
    && clean(load.OriginZipCode) === clean(want.originZip)
    && clean(load.DestinationZipCode) === clean(want.destZip)
    && String(load.PickupThruDateForDisplay || '').trim() === String(want.pickupThru || '').trim()
    && (!want.deliveryThru || String(load.DeliveryThruDateForDisplay || '').trim() === String(want.deliveryThru).trim())
    && (!want.weight || Number(load.Weight) === Number(want.weight)));
}

// Origin states to search: the states of the queued loads' origin ZIPs (all states if any is unknown).
function statesFor(queue) {
  const states = new Set();
  for (const item of queue) {
    const state = zipcodes.lookup(String(item.posting.originZip || '').slice(0, 5))?.state;
    // Canadian postal codes come back with full province names; search everywhere then.
    if (!state || !STATES.includes(state)) return STATES;
    states.add(state);
  }
  return [...states];
}

// Removes the Landstar postings for every queued request it can match; returns how many were removed.
async function processUnpostQueue(context, { log = console.log } = {}) {
  const release = claimUnpostQueue();
  if (!release) return 0;
  try {
    return await processClaimedQueue(context, { log });
  } finally {
    release();
  }
}

async function processClaimedQueue(context, { log }) {
  const queue = dueQueue(readQueue());
  if (!queue.length) return 0;
  setStatus('logged-in', `Removing ${queue.length} dropped load(s) from Landstar`);
  log(`Removing ${queue.length} load(s) that are no longer on the customer list from Landstar...`);

  // The board, read with the window on the board. One more try when the page reloads under the read
  // (12/15: "Execution context was destroyed" ended 23 passes in a day, each started over from nothing).
  let boardPage = null;
  // The first read reuses the board when the window was on it in the last 5 minutes (no sign-in again); the check after the
  // removals always loads it fresh.
  let fresh = false;
  const readBoard = async () => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        boardPage = await openBoard(context, log, { reuse: !fresh && attempt === 1 });
        fresh = true;
        return await listPostings(boardPage, OWN_POSTING_CODES, log, statesFor(queue));
      } catch (error) {
        if (attempt >= 2 || !/context was destroyed|navigation|could not be read/i.test(String(error?.message))) throw error;
        log('  The Landstar page reloaded while the board was being read; reading it once more...');
      }
    }
  };
  const boardPostings = await readBoard();

  const loadIds = new Set();
  // Postings the TMS confirmed as its own export of the load: same Landstar # AND the same details.
  // They may go even when the bot's upload record missed them (2026-12-05: four covered REEFER
  // loads uploaded 12/03, before the bot computer move, were refused as "posted by hand" 507 times).
  const trustedIds = new Set();
  const outcome = new Map(); // customer|loadId -> 'matched' | 'missing'
  for (const item of queue) {
    const matches = findMatchingPostings(boardPostings, item.posting);
    matches.forEach(load => loadIds.add(load.LoadId));
    const trusted = item.landstarLoadId && matches.find(load => String(load.LoadId) === String(item.landstarLoadId));
    if (trusted) trustedIds.add(String(trusted.LoadId));
    outcome.set(`${item.customer}|${item.loadId}`, matches.length ? 'matched' : 'missing');
    // A long list (a new big list drops hundreds of loads) is said in one line below, not 800.
    if (queue.length <= LIST_EACH_UP_TO) log(`  ${item.customer} #${item.loadId}: ${matches.length ? `${matches.length} posting(s) found` : 'no posting found'}`);
  }
  if (queue.length > LIST_EACH_UP_TO) {
    const missing = [...outcome.values()].filter(state => state === 'missing').length;
    log(`  ${loadIds.size} posting(s) found for ${queue.length - missing} load(s); ${missing} load(s) have no posting on the board.`);
  }

  // One posting per request (Landstar can accept a batch without actually removing its postings), but the
  // portal is opened ONCE for all of them. Until 12/15 it was opened again for every posting, about 6
  // seconds each: the 849 postings a new big list dropped took over an hour, and meanwhile nothing else
  // the removal bot does ran (covered loads, stuck drafts, the board reading for the TMS).
  // A removal that stops early (Landstar down) still gets the check below, so what did go is taken off the
  // list instead of being looked for again on the next passes.
  let cancelError = null;
  if (loadIds.size) {
    try {
      await cancelPostings(boardPage, [...loadIds], log, { trustedIds, batchSize: 1 });
    } catch (error) {
      cancelError = error;
      log(`  ! The removal stopped early: ${error.message}`);
    }
  }
  // The cancel step leaves the window on the portal: readBoard goes back to the board for the check.
  const stillPosted = loadIds.size ? await readBoard() : [];
  const remainingIds = new Set(stillPosted.map(load => String(load.LoadId)));
  const removed = [...loadIds].filter(id => !remainingIds.has(String(id))).length;
  for (const item of queue) {
    const key = `${item.customer}|${item.loadId}`;
    if (outcome.get(key) === 'matched' && findMatchingPostings(stillPosted, item.posting).length) {
      outcome.set(key, 'retry');
    }
  }

  // Re-read: the TMS may have added more while this ran.
  const report = [];
  const now = Date.now();
  const remaining = readQueue().flatMap(item => {
    const result = outcome.get(`${item.customer}|${item.loadId}`);
    const done = state => report.push({ customer: item.customer, loadId: String(item.loadId), state });
    if (result === 'matched') {
      done('removed');
      return [];
    }
    if (result === 'missing' || result === 'retry') {
      const attempts = (item.attempts || 0) + 1;
      if (attempts >= MAX_ATTEMPTS) {
        if (result === 'missing') {
          log(`  ${item.customer} #${item.loadId}: still no posting after ${attempts} tries; dropped from the queue.`);
          done('gone');
        } else {
          // Posted by hand (the bot never removes those) or Landstar would not cancel it.
          log(`  ${item.customer} #${item.loadId}: still on Landstar after ${attempts} tries; dropped from the queue. Remove it by hand.`);
          done('failed');
        }
        return [];
      }
      return [{ ...item, attempts, retryAt: now + (result === 'missing' ? MISSING_RETRY_MS : STILL_POSTED_RETRY_MS) }];
    }
    return [item];
  });
  writeQueue(remaining);
  reportRemovalResults(report);
  log(`  Removed ${removed} Landstar posting(s).${remaining.length ? ` ${remaining.length} will be retried.` : ''}`);
  if (cancelError) throw cancelError;
  if ([...outcome.values()].includes('retry')) {
    throw new Error('Some queued postings are still on Landstar after cancellation; retained for retry. Check agency permissions and protected loads.');
  }
  return removed;
}

module.exports = { processUnpostQueue, findMatchingPostings, statesFor, claimUnpostQueue, dueQueue, MISSING_RETRY_MS };

if (require.main === module) {
  const { chromium } = require('playwright');
  (async () => {
    const context = await chromium.launchPersistentContext(path.join(__dirname, 'browser-profile'), { headless: false, viewport: null });
    try {
      await processUnpostQueue(context);
    } finally {
      await context.close();
    }
  })().catch(error => { console.error('Removing dropped loads failed:', error.message); process.exit(1); });
}
