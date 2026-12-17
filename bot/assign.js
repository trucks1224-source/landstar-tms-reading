// Assigns capacity on Landstar for loads booked in the TMS.
//
// When a load is booked in the TMS, its truck number and exported posting details come
// here (status-server.js -> assign-queue.json). The bot finds the load's posting on the
// board (same match as unpost.js: ZIPs, pickup end, delivery end, weight), opens Landstar's
// Assign Capacity page for it, picks BCO, searches the tractor number, selects a BCO
// with exactly that tractor number and clicks Assign. It uses Landstar's own form, so all of
// Landstar's checks still apply: if Landstar shows a warning or says the truck can't be
// assigned, the bot stops there (nothing is confirmed) and reports it to the TMS.
//
//   node assign.js     <- process the queue once by hand (stop the bot first)

const path = require('path');
const fs = require('fs');
const { createHash } = require('crypto');
const { openBoard, OWN_POSTING_CODES } = require('./rate-check');
const { listPostings, cancelPostings } = require('./dedupe');
const { findMatchingPostings, statesFor } = require('./unpost');
const { isBotPosting, uploadedSignatures } = require('./bot-postings');
const { readAssignQueue, dueAssignQueue, writeAssignQueue, reportAssignResult, setStatus, ASSIGN_QUEUE_FILE, readResults } = require('./status-server');

// The lock is taken over when its worker is gone, or when it is older than STALE_LOCK_MS (Windows
// reuses process numbers, so a lock left by a closed bot can name a running program - 12/09: Book
// Load stopped assigning after the bots were restarted). Taking over is safe even after an Assign
// attempt: every load that reached the Assign click has a reservation (reserveAssignment), so it is
// refused as "already attempted" and never assigned twice.
const STALE_LOCK_MS = 15 * 60 * 1000;
const lockFile = () => `${ASSIGN_QUEUE_FILE}.lock`;

function claimAssignQueue() {
  const file = lockFile();
  try {
    fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const owner = Number(fs.readFileSync(file, 'utf8'));
    let alive = Number.isInteger(owner) && owner > 0;
    if (alive) {
      try { process.kill(owner, 0); } catch (processError) {
        if (processError.code !== 'ESRCH') throw processError;
        alive = false;
      }
    }
    const stale = Date.now() - fs.statSync(file).mtimeMs > STALE_LOCK_MS;
    if (alive && !stale) return null;
    if (attemptedSince(fs.statSync(file).mtimeMs)) {
      console.log('  ! The last assign worker stopped during an Assign: that load is reserved and will not be assigned again; check its freight bill.');
    }
    fs.unlinkSync(file);
    return claimAssignQueue();
  }
  return () => { try { fs.unlinkSync(file); } catch { /* already gone */ } };
}

// Keeps a working lock fresh (a long queue is not taken for a stale lock).
function touchAssignLock() {
  try { const now = new Date(); fs.utimesSync(lockFile(), now, now); } catch { /* no lock */ }
}

