// Keeps chosen Landstar postings fresh on DAT by pausing and unpausing them (Daniel, 2026-11-25).
//
// Landstar sends brokerable postings to DAT. Pausing a posting and unpausing it makes it show as
// fresh there, with the same Landstar load #: nothing is reposted or cancelled.
//   - AMERI 18347- ATZ postings: every 10 minutes (was 5 until 2026-12-08)
//   (Hazmat postings were refreshed every 30 minutes too until 2026-11-27: Daniel wants it for
//   AMERI only. Hazmat loads instead get the top-rate check in hazmat-watch.js.)
// Run by the refresh bot (refresh-bot.js); on a teammate's computer by the removal bot.
//
// Since 2026-12-16 the pause and the unpause are sent straight to Landstar from the bot's portal
// page (what its PAUSE -> CONFIRM and UNPAUSE buttons send): see "Landstar's own pause switch" below.
//
// Landstar's warning: "All paused loads will be immediately removed from the load board and
// deleted at midnight today." So a pause is written down before it is sent, and a load is
// unpaused (and checked) before anything else; a load the bot cannot unpause is retried on every
// pass and reported. A posting that was already paused (maybe by Daniel) is never touched.
//
// Settings: pause-refresh-settings.json { "enabled": true, "onlyLoadId": "" }.
// onlyLoadId limits it to one Landstar load # (for the first test).
const fs = require('fs');
const path = require('path');
const { uploadedSignatures, postingSignature, UPLOADED_FOLDER } = require('./bot-postings');

// Every 10 minutes (Daniel 2026-12-08: "Landstar every 10 minutes"; was 5).
const AMERI_REFRESH_MS = 10 * 60 * 1000;
const HAZMAT_REFRESH_MS = 30 * 60 * 1000; // was 10; Daniel, 2026-11-25
const STATE_FILE = process.env.PAUSE_REFRESH_STATE_FILE || path.join(__dirname, 'pause-refresh-state.json');
const SETTINGS_FILE = process.env.PAUSE_REFRESH_SETTINGS_FILE || path.join(__dirname, 'pause-refresh-settings.json');
const DETAIL_URL = loadId => `https://portal.landstaronline.com/agent/detail/PORTAL/${loadId}/LRGR`;
// Uploaded AMERI 18347- ATZ exports (exact account, not ATZ H), including renamed copies
// ("..._3of9.xlsx", "... (1).xlsx", "..._1.xlsx", "...__7.xlsx").
// Every AMERI 18347 account (Daniel 2026-12-04: Jorge's "americo 18347" loads too): AMERI_18347__ATZ,
// AMERI_18347, americo_18347. Each computer only sees its own uploads, so Daniel's bots refresh his
// and a teammate's bot refreshes theirs.
const AMERI_EXPORT = /^Landstar_Bulk_AMERI(?:CO)?_18347(?:__ATZ)?(?:_+(?:VAN|FLAT|REEFER|HAZ))?(?:_\d+of\d+)?(?:_{1,2}\d+)?(?: \(\d+\))?\.xlsx$/i;
// Every AMERI load from Colony, WY posts with ZIP 82710 (Aladdin's post office), and nothing else we
// post ships from there: such a posting is AMERI even when its export file is gone (2026-12-07:
// the posting bot deletes uploaded files after a day, so Jorge's 34 Colony postings were never refreshed).
const AMERI_ORIGIN_ZIPS = ['82710'];

const clean = value => String(value ?? '').trim().toUpperCase();
const postedAt = load => Number(String(load.OrderDate || '').match(/-?\d+/)?.[0] || 0);
const isHazmat = load => clean(load.CommodityCode) === 'HAZMAT';

function readJson(file, fallback) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : fallback;
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

function writeJson(file, data) {
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(data, null, 2));
  fs.renameSync(temp, file);
}

const readState = (file = STATE_FILE) => readJson(file, {});
const readSettings = (file = SETTINGS_FILE) => ({ enabled: true, onlyLoadId: '', ...readJson(file, {}) });

// Which of your board postings are due a pause/unpause now. AMERI wins over hazmat (5 minutes).
function selectDue(postings, { ameriSignatures, ownCodes, state = {}, now = Date.now(), onlyLoadId = '' }) {
  const own = new Set(ownCodes.map(clean));
  const due = [];
  for (const posting of postings) {
    const loadId = String(posting.LoadId || '').trim();
    if (!loadId || clean(posting.SourceSystemID) !== 'PORTAL' || !own.has(clean(posting.Agency))) continue;
    if (onlyLoadId && loadId !== String(onlyLoadId).trim()) continue;
    const group = ameriSignatures.has(postingSignature(posting))
      || AMERI_ORIGIN_ZIPS.includes(String(posting.OriginZipCode || '').trim().slice(0, 5)) ? 'AMERI' : '';
    if (!group) continue;
    const every = group === 'AMERI' ? AMERI_REFRESH_MS : HAZMAT_REFRESH_MS;
    const last = Math.max(postedAt(posting), Number(state[loadId]?.refreshedAt) || 0);
    if (now - last >= every) due.push({ loadId, group, posting });
  }
  // AMERI first (it must keep its 5 minutes), then longest-waiting first.
  return due.sort((a, b) => Number(b.group === 'AMERI') - Number(a.group === 'AMERI')
    || (Number(state[a.loadId]?.refreshedAt) || postedAt(a.posting))
    - (Number(state[b.loadId]?.refreshedAt) || postedAt(b.posting)));
}

// A load left paused from before the last local midnight is gone: Landstar deletes paused loads at
// midnight, and its page shows neither PAUSE nor UNPAUSE (2026-12-14: #193981141 and #194010043 were
// retried on every pass from 7:15 AM, 30 seconds each, with an "unpause it by hand" error that could
// not be acted on). Also given up after GONE_AFTER_TRIES passes with no PAUSE/UNPAUSE on its page.
const GONE_AFTER_TRIES = 3;
function startOfLocalDay(now = Date.now()) {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}
function isGonePaused(entry, shown, now = Date.now()) {
  if (shown !== 'unknown') return false;
  return Number(entry?.pausedAt) < startOfLocalDay(now) || (Number(entry?.missingTries) || 0) + 1 >= GONE_AFTER_TRIES;
}

// Loads the bot paused and has not confirmed unpaused (must be unpaused before anything else).
function leftPaused(state) {
  return Object.entries(state).filter(([, entry]) => entry.pausedAt && !(entry.unpausedAt >= entry.pausedAt))
    .map(([loadId]) => loadId);
}

// ---- Landstar's own pause switch (2026-12-16) ----
// Until 12/16 the bot opened each posting's page in a new tab and clicked PAUSE, CONFIRM and UNPAUSE. Since
// Landstar's new portal (12/14) such a tab stays blank (address portal.landstaronline.com, only the footer): on
// 12/16 every posting was skipped with "did not show PAUSE" (756 times, each after a 30-second wait) and none
// was refreshed. Each new tab also had to be signed in again by Landstar, hundreds of times an hour.
// The bot now sends what those buttons send (read from the portal's own code), from its one work tab, opened
// on the portal the way the removal bot does it (bot/dedupe.js portalSession):
//   GET /loadboards/v1/availableLoad/agent/PORTAL/<load #>  -> { data: { status: 'Active' | 'Paused' | 'Canceled' ... } }
//   PUT /loadboards/v1/availableLoadsChangePausedStatus      { userId, loadId, pause: true | false }  -> 204
// No page loads per posting and no extra tabs: a refresh takes a few seconds.
const PORTAL_URL = 'https://portal.landstaronline.com/agent/available-loads';
const LOAD_URL = loadId => `/loadboards/v1/availableLoad/agent/PORTAL/${encodeURIComponent(String(loadId))}`;
const PAUSE_URL = '/loadboards/v1/availableLoadsChangePausedStatus';
const SIGN_IN_WAIT_MS = 30 * 1000;
// Postings in a row Landstar does not answer for before the pass stops (it runs again a minute later).
const MAX_UNANSWERED = 5;
// What the tab showed when the portal would not sign in; readable at 127.0.0.1:47615/shots/refresh-portal.png.
const SHOT_FILE = path.join(__dirname, 'mercurygate-shots', 'refresh-portal.png');

// The portal's sign-in as its own page keeps it: { token, userId }, or null while it is not signed in.
const readSession = page => page.evaluate(() => {
  if (!/(^|\.)portal\.landstaronline\.com$/i.test(location.host)) return null;
  for (const store of [sessionStorage, localStorage]) {
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      if (!/oidc\.user/i.test(key)) continue;
      try {
        const user = JSON.parse(store.getItem(key));
        // Not a sign-in that has run out or is about to (the portal then gets a new one by itself).
        const fresh = !user?.expires_at || user.expires_at * 1000 > Date.now() + 60000;
        if (user?.access_token && user.profile?.ls_unique_id && fresh) return { token: user.access_token, userId: Number(user.profile.ls_unique_id) };
      } catch { /* keep looking */ }
    }
  }
  return null;
}).catch(() => null);