// True when an assignment reservation was written at or after `sinceMs` (a 2 s margin
// covers coarse file timestamps).
function attemptedSince(sinceMs) {
  const directory = `${ASSIGN_QUEUE_FILE}.attempts`;
  let names = [];
  try { names = fs.readdirSync(directory); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  return names.some(name => fs.statSync(path.join(directory, name)).mtimeMs >= sinceMs - 2000);
}

// One more Assign on the SAME Landstar load, only once ever (Daniel 2026-12-08: Ivan's truck 570736
// on #193253442 got a 504 and stayed unassigned). Used only when Landstar still lists that very load
// as Available after an unconfirmed click, so the truck cannot end up on another copy of it.
function reserveSecondTry(landstarLoadId) {
  if (!/^\d+$/.test(String(landstarLoadId))) return false;
  const directory = `${ASSIGN_QUEUE_FILE}.attempts`;
  fs.mkdirSync(directory, { recursive: true });
  try {
    fs.writeFileSync(path.join(directory, `${landstarLoadId}.second-try.json`), JSON.stringify({ landstarLoadId, at: new Date().toISOString() }), { flag: 'wx' });
    return true;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    return false;
  }
}

// Never clear automatically: a timeout or crash after Assign may still create a freight bill.
function reserveAssignment(landstarLoadId, truck, loadId) {
  if (!/^\d+$/.test(String(landstarLoadId))) throw new Error('Invalid Landstar posting number.');
  const directory = `${ASSIGN_QUEUE_FILE}.attempts`;
  fs.mkdirSync(directory, { recursive: true });
  try {
    const record = JSON.stringify({ landstarLoadId, truck, loadId, at: new Date().toISOString() });
    if (loadId) {
      const key = createHash('sha256').update(String(loadId).trim()).digest('hex');
      fs.writeFileSync(path.join(directory, `order-${key}.json`), record, { flag: 'wx' });
    }
    fs.writeFileSync(path.join(directory, `${landstarLoadId}.json`), record, { flag: 'wx' });
    return true;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    return false;
  }
}

// Why an assignment was refused as already attempted, in words Daniel can act on (12/14: he deleted two
// freight bills and booked 24996487 again; the bot refused with "already attempted ... #194515199", the new
// posting it had never touched, and he could not tell whether anything had been assigned). The earlier
// attempt is named with its time and posting; this time nothing was clicked. The rule itself stays: an order
// the bot tried once is never tried again by itself, because that try may have made a freight bill.
const orderRecordName = loadId => `order-${createHash('sha256').update(String(loadId).trim()).digest('hex')}.json`;
function earlierAttempt(landstarLoadId, loadId) {
  const directory = `${ASSIGN_QUEUE_FILE}.attempts`;
  const read = name => { try { return JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8')); } catch { return null; } };
  return (loadId ? read(orderRecordName(loadId)) : null) || read(`${landstarLoadId}.json`);
}

// The order's first try worked (12/17): noted on its attempt record, so a later refusal can tell a duplicate posting.
function markAssignmentOk(landstarLoadId, loadId) {
  const directory = `${ASSIGN_QUEUE_FILE}.attempts`;
  [loadId ? orderRecordName(loadId) : null, `${landstarLoadId}.json`].filter(Boolean).forEach(name => {
    const file = path.join(directory, name);
    try {
      const record = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (String(record.landstarLoadId) === String(landstarLoadId)) fs.writeFileSync(file, JSON.stringify({ ...record, ok: true }));
    } catch { /* no record: nothing to note */ }
  });
}

// A refused order whose first try ASSIGNED the truck on another posting (12/17: RXO 25021572 was assigned on
// #195025043; its booking was lost and booking it again posted #195040579, an open copy of a covered load).
// -> { kept, duplicate } or null. Older records carry no ok flag: the bot's reported results are asked instead.
function duplicatePostingFor(landstarLoadId, loadId) {
  const earlier = earlierAttempt(landstarLoadId, loadId);
  if (!earlier || !earlier.landstarLoadId || String(earlier.landstarLoadId) === String(landstarLoadId)) return null;
  let assigned = earlier.ok === true;
  if (!assigned) {
    try {
      assigned = (readResults().assign || []).some(result => result.ok && String(result.landstarLoadId) === String(earlier.landstarLoadId)
        && (!loadId || String(result.loadId) === String(loadId)));
    } catch { assigned = false; }
  }
  return assigned ? { kept: String(earlier.landstarLoadId), duplicate: String(landstarLoadId) } : null;
}

function alreadyAttemptedMessage(landstarLoadId, truck, loadId) {
  const earlier = earlierAttempt(landstarLoadId, loadId);
  const when = earlier?.at ? new Date(earlier.at).toLocaleString('en-US', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  const other = earlier && String(earlier.landstarLoadId) !== String(landstarLoadId);
  const tried = earlier ? `The bot already tried this order${when ? ` on ${when}` : ''}${other ? ` on Landstar load #${earlier.landstarLoadId}` : ''}, so it did NOT click Assign on #${landstarLoadId} now.` : `An assignment was already attempted for Landstar load #${landstarLoadId}; nothing was clicked now.`;
  return `${tried} If that earlier freight bill still exists, leave it. If you deleted it, assign ${/^MC /.test(String(truck)) ? truck : `truck ${truck}`} by hand on #${landstarLoadId}, once.`;
}

// Landstar's notice "The load board cannot be filtered by duplicate loads or locked-in rates at this time.
// OKAY" (Daniel 2026-12-11: it sits on the portal while the bot works there). Closed so it never covers
// a button the bot clicks.
async function closeLandstarNotice(page) {
  const okay = page.locator('button:has-text("OKAY"), button:has-text("Okay")').first();
  if (await okay.isVisible({ timeout: 1500 }).catch(() => false)) await okay.click().catch(() => {});
}

const ASSIGN_URL = (loadId, scac = 'LRGR') => `https://portal.landstaronline.com/agent/assign-capacity/PORTAL/${loadId}/${scac}`;
const MAX_ATTEMPTS = 3;
// Landstar dialogs that need a person: not qualified, or tractor/trailer warnings.
const STOP_DIALOGS = 'agent-assign-capacity-disqualified-dlg, agent-tractor-assign-warning-dialog, agent-trailer-assign-warning-dialog';

const postedAt = load => Number(String(load.OrderDate || '').match(/-?\d+/)?.[0] || 0);

// A booked load with no posting on the board (Daniel 2026-12-10: "Make Book Load post the load first
// when it isn't on Landstar"; load 45 was booked 12/10 after its posting had left the board):
//   waitForPosting - the TMS just sent the load to Landstar: keep looking for POSTING_WAIT_MS;
//   askToPost      - tell the TMS at once (notPosted), so it posts the load and books it again;
//   otherwise      - as before: three looks, then "assign it by hand".
// similar: postings with the load's ZIPs, times and weight that the bot did not upload (posted by hand
// on Landstar). With one of those the load is never posted again: Daniel assigns it by hand.
const POSTING_WAIT_MS = 30 * 60 * 1000;
const POSTING_LOOK_EVERY_MS = 20 * 1000;
function judgeMissingPosting(item, similar = 0, now = Date.now()) {
  if (item.waitForPosting) {
    const since = Number(item.queuedAt) || 0;
    if (since && now - since < POSTING_WAIT_MS) return { wait: true, nextTryAt: now + POSTING_LOOK_EVERY_MS };
    return { ok: false, retry: false, message: `it was sent to Landstar, but its posting did not show on the board in ${POSTING_WAIT_MS / 60000} minutes` };
  }
  if (item.askToPost && !similar) return { ok: false, retry: false, notPosted: true, message: 'it is not posted on Landstar' };
  return { ok: false, retry: true, message: item.recoverPosting
    ? 'no matching bot-uploaded posting was verified using ZIPs, pickup/delivery times and weight'
    : 'its Landstar posting was not found on the board' };
}

// The newest posting of the load (older copies are removed after the assignment).
function pickPosting(matches) {
  return [...matches].sort((a, b) => postedAt(b) - postedAt(a) || Number(b.LoadId) - Number(a.LoadId))[0] || null;
}

// The BCO search's options look like "420371 - LDWY / Rocway Xpress LLC": only an option
// whose tractor number is exactly the truck counts.
function isTractorOption(optionText, truck) {
  const first = String(optionText || '').trim().split(/\s*\n\s*|\s{2,}/)[0];
  const number = first.split(/\s+-\s+/)[0].trim();
  return number.replace(/^0+/, '') === String(truck || '').trim().replace(/^0+/, '');
}

function findTractorOption(texts, truck) {
  return texts.findIndex(text => isTractorOption(text, truck));
}

const clean = text => String(text || '').replace(/\s+/g, ' ').trim();

// After an Assign click Landstar did not confirm: read the posting's portal record and decide.
// Never clicks anything. Returns { state: 'assigned' | 'probably' | 'available' | 'unknown', detail }.
//  - 'assigned': the record names this tractor in an assignment/capacity field
//  - 'probably': the record is gone (404) or its status is no longer Available
//  - 'available': the record still says Available (Landstar did not take it)
function judgeAssignCheck(check, truck) {
  if (!check) return { state: 'unknown', detail: 'no answer from Landstar' };
  if (check.httpStatus === 404 || check.httpStatus === 410) return { state: 'probably', detail: 'the posting is no longer on the board' };
  if (check.httpStatus >= 400 || !check.httpStatus) return { state: 'unknown', detail: 'Landstar returned HTTP ' + check.httpStatus };
  let record;
  try { record = JSON.parse(check.body); } catch { return { state: 'unknown', detail: 'unreadable answer from Landstar' }; }
  const want = String(truck || '').trim().replace(/^0+/, '');
  const statuses = [];
  let tractorFound = false;
  (function walk(value, key) {
    if (Array.isArray(value)) return value.forEach(item => walk(item, key));
    if (value && typeof value === 'object') return Object.entries(value).forEach(([k, v]) => walk(v, k));
    if (typeof value !== 'string' && typeof value !== 'number') return;
    const text = String(value).trim();
    if (/status/i.test(key || '') && typeof value === 'string' && text) statuses.push(text);
    if (want && /tractor|bco|truck/i.test(key || '') && text.split(/[\s\-\/]+/)[0].replace(/^0+/, '') === want) tractorFound = true;
  })(record, '');
  if (tractorFound) return { state: 'assigned', detail: 'Landstar lists tractor ' + truck + ' on it' };
  // Right after our own Assign click, "Promoted" is Landstar's status for a load that took the
  // capacity (Daniel 2026-12-02: #191720927 and #191422104 showed "Promoted" and their freight
  // bills came in, but the TMS told him NOT assigned). Its record no longer names the tractor.
  if (statuses.some(s => /^promoted$/i.test(s))) return { state: 'assigned', detail: 'Landstar shows it "Promoted" (the truck took it)' };
  if (statuses.some(s => /^avail/i.test(s))) return { state: 'available', detail: 'Landstar still lists it as Available' };
  // "Active" is a posting still live on the board, not a promoted one (Daniel 2026-12-11: #24972030,
  // Landstar #194017365, truck 581311 "was probably assigned ... status Active" but never promoted).
  if (statuses.some(s => /^active$/i.test(s))) return { state: 'available', detail: 'Landstar still lists it as Active (on the board, not promoted)' };
  if (statuses.length) return { state: 'probably', detail: 'its Landstar status is now "' + statuses[0] + '"' };
  return { state: 'unknown', detail: 'no status in the Landstar record' };
}

// Reads the posting's portal record from the (signed-in) assign page and saves it to logs/.
async function readPostingRecord(page, landstarLoadId) {
  const check = await page.evaluate(async id => {
    let token = null;
    for (const store of [sessionStorage, localStorage]) {
      for (let i = 0; i < store.length; i += 1) {
        const key = store.key(i);
        if (/oidc\.user/i.test(key)) { try { token = JSON.parse(store.getItem(key)).access_token || token; } catch { /* next */ } }
      }
    }
    if (!token) return null;
    const r = await fetch('/loadboards/v1/availableLoad/agent/PORTAL/' + id, { headers: { Authorization: 'Bearer ' + token } });
    return { httpStatus: r.status, body: await r.text() };
  }, String(landstarLoadId)).catch(() => null);
  try {
    fs.mkdirSync(path.join(__dirname, 'logs'), { recursive: true });
    fs.writeFileSync(path.join(__dirname, 'logs', 'assign-check-' + landstarLoadId + '.json'), JSON.stringify(check, null, 1));
  } catch { /* the check still counts */ }
  return check;
}

// Turns an unconfirmed Assign into a result after checking Landstar. It never clicks: when Landstar
// still lists the load as Available the result asks the caller for its one extra try (tryAgainOnce).
// While Landstar cannot answer (504s on a slow day) it looks again for about 5 minutes
// (Daniel 2026-12-08: the single check 20 seconds after the click also got a 504).
const UNCONFIRMED_CHECK_WAITS = [20000, 60000, 60000, 90000, 90000];
async function checkUnconfirmedAssign(page, landstarLoadId, truck, choice, log, fallbackMessage, waits = UNCONFIRMED_CHECK_WAITS) {
  let verdict = { state: 'unknown', detail: 'not checked' };
  const list = [].concat(waits);
  for (let index = 0; index < list.length; index += 1) {
    await page.waitForTimeout(list[index]).catch(() => {});
    verdict = judgeAssignCheck(await readPostingRecord(page, landstarLoadId), truck);
    log('  Assign not confirmed by Landstar; checked load #' + landstarLoadId + ': ' + verdict.detail);
    // "Still Active" right after the click is not proof that nothing happened (Daniel 2026-12-14, "it should
    // not have created two freight bills": at 6:52 PM Landstar still listed #194473980 as Active 90 seconds
    // after the click, the truck was assigned again, and both assignments made a freight bill). The board can
    // be a few minutes behind, so it is looked at again until the last check; only then does "still Active"
    // count and allow the one extra try.
    if (verdict.state === 'available' && index < list.length - 1) continue;
    if (verdict.state !== 'unknown') break;
  }
  if (verdict.state === 'assigned') {
    return { ok: true, message: 'Assigned ' + (choice || 'truck ' + truck) + ' to Landstar load #' + landstarLoadId + ' (confirmed on the board: ' + verdict.detail + ')' };
  }
  if (verdict.state === 'probably') {
    return { ok: false, retry: false, unconfirmed: true, message: 'Truck ' + truck + ' was probably assigned to Landstar load #' + landstarLoadId + ': ' + verdict.detail + '. Check its freight bill; do not assign it again' };
  }
  if (verdict.state === 'available') {
    return { ok: false, retry: false, unconfirmed: true, tryAgainOnce: true, message: 'Landstar did not take the assignment of truck ' + truck + ' to load #' + landstarLoadId + ' (' + verdict.detail + '). Check that load on Landstar, then assign it by hand' };
  }
  return { ok: false, retry: false, unconfirmed: true, message: fallbackMessage + ' (' + verdict.detail + ')' };
}

// Fills Landstar's Assign Capacity form for one posting. Returns { ok, message, retry }. When the
// click was not confirmed and Landstar still lists that same load as Available, it tries once more.
async function assignOnLandstar(context, landstarLoadId, truck, log, loadId, { assignOnce = assignOnLandstarOnce, secondTry = reserveSecondTry } = {}) {
  const first = await assignOnce(context, landstarLoadId, truck, log, loadId);
  if (!first.tryAgainOnce) return first;
  if (!secondTry(landstarLoadId)) {
    const { tryAgainOnce, ...result } = first;
    return result;
  }
  log(`  Landstar still lists load #${landstarLoadId} as Available: trying the assignment of truck ${truck} once more.`);
  const second = await assignOnce(context, landstarLoadId, truck, log, loadId, { secondTry: true });
  const { tryAgainOnce, ...result } = second;
  if (tryAgainOnce) result.message += ' (tried twice)';
  return result;
}

async function assignOnLandstarOnce(context, landstarLoadId, truck, log, loadId, { secondTry = false } = {}) {
  const page = await context.newPage();
  // Once Assign is clicked, Landstar may have assigned the truck even if it never confirms:
  // from then on the bot never retries (a retry would assign the truck to another copy of the
  // same load - this happened on 11/06 and put one driver on three copies).
  let clicked = false;
  try {
    await page.goto(ASSIGN_URL(landstarLoadId), { waitUntil: 'domcontentloaded' });
    await closeLandstarNotice(page);
    const search = page.locator('agent-tractor-typeahead input, input[placeholder*="Tractor Number"]').first();
    const formShown = await search.waitFor({ state: 'visible', timeout: 60000 }).then(() => true, () => false);
    if (!formShown) {
      // Daniel 2026-12-02: #191929275 and #191931903 opened a blank Assign page because Landstar's
      // own server errors on those postings (HTTP 500); "locator.waitFor: Timeout" told him nothing.
      const record = await readPostingRecord(page, landstarLoadId);
      if (record?.httpStatus >= 500) {
        return { ok: false, retry: false, message: `Landstar's system has an error on its load #${landstarLoadId} (HTTP ${record.httpStatus}), so its Assign Capacity page is blank. Assign truck ${truck} by hand if Landstar lets you, or call Landstar about that load` };
      }
      return { ok: false, retry: true, message: `Landstar's Assign Capacity page for load #${landstarLoadId} did not open (${record ? 'HTTP ' + record.httpStatus : 'sign-in not finished'})` };
    }
    // BCO is the first capacity type (and the default).
    const bco = page.locator('input[formcontrolname="capacityType"]').first();
    if (!(await bco.isChecked().catch(() => false))) await bco.check();
    await search.click();
    await search.fill('');
    const searched = page.waitForResponse(r => /\/bco-search/.test(r.url()) && r.request().method() === 'POST', { timeout: 30000 }).catch(() => null);
    await search.pressSequentially(String(truck), { delay: 80 });
    await searched;
    const options = page.locator('[role="option"]');
    await options.first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
    const texts = await options.allInnerTexts();
    const index = findTractorOption(texts, truck);
    if (index < 0) {
      return { ok: false, retry: false, message: `no BCO found with tractor ${truck}` };
    }
    const choice = clean(texts[index]);
    await options.nth(index).click();
    const assign = page.locator('button.agp-assgn-cap-assign');
    await page.waitForFunction(() => {
      const button = document.querySelector('button.agp-assgn-cap-assign');
      return button && !button.disabled;
    }, null, { timeout: 15000 });

    // The extra try was reserved by assignOnLandstar (reserveSecondTry); the first try reserves here.
    if (!secondTry && !reserveAssignment(landstarLoadId, truck, loadId)) {
      return { ok: false, retry: false, unconfirmed: true, refused: true, message: alreadyAttemptedMessage(landstarLoadId, truck, loadId), ...(duplicatePostingFor(landstarLoadId, loadId) ? { duplicatePosting: duplicatePostingFor(landstarLoadId, loadId) } : {}) };
    }
    const assigned = page.waitForResponse(r => /assign-capacity(\?|$)/.test(r.url()) && r.request().method() === 'POST', { timeout: 45000 })
      .then(r => ({ kind: 'response', status: r.status(), body: r.text().catch(() => '') }));
    const stopped = page.locator(STOP_DIALOGS).first().waitFor({ state: 'visible', timeout: 45000 })
      .then(() => ({ kind: 'dialog' }));
    clicked = true;
    await assign.click();
    const outcome = await Promise.race([assigned, stopped]).catch(error => ({ kind: 'timeout', error }));

    if (outcome.kind === 'dialog') {
      const text = clean(await page.locator(STOP_DIALOGS).first().innerText().catch(() => ''));
      return { ok: false, retry: false, message: `Landstar stopped the assignment: ${text.slice(0, 300) || 'warning dialog'}` };
    }
    if (outcome.kind !== 'response') {
      return await checkUnconfirmedAssign(page, landstarLoadId, truck, choice, log,
        `Landstar did not confirm the assignment of truck ${truck} to load #${landstarLoadId}. It may have gone through: check that load on Landstar before assigning it again`);
    }
    // 502/503/504: Landstar's gateway gave up waiting; the assignment may still have gone through.
    if ([502, 503, 504].includes(outcome.status)) {
      return await checkUnconfirmedAssign(page, landstarLoadId, truck, choice, log,
        `Landstar did not confirm the assignment of truck ${truck} to load #${landstarLoadId} (HTTP ${outcome.status}). It may have gone through: check that load on Landstar before assigning it again`);
    }
    if (outcome.status >= 400) {
      const body = clean(await outcome.body);
      return { ok: false, retry: false, message: `Landstar refused the assignment (HTTP ${outcome.status}): ${body.slice(0, 300)}` };
    }
    await page.waitForTimeout(3000);
    log(`  Assigned ${choice} to Landstar load #${landstarLoadId}`);
    return { ok: true, message: `Assigned ${choice} to Landstar load #${landstarLoadId}` };
  } catch (error) {
    if (clicked) {
      return await checkUnconfirmedAssign(page, landstarLoadId, truck, '', log,
        `Something went wrong after clicking Assign for truck ${truck} on load #${landstarLoadId} (${error.message}). Check that load on Landstar before assigning it again`)
        .catch(() => ({ ok: false, retry: false, unconfirmed: true, message: `Something went wrong after clicking Assign for truck ${truck} on load #${landstarLoadId} (${error.message}). Check that load on Landstar before assigning it again` }));
    }
    return { ok: false, retry: true, message: error.message };
  } finally {
    await page.close().catch(() => {});
  }
}

// Approved carrier (AMERI 18347- ATZ, Daniel 2026-11-25): Capacity type Carrier, "Find a Carrier"
// searched by the MC number. Landstar's results show the carrier's code, city and name, not the MC
// ("CP*6022 - Toast, NC / Dude Smith Trucking LLC - Qualified"), so the bot only picks a result when
// the search returns exactly one carrier and it is Qualified. Carrier Mode stays TL; Pay Capacity
// (optional) is left blank.
// Several carriers for one MC (Daniel 2026-12-10, MC 318168: "Ferando Trucking & Produce -
// Disqualified | Habeck Trucking Inc - Qualified"; "It should match the MC number to the name"): the one
// whose name is the carrier name on the load. Names are compared by their words, without LLC / Inc /
// Trucking and the like.
const NAME_FILLER = new Set(['llc', 'inc', 'incorporated', 'co', 'corp', 'corporation', 'company', 'ltd', 'the', 'and',
  'trucking', 'truck', 'transport', 'transportation', 'logistics', 'freight', 'carriers', 'carrier', 'express', 'services', 'service', 'lines', 'group']);
const nameWords = text => String(text || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').split(' ')
  .filter(word => word && !NAME_FILLER.has(word));
function carrierNameFits(option, name) {
  const wanted = nameWords(name);
  if (!wanted.length) return false;
  // The option's name part: after the "CP*1790 - Belle Fourche, SD" line, before " - Qualified".
  const lines = String(option || '').split(/\n+/).map(line => line.trim()).filter(Boolean);
  const namePart = (lines.length > 1 ? lines.slice(1).join(' ') : lines[0] || '').replace(/-\s*(not\s*|un|dis)?-?qualified\b.*$/i, '');
  const have = new Set(nameWords(namePart));
  return wanted.every(word => have.has(word));
}
const isQualified = text => /\bqualified\b/i.test(text) && !/\b(not|un|dis)\s*-?qualified\b/i.test(text);
function pickCarrierOption(texts, carrierName = '') {
  const options = texts.map(clean).filter(Boolean);
  if (options.length === 0) return { index: -1, reason: 'no carrier found' };
  let index = 0;
  if (options.length > 1) {
    const named = String(carrierName || '').trim()
      ? options.map((text, at) => (carrierNameFits(texts[at], carrierName) ? at : -1)).filter(at => at >= 0) : [];
    if (named.length !== 1) {
      const why = !String(carrierName || '').trim() ? 'no carrier name on the load to tell them apart'
        : named.length ? `${named.length} of them are named ${carrierName}` : `none is named ${carrierName}`;
      return { index: -1, reason: `${options.length} carriers matched (${options.slice(0, 3).join(' | ')}); ${why}; assign it by hand` };
    }
    index = named[0];
  }
  if (!isQualified(options[index])) {
    return { index: -1, reason: `the carrier is not Qualified on Landstar (${options[index]})` };
  }
  return { index, reason: '' };
}

async function assignCarrierOnLandstar(context, landstarLoadId, mc, log, loadId, carrierName = '', carrierPay = 0) {
  // The carrier is paid its own amount (Daniel 12/17: "they don't get the same pay that I have on the load ... and they don't get
  // fuel"): typed into Landstar's "Pay Capacity". Without it nothing is opened or clicked.
  const pay = Math.round(Number(carrierPay) * 100) / 100;
  if (!(pay > 0)) return { ok: false, retry: false, message: `MC ${mc}: no carrier pay on the load. Type what you booked the carrier at in the TMS (Carrier pay $) and book it again, or assign it by hand. Nothing was clicked` };
  const page = await context.newPage();
  const label = `carrier MC ${mc}`;
  let clicked = false;
  try {
    await page.goto(ASSIGN_URL(landstarLoadId), { waitUntil: 'domcontentloaded' });
    await closeLandstarNotice(page);
    const radios = page.locator('input[formcontrolname="capacityType"]');
    await radios.first().waitFor({ state: 'attached', timeout: 60000 });
    // Carrier is the second capacity type (BCO first).
    const carrier = radios.nth(1);
    if (!(await carrier.isChecked().catch(() => false))) await carrier.check({ force: true });
    const search = page.locator('input[placeholder*="Carrier Name"], input[placeholder*="Carrier Number"]').first();
    await search.waitFor({ state: 'visible', timeout: 30000 });
    await search.click();
    await search.fill('');
    await search.pressSequentially(String(mc), { delay: 80 });
    const options = page.locator('[role="option"]');
    await options.first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(1500); // let the result list settle
    const texts = await options.allInnerTexts();
    const pick = pickCarrierOption(texts, carrierName);
    if (pick.index < 0) return { ok: false, retry: false, message: `MC ${mc}: ${pick.reason}` };
    const choice = clean(texts[pick.index]);
    await options.nth(pick.index).click();
    // "Pay Capacity (optional)" (Daniel's video 12/17): the carrier's pay, read back before Assign.
    const payBox = page.locator('input[placeholder*="Pay Capacity" i]').first();
    if (!(await payBox.isVisible({ timeout: 10000 }).catch(() => false))) {
      return { ok: false, retry: false, message: `MC ${mc}: Landstar's Pay Capacity box was not found, so the carrier's pay ($${pay}) could not be typed. Assign it by hand. Nothing was clicked` };
    }
    await payBox.click();
    await payBox.fill('');
    await payBox.pressSequentially(String(pay), { delay: 60 });
    await payBox.press('Tab').catch(() => {});
    await page.waitForTimeout(500);
    const typed = Number(String(await payBox.inputValue().catch(() => '')).replace(/[^\d.]/g, ''));
    if (Math.abs(typed - pay) > 0.004) {
      return { ok: false, retry: false, message: `MC ${mc}: Landstar's Pay Capacity shows "${typed || 'nothing'}" instead of $${pay}. Assign it by hand. Nothing was clicked` };
    }
    const assign = page.locator('button.agp-assgn-cap-assign');
    await page.waitForFunction(() => {
      const button = document.querySelector('button.agp-assgn-cap-assign');
      return button && !button.disabled;
    }, null, { timeout: 15000 });

    if (!reserveAssignment(landstarLoadId, `MC ${mc}`, loadId)) {
      return { ok: false, retry: false, unconfirmed: true, refused: true, message: alreadyAttemptedMessage(landstarLoadId, `MC ${mc}`, loadId), ...(duplicatePostingFor(landstarLoadId, loadId) ? { duplicatePosting: duplicatePostingFor(landstarLoadId, loadId) } : {}) };
    }
    const assigned = page.waitForResponse(r => /assign-capacity(\?|$)/.test(r.url()) && r.request().method() === 'POST', { timeout: 45000 })
      .then(r => ({ kind: 'response', status: r.status(), body: r.text().catch(() => '') }));
    const stopped = page.locator(STOP_DIALOGS).first().waitFor({ state: 'visible', timeout: 45000 })
      .then(() => ({ kind: 'dialog' }));
    clicked = true;
    await assign.click();
    const outcome = await Promise.race([assigned, stopped]).catch(error => ({ kind: 'timeout', error }));
    if (outcome.kind === 'dialog') {
      const text = clean(await page.locator(STOP_DIALOGS).first().innerText().catch(() => ''));
      return { ok: false, retry: false, message: `Landstar stopped the assignment: ${text.slice(0, 300) || 'warning dialog'}` };
    }
    if (outcome.kind !== 'response') {
      return await checkUnconfirmedAssign(page, landstarLoadId, `MC ${mc}`, choice, log,
        `Landstar did not confirm the assignment of ${label} to load #${landstarLoadId}. It may have gone through: check that load on Landstar before assigning it again`);
    }
    if (outcome.status >= 400) {
      const body = clean(await outcome.body);
      return { ok: false, retry: false, message: `Landstar refused the assignment (HTTP ${outcome.status}): ${body.slice(0, 300)}` };
    }
    await page.waitForTimeout(3000);
    log(`  Assigned ${choice} (MC ${mc}) to Landstar load #${landstarLoadId}, pay $${pay}`);
    return { ok: true, message: `Assigned ${choice} (MC ${mc}) to Landstar load #${landstarLoadId}, carrier pay $${pay}` };
  } catch (error) {
    if (clicked) {
      return { ok: false, retry: false, unconfirmed: true, message: `Something went wrong after clicking Assign for ${label} on load #${landstarLoadId} (${error.message}). Check that load on Landstar before assigning it again` };
    }
    return { ok: false, retry: true, message: error.message };
  } finally {
    await page.close().catch(() => {});
  }
}

// Assigns every queued booking it can; returns how many were assigned.
async function processAssignQueue(context, { log = console.log } = {}) {
  const release = claimAssignQueue();
  if (!release) return 0;
  try {
    return await processClaimedAssignQueue(context, { log });
  } finally {
    release();
  }
}

async function processClaimedAssignQueue(context, { log }) {
  // A booking that waits for its posting is looked at again only when it is due (judgeMissingPosting).
  const queue = dueAssignQueue();
  if (!queue.length) return 0;
  setStatus('logged-in', `Assigning capacity on ${queue.length} booked load(s)`);
  log(`Assigning capacity on Landstar for ${queue.length} booked load(s)...`);
  const boardPage = await openBoard(context, log);
  const postings = await listPostings(boardPage, OWN_POSTING_CODES, log, statesFor(queue));

  let assignedCount = 0;
  const done = new Map(); // customer|loadId -> 'done' | 'retry'
  for (const item of queue) {
    touchAssignLock();
    const key = `${item.customer}|${item.loadId}`;
    const candidates = findMatchingPostings(postings, item.posting);
    const signatures = item.recoverPosting ? uploadedSignatures() : null;
    const matches = item.recoverPosting ? candidates.filter(load => isBotPosting(load, signatures)) : candidates;
    const posting = pickPosting(matches);
    let result;
    if (!posting) {
      result = judgeMissingPosting(item, candidates.length - matches.length);
      if (result.wait) {
        done.set(key, { request: JSON.stringify(item), state: 'wait', nextTryAt: result.nextTryAt });
        log(`  ${item.customer} #${item.loadId}: Book Load sent it to Landstar; waiting for its posting to show on the board`);
        continue;
      }
    } else {
      const capacity = item.carrierMc ? `carrier MC ${item.carrierMc}` : `truck ${item.truck}`;
      setStatus('logged-in', `Assigning ${capacity} to load ${item.loadId}`);
      result = item.carrierMc
        ? await assignCarrierOnLandstar(context, posting.LoadId, item.carrierMc, log, item.loadId, item.carrierName || '', item.carrierPay)
        : await assignOnLandstar(context, posting.LoadId, item.truck, log, item.loadId);
      if (result.ok) {
        assignedCount += 1;
        markAssignmentOk(posting.LoadId, item.loadId);
        // Other copies of the same load would stay posted for a covered load: remove them.
        const others = matches.filter(m => m.LoadId !== posting.LoadId).map(m => m.LoadId);
        if (others.length) await cancelPostings(boardPage, others, log).catch(error => log(`  ! Could not remove ${others.length} older copies: ${error.message}`));
      }
    }
    const attempts = (item.attempts || 0) + 1;
    const finished = result.ok || !result.retry || attempts >= MAX_ATTEMPTS;
    done.set(key, { request: JSON.stringify(item), state: finished ? 'done' : 'retry' });
    log(`  ${item.customer} #${item.loadId} (${item.carrierMc ? `carrier MC ${item.carrierMc}` : `truck ${item.truck}`}): ${result.ok ? 'assigned' : `NOT assigned - ${result.message}`}${!finished ? ' (will retry)' : ''}`);
    if (finished) {
      reportAssignResult({
        customer: item.customer, loadId: item.loadId, truck: item.truck || '', ...(item.carrierMc ? { carrierMc: item.carrierMc } : {}), ok: result.ok,
        ...(result.ok ? { posting: item.posting } : {}),
        // Not on Landstar at all: the TMS posts the load and books it again (judgeMissingPosting).
        ...(result.notPosted ? { notPosted: true } : {}),
        landstarLoadId: posting?.LoadId ? String(posting.LoadId) : '', message: result.message, unconfirmed: Boolean(result.unconfirmed), ...(result.refused ? { refused: true } : {}), ...(result.duplicatePosting ? { duplicatePosting: result.duplicatePosting, posting: item.posting } : {})
      });
    }
  }

  // Re-read: the TMS may have added more while this ran. A file that cannot be read cleanly (locked
  // or half-written) is left as it is (review 2026-11-30: an empty read wrote the queue back empty and
  // lost bookings the TMS had just queued); reserveAssignment still blocks a second click next time.
  if (!assignQueueReadable()) return assignedCount;
  const remaining = reconcileAssignQueue(readAssignQueue(), done);
  writeAssignQueue(remaining);
  return assignedCount;
}

// The queue file is missing (nothing queued) or holds a whole JSON list.
function assignQueueReadable(file = ASSIGN_QUEUE_FILE) {
  const fs = require('fs');
  if (!fs.existsSync(file)) return true;
  try { return Array.isArray(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { return false; }
}

function reconcileAssignQueue(queue, done) {
  return queue.flatMap(item => {
    const processed = done.get(`${item.customer}|${item.loadId}`);
    if (!processed || processed.request !== JSON.stringify(item)) return [item];
    if (processed.state === 'done') return [];
    // Waiting for its posting: looked at again later, and the wait is not one of its three tries.
    if (processed.state === 'wait') return [{ ...item, nextTryAt: processed.nextTryAt }];
    return [{ ...item, attempts: (item.attempts || 0) + 1 }];
  });
}

module.exports = { alreadyAttemptedMessage, duplicatePostingFor, markAssignmentOk, processAssignQueue, assignOnLandstar, assignOnLandstarOnce, reserveSecondTry, assignCarrierOnLandstar, pickCarrierOption, isTractorOption, findTractorOption, pickPosting, claimAssignQueue, reserveAssignment, reconcileAssignQueue, judgeAssignCheck, checkUnconfirmedAssign, judgeMissingPosting, POSTING_WAIT_MS };

if (require.main === module) {
  const { chromium } = require('playwright');
  (async () => {
    const context = await chromium.launchPersistentContext(path.join(__dirname, 'browser-profile'), { headless: false, viewport: null });
    try {
      await processAssignQueue(context);
    } finally {
      await context.close();
    }
  })().catch(error => { console.error('Assigning capacity failed:', error.message); process.exit(1); });
}