// An address without what follows ? or # (sign-in addresses carry one-time codes there: never written to the log).
const bare = text => String(text || '').replace(/[?#][^\s"')]*/g, '');

// While the portal signs in: the requests that failed or were refused and the page's own errors, for the log
// when the sign-in does not come (so the cause can be read without another look at the bot's screen).
function watchPortal(page) {
  const notes = [];
  const note = text => { if (notes.length < 60) notes.push(bare(text).replace(/\s+/g, ' ').slice(0, 170)); };
  const handlers = {
    requestfailed: request => { try { note(`${request.failure()?.errorText || 'failed'} ${request.url()}`); } catch { /* gone */ } },
    response: response => { try { if (response.status() >= 400) note(`HTTP ${response.status()} ${response.url()}`); } catch { /* gone */ } },
    pageerror: error => note(`page error: ${error?.message || error}`),
    console: message => { try { if (message.type() === 'error') note(`page: ${message.text()}`); } catch { /* gone */ } }
  };
  for (const [event, handler] of Object.entries(handlers)) page.on?.(event, handler);
  return {
    notes,
    stop() { for (const [event, handler] of Object.entries(handlers)) page.off?.(event, handler); }
  };
}

// The bot's work tab: its first tab (rate-check.js getWorkPage closes every other one).
async function workTab(context) {
  const [page] = context.pages?.() || [];
  return page || context.newPage();
}

// Clears the browser's saved copies of web files (its cache) through Chrome itself. Cookies and sign-ins stay.
async function clearSavedFiles(page) {
  let session = null;
  try {
    session = await page.context().newCDPSession(page);
    await session.send('Network.clearBrowserCache');
    await session.send('Storage.clearDataForOrigin', { origin: 'https://portal.landstaronline.com', storageTypes: 'cache_storage,service_workers' }).catch(() => {});
    return true;
  } catch {
    return false;
  } finally {
    if (session) await session.detach().catch(() => {});
  }
}

// Opens the portal in the work tab and returns { context, page, session, log }. Nothing loads when the tab
// is already on the portal with a sign-in that has not run out. reload: load it again all the same.
async function openPortal(context, { log = console.log, page, waitMs = SIGN_IN_WAIT_MS, reload = false } = {}) {
  page = page || await workTab(context);
  let session = reload ? null : await readSession(page);
  if (session) return { context, page, session, log };
  const watch = watchPortal(page);
  try {
    // Two tries: the portal sometimes stays on a blank page the first time. Before the second, the browser's saved copies
    // of web files are cleared (sign-ins are kept): on 12/16 the refresh bot's Chrome kept getting web pages instead of the
    // portal's own code files ("MIME type text/html", "ChunkLoadError"), so the portal never started, while the other
    // bots, with fresh copies, opened it fine.
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      if (attempt === 2) {
        const cleared = await clearSavedFiles(page);
        log(cleared ? '  Pause refresh: cleared the bot browser\'s saved copies of web pages (sign-in kept); opening the portal again.' : '  Pause refresh: opening the portal again.');
      }
      await page.goto(PORTAL_URL, { waitUntil: 'domcontentloaded' }).catch(() => {});
      for (let waited = 0; waited < waitMs; waited += 1000) {
        session = await readSession(page);
        if (session) return { context, page, session, log };
        await page.waitForTimeout(1000);
      }
    }
    let title = '';
    try { title = await page.title(); } catch { /* no page */ }
    const address = bare(typeof page.url === 'function' ? page.url() : '');
    try { fs.mkdirSync(path.dirname(SHOT_FILE), { recursive: true }); } catch { /* the picture is optional */ }
    await page.screenshot?.({ path: SHOT_FILE }).catch(() => {});
    const seen = [...new Set(watch.notes)].slice(-10);
    if (seen.length) log(`  ! Portal sign-in, what went wrong on the page: ${seen.join(' | ')}`);
    throw new Error(`The Landstar portal did not sign the bot in (its tab shows ${address || 'no page'}${title ? ` "${title}"` : ''}). If the bot window shows Landstar's sign-in page, sign in there; the bot tries again every minute.`);
  } finally {
    watch.stop();
  }
}

// One call to Landstar from the portal page: { status, loadStatus, text }; status 0 = no answer.
// A portal that reloads itself in the middle of a call is waited for; a sign-in that ran out (401) is
// renewed once and the call is sent again. (Both calls only SET something, so sending one twice is safe.)
async function callLandstar(portal, method, url, body) {
  const send = async (attempt = 1) => {
    try {
      return await portal.page.evaluate(async ({ method, url, body, token }) => {
        try {
          const response = await fetch(url, {
            method,
            headers: body ? { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } : { Authorization: `Bearer ${token}` },
            ...(body ? { body: JSON.stringify(body) } : {})
          });
          const text = await response.text();
          let loadStatus = '';
          try {
            const status = JSON.parse(text)?.data?.status;
            if (typeof status === 'string') loadStatus = status;
          } catch { /* not JSON */ }
          return { status: response.status, loadStatus, text: text.slice(0, 200) };
        } catch (error) {
          return { status: 0, loadStatus: '', text: String(error?.message || error).slice(0, 200) };
        }
      }, { method, url, body: body || null, token: portal.session.token });
    } catch (error) {
      if (attempt >= 3 || !/context was destroyed|navigat/i.test(String(error?.message))) throw error;
      await portal.page.waitForLoadState('domcontentloaded').catch(() => {});
      await portal.page.waitForTimeout(3000);
      return send(attempt + 1);
    }
  };
  let answer = await send();
  if (answer.status === 401) {
    portal.log?.('  Pause refresh: the Landstar sign-in ran out; signing in again...');
    Object.assign(portal, await openPortal(portal.context, { log: portal.log, page: portal.page, reload: true }));
    answer = await send();
  }
  return answer;
}

// How Landstar lists one posting right now:
//   'active' or 'paused';
//   'gone'    not an open posting any more (deleted, canceled, promoted);
//   'unknown' Landstar did not say (no answer, an error; missing: it answered without the posting).
async function loadState(portal, loadId) {
  const answer = await callLandstar(portal, 'GET', LOAD_URL(loadId));
  if (answer.status === 404 || answer.status === 410) return { state: 'gone', detail: 'Landstar no longer has it' };
  if (answer.status !== 200) return { state: 'unknown', detail: answer.status ? `Landstar answered HTTP ${answer.status}` : 'Landstar did not answer' };
  const status = clean(answer.loadStatus);
  if (status === 'ACTIVE') return { state: 'active', detail: 'Landstar lists it as Active' };
  if (status === 'PAUSED') return { state: 'paused', detail: 'Landstar lists it as Paused' };
  if (!status) return { state: 'unknown', missing: true, detail: 'Landstar answered without the posting' };
  return { state: 'gone', detail: `Landstar lists it as ${answer.loadStatus}` };
}

// Sends the pause (true) or the unpause (false). ok: Landstar said done. refused: Landstar said no outright
// (a 4xx answer), so nothing changed; without it (no answer, 502, 504...) the change may have gone through.
async function setPaused(portal, loadId, pause) {
  const answer = await callLandstar(portal, 'PUT', PAUSE_URL, { userId: portal.session.userId, loadId: Number(loadId), pause });
  if (answer.status >= 200 && answer.status < 300) return { ok: true, refused: false, detail: '' };
  const said = String(answer.text || '').replace(/\s+/g, ' ').trim().slice(0, 140);
  return {
    ok: false,
    refused: answer.status >= 400 && answer.status < 500 && answer.status !== 408,
    detail: answer.status ? `HTTP ${answer.status}${said ? `: ${said}` : ''}` : `no answer${said ? ` (${said})` : ''}`
  };
}

// Sends the unpause until Landstar lists the posting as Active again. True only when Landstar itself shows
// it is not paused any more (its "done" answer alone is not taken as proof).
async function unpause(portal, loadId, log) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const sent = await setPaused(portal, loadId, false);
    const now = await loadState(portal, loadId);
    if (now.state === 'active' || now.state === 'gone') return true;
    log(`    ! #${loadId}: UNPAUSE not confirmed (try ${attempt} of 3; ${sent.ok ? now.detail : sent.detail})`);
    await portal.page.waitForTimeout(2000);
  }
  return false;
}

// One pause/unpause on one posting. Returns 'refreshed', 'skipped' (already paused, or not an open posting),
// 'unanswered' (Landstar did not answer or did not take the pause), or throws when the load may be left paused.
// portal: the open portal (openPortal); without it the work tab is opened on the portal here.
async function pauseAndUnpause(context, loadId, { log = console.log, statePath = STATE_FILE, settleMs = 3000, portal } = {}) {
  const save = patch => {
    const state = readState(statePath);
    state[loadId] = { ...state[loadId], ...patch };
    writeJson(statePath, state);
  };
  try {
    portal = portal || await openPortal(context, { log });
    const before = await loadState(portal, loadId);
    if (before.state === 'paused') {
      log(`    #${loadId}: already paused on Landstar (not by this refresh); left alone.`);
      return 'skipped';
    }
    if (before.state !== 'active') {
      log(`    #${loadId}: not refreshed (${before.detail}).`);
      return before.state === 'unknown' ? 'unanswered' : 'skipped';
    }
    // Written down before the pause is sent: if anything stops now, the next pass unpauses it.
    save({ pausedAt: Date.now(), error: '' });
    const paused = await setPaused(portal, loadId, true);
    if (paused.ok) await portal.page.waitForTimeout(settleMs);
    // Unpaused and checked after every pause Landstar did not refuse outright: one it gave no answer to (502,
    // 504, a dropped connection) may have gone through all the same.
    if (!paused.refused && !(await unpause(portal, loadId, log))) {
      throw new Error(`Load #${loadId} is PAUSED on Landstar and would not unpause. Unpause it by hand: Landstar deletes paused loads at midnight.`);
    }
    if (!paused.ok) {
      save({ unpausedAt: Date.now(), error: '' });
      log(`    #${loadId}: Landstar did not take the pause (${paused.detail}); not refreshed this time.`);
      return 'unanswered';
    }
    save({ unpausedAt: Date.now(), refreshedAt: Date.now(), error: '' });
    return 'refreshed';
  } catch (error) {
    save({ error: error.message, errorAt: Date.now() });
    throw error;
  }
}

// Never leave a load paused: every load the bot paused and has not seen Active again is unpaused before
// anything else. Returns { problems, portal } (portal: null when there was nothing to unpause).
async function unpauseLeftPaused(context, { log = console.log, statePath = STATE_FILE, page } = {}) {
  const left = leftPaused(readState(statePath));
  const problems = [];
  if (!left.length) return { problems, portal: null };
  let portal;
  try {
    portal = await openPortal(context, { log, page });
  } catch (error) {
    const which = left.length === 1 ? `Load #${left[0]} was` : `${left.length} loads (#${left.slice(0, 5).join(', #')}${left.length > 5 ? '...' : ''}) were`;
    throw new Error(`${error.message} ${which} paused by the bot and may still be PAUSED on Landstar: Landstar deletes paused loads at midnight.`);
  }
  for (const loadId of left) {
    log(`  Pause refresh: #${loadId} was left paused; unpausing it first.`);
    const seen = await loadState(portal, loadId);
    const ok = seen.state === 'active' || (seen.state === 'paused' && await unpause(portal, loadId, log));
    const state = readState(statePath);
    if (ok) state[loadId] = { ...state[loadId], unpausedAt: Date.now(), error: '' };
    else if (seen.state === 'gone' || isGonePaused(state[loadId], seen.state)) {
      // Deleted by Landstar (paused over midnight) or not an open posting any more: nothing to unpause. Said once.
      state[loadId] = { ...state[loadId], goneAt: Date.now(), unpausedAt: Date.now(), error: 'deleted by Landstar while paused' };
      log(`  ! Pause refresh: #${loadId} is no longer an open posting on Landstar (${seen.detail}; paused loads are deleted at midnight); stopped trying. Export it again if it is still needed.`);
    } else {
      // Only an answer without the posting counts toward "gone"; no answer at all never does.
      if (seen.missing) state[loadId] = { ...state[loadId], missingTries: (Number(state[loadId]?.missingTries) || 0) + 1 };
      problems.push(seen.state === 'paused'
        ? `Load #${loadId} is still PAUSED on Landstar; unpause it by hand (deleted at midnight).`
        : `Load #${loadId} may still be PAUSED on Landstar (${seen.detail}); the bot tries again every minute.`);
    }
    writeJson(statePath, state);
  }
  return { problems, portal };
}

// One pass. Unpauses anything left paused first, then refreshes the due postings.
// shouldYield: checked between loads; true stops the pass (new exports are waiting).
async function runPauseRefresh(context, { log = console.log, shouldYield, statePath = STATE_FILE, settingsPath = SETTINGS_FILE } = {}) {
  const settings = readSettings(settingsPath);
  if (settings.enabled === false) return { refreshed: 0, problems: [] };
  const { openBoard, OWN_POSTING_CODES } = require('./rate-check');
  const { listPostings } = require('./dedupe');

  // 1. Never leave a load paused.
  const { problems } = await unpauseLeftPaused(context, { log, statePath });

  // 2. Refresh what is due.
  const board = await openBoard(context, log, { reuse: true });
  const postings = await listPostings(board, OWN_POSTING_CODES, () => {});
  const ameriSignatures = uploadedSignatures(undefined, undefined, AMERI_EXPORT);
  const due = selectDue(postings, {
    ameriSignatures, ownCodes: OWN_POSTING_CODES, state: readState(statePath), onlyLoadId: settings.onlyLoadId
  });
  // How many of the board's postings are AMERI ones (status note, 2026-12-07).
  const ameriPosted = selectDue(postings, { ameriSignatures, ownCodes: OWN_POSTING_CODES, state: {}, now: Infinity }).length;
  // What the match had to work with (2026-12-07: Jorge's bot found 0 AMERI postings): AMERI export
  // files in landstar-uploaded, the loads in them, and this account's own postings on the board.
  const own = new Set(OWN_POSTING_CODES.map(clean));
  const counts = {
    ameriFiles: (() => { try { return fs.readdirSync(UPLOADED_FOLDER).filter(name => AMERI_EXPORT.test(name)).length; } catch { return 0; } })(),
    ameriLoads: ameriSignatures.size,
    ownPostings: postings.filter(posting => own.has(clean(posting.Agency))).length,
    colonyPostings: postings.filter(posting => own.has(clean(posting.Agency)) && String(posting.OriginZipCode || '').trim() === '82710').length
  };
  if (!due.length) return { refreshed: 0, problems, ameriPosted, counts };
  log(`  Pause refresh: ${due.length} posting(s) due (${due.filter(d => d.group === 'AMERI').length} AMERI, ${due.filter(d => d.group === 'HAZMAT').length} hazmat).`);
  // The board tab goes to the portal for the pause calls; the next pass opens the board again. A portal that
  // does not sign in ends the pass here with one clear message, not after a wait on every posting.
  const portal = await openPortal(context, { log, page: board });
  let refreshed = 0;
  let unanswered = 0;
  const done = new Set();
  // Before each load, an AMERI posting that has come due since the pass started goes first, so a
  // long hazmat pass never holds AMERI past its 5 minutes.
  const nextLoad = () => {
    const ameriNow = selectDue(postings, {
      ameriSignatures, ownCodes: OWN_POSTING_CODES, state: readState(statePath), onlyLoadId: settings.onlyLoadId
    }).find(item => item.group === 'AMERI' && !done.has(item.loadId));
    return ameriNow || due.find(item => !done.has(item.loadId));
  };
  for (let item = nextLoad(); item; item = nextLoad()) {
    const { loadId, group, posting } = item;
    done.add(loadId);
    if (shouldYield?.()) { log('  Pause refresh: paused for new exports; it continues after them.'); break; }
    const lane = `${posting.OriginCity || ''}, ${posting.OriginState || ''} -> ${posting.DestinationCity || ''}, ${posting.DestinationState || ''}`;
    try {
      const result = await pauseAndUnpause(context, loadId, { log, statePath, portal });
      if (result === 'refreshed') {
        refreshed += 1;
        log(`    #${loadId} ${group} ${lane}: paused and unpaused (fresh on DAT).`);
      }
      unanswered = result === 'unanswered' ? unanswered + 1 : 0;
    } catch (error) {
      unanswered += 1;
      problems.push(error.message);
      log(`    ! #${loadId} ${group} ${lane}: ${error.message}`);
    }
    if (unanswered >= MAX_UNANSWERED) {
      problems.push(`Landstar is not answering the pause/unpause (${MAX_UNANSWERED} postings in a row); the bot tries again in a minute.`);
      log(`  ! Pause refresh: Landstar did not answer for ${MAX_UNANSWERED} postings in a row; this pass stops here.`);
      break;
    }
  }
  if (refreshed) log(`  Pause refresh: ${refreshed} of ${done.size} posting(s) paused and unpaused.`);
  return { refreshed, problems, ameriPosted, counts };
}

module.exports = {
  isGonePaused,
  runPauseRefresh, pauseAndUnpause, unpauseLeftPaused, openPortal, loadState, selectDue, leftPaused, readSettings, AMERI_EXPORT,
  AMERI_REFRESH_MS, HAZMAT_REFRESH_MS, PORTAL_URL, MAX_UNANSWERED
};
