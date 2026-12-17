// Landstar board rate check.
//
// For every load in an exported Landstar_Bulk_*.xlsx, searches the Landstar
// Available Loads board for other agencies' postings on the same lane and
// pickup date, and raises the load's rate to (highest other posting + $25)
// when someone else is paying the same or more. Rates that already beat the
// board are left alone.
//
// Same lane = same origin city/state and destination city/state (Landstar's
// abbreviated names such as "ELK GRV VLG [CO]" are matched to the full name),
// same pickup date, and a trailer type in the same Landstar trailer group
// (e.g. VAN, 53VN and 48VN are all VAN). The load's own posting code (your
// agency, e.g. ANQ) is never counted as competition.
//
// Used by upload.js before each upload. Can also run on its own as a report:
//   node rate-check.js              <- report only, changes nothing
//   node rate-check.js --apply      <- also writes the new rates into the files
//   node rate-check.js "C:\folder"  <- check files in another folder

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const os = require('os');
// These come from the TMS project's node_modules (one folder up).
const JSZip = require('jszip');
const XLSX = require('xlsx');
const zipcodes = require('zipcodes');
const { setStatus } = require('./status-server');
const { raiseWindow } = require('./raise-window');

const BOARD_URL = 'https://www.landstaronline.com/Loads/Load/SearchResults';
const PROFILE_DIR = path.join(__dirname, 'browser-profile');
const OUTBID_BY = 25;
// Your own posting codes. Board postings under any of these are never treated
// as competition (the load's own posting code is always skipped too).
// This computer's own posting code(s), from bot/agent-config.json (Daniel: ANQ).
const OWN_POSTING_CODES = require('./agent-config').readPostingCodes();
const { isTeamCode } = require('./team-codes');
const MAX_ROWS = 500;

// ---------- spreadsheet ----------

const normalizeHeader = h => String(h || '').replace(/\s+/g, ' ').replace(/\(Required\)/i, '').trim().toLowerCase();

function readLoads(filePath) {
  const workbook = XLSX.read(fs.readFileSync(filePath));
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true });
  const header = (rows[0] || []).map(normalizeHeader);
  const col = name => {
    const index = header.indexOf(name);
    if (index < 0) throw new Error(`Column "${name}" not found in ${path.basename(filePath)}`);
    return index;
  };
  const c = {
    originCity: col('origin city'), originZip: col('origin zipcode'), originCountry: col('origin country'),
    destCity: col('destination city'), destZip: col('destination zipcode'), destCountry: col('destination country'),
    pickupFrom: col('pickup date (from)'), pickupThru: header.indexOf('pickup date (thru)'), postingCode: col('load posting code'),
    equipment: col('equipment 1'), rate: col('rate'), carrierAmt: header.indexOf('carrier amt'),
    attributes: header.indexOf('load attributes'),
    weight: header.indexOf('weight'),
    fuel: header.indexOf('fuel surcharge'),
  };
  const loads = [];
  for (let r = 1; r < rows.length; r += 1) {
    const row = rows[r] || [];
    if (!row[c.originZip] && !row[c.originCity]) continue;
    const originZip = String(row[c.originZip] || '').trim();
    const destZip = String(row[c.destZip] || '').trim();
    loads.push({
      rowNumber: r + 1,
      originCity: String(row[c.originCity] || '').trim(),
      originZip,
      originState: zipcodes.lookup(originZip)?.state || '',
      originCountry: String(row[c.originCountry] || '').trim(),
      destCity: String(row[c.destCity] || '').trim(),
      destZip,
      destState: zipcodes.lookup(destZip)?.state || '',
      destCountry: String(row[c.destCountry] || '').trim(),
      pickupDate: excelSerialToDate(row[c.pickupFrom]),
      // Landstar's own pickup-end text ("12/16/26 16:00"): with the ZIPs and weight, how the TMS finds its load.
      pickupThru: c.pickupThru >= 0 ? require('./bot-postings').serialToBoardTime(row[c.pickupThru]) : '',
      postingCode: String(row[c.postingCode] || '').trim().toUpperCase(),
      equipment: String(row[c.equipment] || '').trim().toUpperCase(),
      // Rate is the linehaul and the fuel is its own flat amount (Daniel 2026-12-05); the board
      // compares totals, so the bot works with the total and writes back total - fuel.
      fuel: c.fuel >= 0 ? Number(row[c.fuel]) || 0 : 0,
      rate: Math.round(((Number(row[c.rate]) || 0) + (c.fuel >= 0 ? Number(row[c.fuel]) || 0 : 0)) * 100) / 100,
      weight: c.weight >= 0 ? Number(String(row[c.weight] ?? '').replace(/[^\d.]/g, '')) || 0 : 0,
      hazmat: c.attributes >= 0 && /hazmat/i.test(String(row[c.attributes] || '')),
    });
  }
  return { loads, rateColumn: c.rate, carrierAmtColumn: c.carrierAmt };
}

// A rate the export check changed in the file is the rate that goes on Landstar: the TMS is told, like a raise of
// the board rate watch (hazmat-watch.js), so the load shows the posted rate and the ⬆ RAISED badge (Daniel
// 2026-12-16: #32335314 Cartersville -> Statesville was posted at $2,325 while the TMS still showed $1,144, for him
// and his team). A rate is the total (linehaul + fuel), as on the board.
function rateChangeReports(loads, changes) {
  const byRow = new Map(loads.map(load => [load.rowNumber, load]));
  return changes.map(change => {
    const load = byRow.get(change.rowNumber);
    if (!load || !load.originZip || !load.destZip || !load.pickupThru || Number(change.newRate) === Number(load.rate)) return null;
    return {
      landstarLoadId: '',
      posting: { originZip: load.originZip, destZip: load.destZip, pickupThru: load.pickupThru, weight: Number(load.weight) || 0 },
      lane: `${load.originCity}, ${load.originState} -> ${load.destCity}, ${load.destState}`,
      from: Number(load.rate) || 0,
      to: Number(change.newRate) || 0,
      competitor: String(change.top?.Agency || '').trim(),
      competitorRate: Number(change.top?.TotalRevenue) || 0,
      hazmat: Boolean(load.hazmat)
    };
  }).filter(Boolean);
}
// Loads left out because another agent is over $1,500 above them: the TMS shows a warning for each.
const MAX_EXPORT_RAISE = 1500;
const isRxoExportFile = name => /^Landstar_Bulk_R_X_O_2429200/i.test(require('path').basename(String(name)));
function reportHeldRaises(holds) {
  try {
    const { reportRateRaise } = require('./status-server');
    rateChangeReports(holds.map(hold => hold.load), holds.map(hold => ({ rowNumber: hold.load.rowNumber, newRate: hold.newRate, top: hold.top })))
      .forEach(report => reportRateRaise({ ...report, held: true }));
  } catch (error) {
    console.error('Could not tell the TMS about the loads left out:', error.message);
  }
}
function reportFileRateChanges(loads, changes) {
  try {
    const { reportRateRaise } = require('./status-server');
    rateChangeReports(loads, changes).forEach(report => reportRateRaise(report));
  } catch (error) {
    console.error('Could not tell the TMS about the new rates:', error.message);
  }
}
function excelSerialToDate(serial) {
  if (typeof serial !== 'number') return '';
  const d = new Date(Math.round((serial - 25569) * 86400000));
  const pad = n => String(n).padStart(2, '0');
  return `${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}/${d.getUTCFullYear()}`;
}

// Rewrites only the numeric value inside the given cells, so the official
// Landstar template (dropdowns, formats, other sheets) is left untouched.
async function writeRates(filePath, rateColumn, carrierAmtColumn, changes) {
  const zip = await JSZip.loadAsync(fs.readFileSync(filePath));
  const workbookXml = await zip.file('xl/workbook.xml').async('string');
  const relsXml = await zip.file('xl/_rels/workbook.xml.rels').async('string');
  const firstSheetRid = workbookXml.match(/<sheet\b[^>]*r:id="([^"]+)"/)[1];
  const target = relsXml.match(new RegExp(`<Relationship\\b[^>]*Id="${firstSheetRid}"[^>]*Target="([^"]+)"`))
    || relsXml.match(new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${firstSheetRid}"`));
  const sheetPath = `xl/${target[1].replace(/^\/?xl\//, '')}`;
  let xml = await zip.file(sheetPath).async('string');

  const setCell = (address, value) => {
    const pattern = new RegExp(`<c r="${address}"([^>]*?)(?:/>|>[\\s\\S]*?</c>)`);
    if (!pattern.test(xml)) throw new Error(`Cell ${address} not found`);
    xml = xml.replace(pattern, (_, attrs) => {
      const cleanAttrs = attrs.replace(/\s+t="[^"]*"/, '');
      return `<c r="${address}"${cleanAttrs}><v>${value}</v></c>`;
    });
  };
  for (const { rowNumber, newRate, fuel = 0 } of changes) {
    // newRate is the total: the Rate cell gets the linehaul (total - fuel).
    setCell(XLSX.utils.encode_cell({ r: rowNumber - 1, c: rateColumn }), Math.round((newRate - fuel) * 100) / 100);
    // Carrier Amt is never written: it stays blank for every customer (Daniel 2026-12-05).
  }
  zip.file(sheetPath, xml);
  const out = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  fs.writeFileSync(filePath, out);
}

// Deletes whole rows (1-based sheet row numbers) and moves the rows below up, so the
// upload file simply no longer contains those loads. The template is otherwise untouched.
function removeRowsFromSheetXml(xml, rowNumbers) {
  const drop = new Set(rowNumbers.map(Number));
  const sorted = [...drop].sort((a, b) => a - b);
  const shiftFor = r => sorted.filter(n => n < r).length;
  const rowPattern = /<row\b[^>]*\br="(\d+)"[^>]*(?:\/>|>[\s\S]*?<\/row>)/g;
  let out = xml.replace(rowPattern, (rowXml, rText) => {
    const r = Number(rText);
    if (drop.has(r)) return '';
    const shift = shiftFor(r);
    if (!shift) return rowXml;
    const newR = r - shift;
    return rowXml
      .replace(/(<row\b[^>]*\br=")\d+(")/, `$1${newR}$2`)
      .replace(/(<c\b[^>]*\br="[A-Z]+)\d+(")/g, `$1${newR}$2`);
  });
  const lastRow = Math.max(1, ...[...out.matchAll(/<row\b[^>]*\br="(\d+)"/g)].map(m => Number(m[1])));
  out = out.replace(/(<dimension ref="[A-Z]+\d+:[A-Z]+)\d+(")/, `$1${lastRow}$2`);
  return out;
}

async function removeRows(filePath, rowNumbers) {
  const zip = await JSZip.loadAsync(fs.readFileSync(filePath));
  const workbookXml = await zip.file('xl/workbook.xml').async('string');
  const relsXml = await zip.file('xl/_rels/workbook.xml.rels').async('string');
  const firstSheetRid = workbookXml.match(/<sheet\b[^>]*r:id="([^"]+)"/)[1];
  const target = relsXml.match(new RegExp(`<Relationship\\b[^>]*Id="${firstSheetRid}"[^>]*Target="([^"]+)"`))
    || relsXml.match(new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${firstSheetRid}"`));
  const sheetPath = `xl/${target[1].replace(/^\/?xl\//, '')}`;
  const xml = await zip.file(sheetPath).async('string');
  zip.file(sheetPath, removeRowsFromSheetXml(xml, rowNumbers));
  const out = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  fs.writeFileSync(filePath, out);
}

// Agencies whose postings you never duplicate: when one of them already has the load
// on the board (same pickup day, origin and destination), your copy is not posted.
const SKIP_IF_POSTED_BY = ['ATZ'];

// AMERI 18347- ATZ (Daniel, 2026-11-25): posts even when ATZ already has the load on the board,
// always at the contract rate from the TMS: never raised over ATZ, AAZ or any other agent.
// The export file name carries the exact account (not "..._ATZ_H"); Bulk Postings drafts only
// carry Landstar's customer number.
// Export files: Landstar_Bulk_AMERI_18347__ATZ.xlsx, ..._3of9.xlsx, "... (1).xlsx", "..._1.xlsx".
// Every AMERI 18347 account (Daniel 2026-12-04: Jorge's "americo 18347" file was rate-raised and got
// a Carrier Amt, so DAT showed rates): AMERI_18347__ATZ, AMERI_18347, americo_18347. Not "..._ATZ_H".
const CONTRACT_RATE_FILE = /^Landstar_Bulk_AMERI(?:CO)?_18347(?:__ATZ)?(?:_+(?:VAN|FLAT|REEFER|HAZ))?(?:_\d+of\d+)?(?:_\d+)?(?: \(\d+\))?\.xlsx$/i;
const POSTS_OVER_ATZ_CUSTOMER_NUMBERS = ['18347'];

function isContractRateFile(fileName) {
  return CONTRACT_RATE_FILE.test(fileName);
}

// R X O 2429200 - ATZ (not ATZ P) exports its DAT-priced van loads under the DAT rate. When
// another agent has the load on the board, that discount does not apply: the bot posts
// exactly their rate + $25, even when that is lower than the exported rate.
// Export files: Landstar_Bulk_R_X_O_2429200___ATZ.xlsx, ..._ATZ_3of9.xlsx, "... (1).xlsx".
const RXO_ATZ_FILE = /^Landstar_Bulk_R_X_O_2429200___ATZ(?:_\d+of\d+)?(?: \(\d+\))?\.xlsx$/i;
const VAN_EQUIPMENT = new Set(['VAN', '24VN', '28VN', '48VN', '53VN']);

// Nolan 965974 - ATZ H (Beon/NTG loads): post at the posting rate from the load board, unless
// agent RPP has the same load posted - then post exactly RPP's rate (no +$25, no DAT).
// Export files: Landstar_Bulk_Nolan_965974___ATZ_H.xlsx, ..._3of9.xlsx, "... (1).xlsx".
const NOLAN_FILE = /^Landstar_Bulk_Nolan_965974/i;
const MATCH_AGENCY_FOR_NOLAN = 'RPP';

function isNolanFile(fileName) {
  return NOLAN_FILE.test(fileName);
}

// Daniel 2026-12-14: "For customer NOLAN we can not jack up other agent rates, we must post at the rate
// that is posted on DAT, except for agent RPP we can match the agent's rate" and "do not drop the rate if
// RPP's load is lower than what's posted on DAT, stay with the DAT". So the DAT rate is the floor, never
// raised to beat anyone; only RPP posting the same load higher moves it, to exactly RPP's rate.
// -> the new rate, or null to keep the posted (DAT) rate.
function nolanRate(load, competitors) {
  const rpp = (competitors || []).find(b => String(b.Agency || '').trim().toUpperCase() === MATCH_AGENCY_FOR_NOLAN);
  const theirs = Number(rpp?.TotalRevenue);
  return Number.isFinite(theirs) && theirs > Number(load.rate) ? theirs : null;
}

function getChPostingRate(fileName, load, topCompetitor, now = new Date()) {
  if (!/^Landstar_Bulk_CH_593772(?:_|\.xlsx$)/i.test(fileName)) return null;
  const today = `${String(now.getMonth() + 1).padStart(2, '0')}/${String(now.getDate()).padStart(2, '0')}/${now.getFullYear()}`;
  return load.pickupDate === today && topCompetitor ? Number(topCompetitor.TotalRevenue) + 10 : load.rate;
}

function matchesTopCompetitor(fileName, load) {
  return RXO_ATZ_FILE.test(fileName) && VAN_EQUIPMENT.has(load.equipment) && !load.hazmat;
}

// Never your own code: on a teammate whose posting code is ATZ (Jorge, 2026-11-25) the ATZ
// postings on the board are his own, and re-exports replace those, so they never block a load.
function isSkipAgencyPosting(board, load, ownCodes = OWN_POSTING_CODES) {
  const agency = String(board.Agency || '').trim().toUpperCase();
  if (ownCodes.includes(agency) || agency === String(load.postingCode || '').trim().toUpperCase()) return false;
  return SKIP_IF_POSTED_BY.includes(agency)
    && boardPickupDate(board) === load.pickupDate
    && board.OriginState === load.originState && board.DestinationState === load.destState
    && (sameCity(board.OriginCity, load.originCity) || (board.OriginZipCode && board.OriginZipCode === load.originZip))
    && (sameCity(board.DestinationCity, load.destCity) || (board.DestinationZipCode && board.DestinationZipCode === load.destZip));
}

// ---------- city matching ----------

// "ELK GRV VLG    ,CO" / "ELK GRV VLG [CO]" -> ["ELK","GRV","VLG"]
const boardCityWords = name => String(name || '').toUpperCase()
  .replace(/\[[A-Z]{2}\]/g, ' ').replace(/,\s*[A-Z]{2}\s*$/, ' ')
  .replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
const fullCityWords = name => String(name || '').toUpperCase()
  .replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);

// Is `abbr` a Landstar-style abbreviation of `word` (same first letter, letters in order)?
function abbreviates(abbr, word) {
  if (abbr === word) return true;
  if (abbr[0] !== word[0]) return false;
  let i = 0;
  for (const ch of word) if (ch === abbr[i]) i += 1;
  return i === abbr.length;
}

// ---------- the same load posted from neighboring towns ----------
// Some agents re-post a load with a nearby pickup and delivery city so it doesn't line up with
// ours on the board (2026-11-20: HUC posted our Luckey, OH -> Warren, AR load as Perrysburg, OH
// -> McGehee, AR at $3,000). A board posting counts as the same load when both ends are within
// NEARBY_MILES of ours and the weight is within 5% (callers also require the same pickup day,
// states and trailer group), so a different load that merely shares the area isn't matched.
const NEARBY_MILES = 25; // Daniel, 2026-11-20 (25, not 50)
const WEIGHT_TOLERANCE = 0.05;

function placeOf(zip, city, state) {
  const zip5 = String(zip || '').trim().slice(0, 5);
  const byZip = /^\d{5}$/.test(zip5) ? zipcodes.lookup(zip5) : null;
  if (byZip?.latitude) return byZip;
  const name = String(city || '').trim();
  const st = String(state || '').trim().toUpperCase();
  return name && st ? (zipcodes.lookupByName(name, st) || []).find(place => place.latitude) || null : null;
}

function milesApart(a, b) {
  if (!a || !b) return Infinity;
  const rad = degrees => degrees * Math.PI / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(h));
}

const similarWeight = (a, b) => Number(a) > 0 && Number(b) > 0
  && Math.abs(Number(a) - Number(b)) <= WEIGHT_TOLERANCE * Math.max(Number(a), Number(b));

// mine: { originZip, originCity, originState, destZip, destCity, destState, weight }; board: a board posting.
function isSameLoadNearby(mine, board) {
  if (!similarWeight(mine.weight, board.Weight)) return false;
  const origin = milesApart(placeOf(mine.originZip, mine.originCity, mine.originState),
    placeOf(board.OriginZipCode, board.OriginCity, board.OriginState));
  if (origin > NEARBY_MILES) return false;
  return milesApart(placeOf(mine.destZip, mine.destCity, mine.destState),
    placeOf(board.DestinationZipCode, board.DestinationCity, board.DestinationState)) <= NEARBY_MILES;
}

function sameCity(boardName, fullName) {
  const b = boardCityWords(boardName);
  const f = fullCityWords(fullName);
  if (!b.length || !f.length) return false;
  if (b.length === f.length) return b.every((word, i) => abbreviates(word, f[i]));
  // Spacing differences only, e.g. "MCCORDSVILLE" vs "Mc Cordsville".
  return b.join('') === f.join('');
}

// ---------- board ----------

// The bot profile reopens old tabs and Playwright adds a blank one, so the bot
// could end up working in a background tab behind a white page. Keep one tab
// and bring it to the front so you can see what the bot is doing.
async function getWorkPage(context) {
  const [page, ...extra] = context.pages();
  const workPage = page || await context.newPage();
  for (const p of extra) await p.close().catch(() => {});
  await workPage.bringToFront().catch(() => {});
  return workPage;
}

// ---------- logged-in signal ----------

const GREEN = '\x1b[42m\x1b[30m';
const YELLOW = '\x1b[33m';
const RESET = '\x1b[0m';

// Draws a small green "Bot logged in" badge in the bottom-left corner of every
// Landstar page the bot opens (login pages excluded). Only visible in the bot's
// own browser window; it does not change anything on Landstar.
function drawLoggedInBadge() {
  if (!/landstaronline\.com$/i.test(location.host) || window.__tmsBotBadge) return;
  window.__tmsBotBadge = true;
  // The portal switches pages without reloading, so re-check every second and
  // show the badge only on the signed-in Landstar app pages.
  const update = () => {
    if (!document.body) return;
    const onLandstarApp = /^(www\.landstaronline\.com\/loads|portal\.landstaronline\.com\/(agent|loadboards))/i
      .test(location.host + location.pathname);
    let badge = document.getElementById('tms-bot-logged-in');
    if (!onLandstarApp) { if (badge) badge.remove(); return; }
    if (badge) return;
    badge = document.createElement('div');
    badge.id = 'tms-bot-logged-in';
    badge.textContent = '● Bot logged in';
    badge.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:2147483647;pointer-events:none;'
      + 'background:#16a34a;color:#fff;font:600 13px/1 Arial,sans-serif;padding:8px 12px;'
      + 'border-radius:999px;box-shadow:0 2px 8px rgba(0,0,0,.3);';
    document.body.appendChild(badge);
  };
  update();
  setInterval(update, 1000);
}

const signalledContexts = new WeakSet();
async function showLoggedIn(context, page, log = console.log) {
  if (signalledContexts.has(context)) return;
  signalledContexts.add(context);
  setStatus('logged-in', 'Logged in to Landstar');
  log(`\n${GREEN} ✔ LOGGED IN TO LANDSTAR ${RESET}\n`);
  await context.addInitScript(drawLoggedInBadge).catch(() => {});
  await page.evaluate(drawLoggedInBadge).catch(() => {});
}

// When the board was fully loaded (and so signed in) this recently, reuse:true skips the reload.
const BOARD_REUSE_MS = 5 * 60 * 1000;
const boardLoadedAt = new WeakMap(); // page -> last full board load

async function openBoard(context, log = console.log, { reuse = false } = {}) {
  const page = await getWorkPage(context);
  const onBoard = () => /www\.landstaronline\.com\/Loads/i.test(page.url());
  if (reuse && onBoard() && Date.now() - (boardLoadedAt.get(page) || 0) < BOARD_REUSE_MS) {
    setStatus('logged-in', 'Checking the Landstar board');
    return page;
  }
  const deadline = Date.now() + 300000;
  log(`${YELLOW}Signing in to Landstar...${RESET}`);
  setStatus('signing-in', 'Signing in to Landstar');
  await page.goto(BOARD_URL, { waitUntil: 'domcontentloaded' }).catch(() => {}); // sign-in redirects can abort a load; the loop below re-checks
  let warned = false;
  let unauthorizedTries = 0;
  let callbackSince = 0;
  const autoLoginUntil = Date.now() + 20000; // Landstar often signs in by itself; only ask after this
  while (!onBoard() && Date.now() < deadline) {
    // Window closed: stop waiting. (Otherwise every wait below fails instantly and this loop
    // spins nonstop, freezing the bot so it can't turn itself off.)
    if (page.isClosed()) throw new Error('The bot window was closed.');
    // Landstar sometimes bounces the sign-in to "Sorry, you're not authorized to use this
    // application" (portal.../unauthorized), a page with no login form, or leaves it on
    // "Logging you in..." (signin-callback) for good. Opening the portal home again signs in
    // normally; after 6 tries (3 until 12/15) the login page is left for Daniel.
    const onCallback = /portal\.landstaronline\.com\/signin-callback/i.test(page.url());
    callbackSince = onCallback ? (callbackSince || Date.now()) : 0;
    const stuckOnCallback = onCallback && Date.now() - callbackSince > 15000; // 12/15: was 20 s
    if ((/portal\.landstaronline\.com\/unauthorized/i.test(page.url()) || stuckOnCallback) && unauthorizedTries < 6) { // 12/15: 6 tries (was 3) before a person is asked
      unauthorizedTries += 1;
      callbackSince = 0;
      log(`  Landstar showed "not authorized"; opening the portal again (try ${unauthorizedTries} of 6)...`);
      await page.waitForTimeout(3000);
      await page.goto('https://portal.landstaronline.com/agent', { waitUntil: 'domcontentloaded' }).catch(() => {});
      await page.waitForURL(/portal\.landstaronline\.com\/agent|www\.landstaronline\.com\/Loads|login|signin|oauth/i, { timeout: 20000 }).catch(() => {});
      continue;
    }
    // Landstar's login lands on the portal dashboard; go back to the board.
    if (/portal\.landstaronline\.com\/agent/i.test(page.url())) {
      await page.goto(BOARD_URL, { waitUntil: 'domcontentloaded' }).catch(() => {}); // sign-in redirects can abort a load; the loop below re-checks
      continue;
    }
    // Landstar's login page: the saved sign-in, if this computer has one (bot/landstar-login.js,
    // Daniel 2026-12-04). Not saved, refused, or another bot signing in: the person is asked below.
    if (/www\.landstaronline\.com\/public\/login\.aspx/i.test(page.url())) {
      let signedIn = false;
      try { signedIn = await require('./landstar-login').trySavedLogin(page, log); } catch { /* ask a person */ }
      if (signedIn) continue;
    }
    if (!warned && Date.now() > autoLoginUntil) {
      setStatus('signing-in', 'Log in to Landstar in the bot window');
      log('\n>>> ACTION NEEDED: log in to Landstar in the bot window. The bot continues by itself.\n');
      await raiseWindow(page);
      warned = true;
    }
    await page.waitForURL(/portal\.landstaronline\.com\/agent|www\.landstaronline\.com\/Loads/i, { timeout: 5000 }).catch(() => {});
  }
  if (!onBoard()) throw new Error('Could not reach the Landstar load board (login timed out).');
  await page.waitForLoadState('networkidle').catch(() => {});
  await showLoggedIn(context, page, log);
  boardLoadedAt.set(page, Date.now());
  // On the board = logged in; the TMS light should not keep saying "signing in".
  setStatus('logged-in', 'Checking the Landstar board');
  return page;
}

async function getTrailerGroups(page) {
  const groups = await page.evaluate(async () => {
    const res = await fetch('/Loads/MultiSelect/GetTrailerTypes?geoType=', { credentials: 'include' });
    return res.json();
  });
  const groupOf = new Map();
  for (const group of groups) for (const item of group.items || []) groupOf.set(item.text.trim().toUpperCase(), group.text.trim().toUpperCase());
  return code => groupOf.get(String(code || '').trim().toUpperCase()) || String(code || '').trim().toUpperCase();
}

function searchCriteria(originState, destState, pickupDate) {
  return {
    FreightBillNumber: null, SearchCriteriaId: null, DefaultSearchCriteria: false, Name: '',
    IsEnabled: false, IsAutomated: false, Devices: [], TractorNumber: 'None', CSA: '',
    Destination: { cityName: '', states: destState ? [destState] : [], radius: 0 }, DestinationCountry: '',
    MaximumRows: MAX_ROWS, Miles: { Max: '', Min: '' }, MinRevenue: '', MinRPM: '',
    Origin: { cityName: '', states: [originState], radius: 0 }, OriginCountry: '',
    Preloaded: '', Team: '', Weight: { Max: '', Min: '' }, AdditionalStopCount: '', Agency: '',
    Brokerable: '', CODOnCommodity: '', Company: '',
    Dimensions: { height: '', heightOperator: 4, includeWithoutDimensions: 'true', length: '', lengthOperator: 4, width: '', widthOperator: 4 },
    DriverCollect: '', Hazmat: '', HighRisk: '', JIT: '', LTL: '', DirectShipper: '', AgentAssist: '',
    DeliveryDate: '', DeliveryDateEnd: '', DeliveryDateRange: '0',
    PickupDate: pickupDate, PickupDateEnd: '', PickupDateRange: '0', TrailerTypes: [],
  };
}

// Read-only search: same request the board's own Search button sends.
async function searchBoard(page, originState, destState, pickupDate) {
  return page.evaluate(async ({ body, url }) => {
    const search = await fetch('/Loads/Load/PerformSearch', {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify(body),
    });
    if (!search.ok) throw new Error(`Board search failed (HTTP ${search.status})`);
    const html = await (await fetch(url, { credentials: 'include' })).text();
    const match = html.match(/var embeddedJSON = (\{.*\});?\s*$/m);
    if (!match) throw new Error('Board results could not be read (logged out?)');
    return JSON.parse(match[1]).Loads || [];
  }, { body: searchCriteria(originState, destState, pickupDate), url: BOARD_URL });
}

// "11/06/26 11:00" -> "11/06/2026"
const boardPickupDate = load => {
  const m = String(load.PickupFromDateForDisplay || '').match(/^(\d{2})\/(\d{2})\/(\d{2})/);
  return m ? `${m[1]}/${m[2]}/20${m[3]}` : '';
};

// ---------- board searches (fewer, remembered for a while) ----------
// One search per pickup state + pickup date (any delivery state) instead of one per lane: the
// ATZ skip and the competitor rules already compare delivery state/city themselves. A search
// that hits the MAX_ROWS limit could miss postings, so that lane is searched narrowly instead.
// Results are kept for BOARD_CACHE_MS across batches of the same export.
// 60 minutes (was 15; Daniel 2026-12-08: "make my imports and exports faster"): a 26-file Reefer
// list takes 30-45 minutes, so with 15 the later files searched the same pickup states again. The
// board-wide rate check (about every 25 minutes) still raises any load a newer posting outbids.
const BOARD_CACHE_MS = 60 * 60 * 1000;
const boardCache = new Map(); // key -> { at, loads }
let wideSearchOk = null; // null = not checked yet this run; false = use per-lane searches

async function cachedSearch(page, originState, destState, pickupDate) {
  const key = `${originState}|${destState || '*'}|${pickupDate}`;
  const hit = boardCache.get(key);
  if (hit && Date.now() - hit.at < BOARD_CACHE_MS) return hit.loads;
  const loads = await searchBoard(page, originState, destState, pickupDate);
  // Expired searches are never read again: drop them so the cache does not grow all day.
  require('./bounded').dropOlderThan(boardCache, BOARD_CACHE_MS, entry => entry.at);
  boardCache.set(key, { at: Date.now(), loads });
  return loads;
}

const sameLane = (b, load) => b.OriginState === load.originState && b.DestinationState === load.destState
  && boardPickupDate(b) === load.pickupDate;

// Board postings for a load's lane (pickup state, delivery state, pickup date).
async function boardForLoad(page, load, log = () => {}) {
  if (wideSearchOk !== false) {
    const wide = await cachedSearch(page, load.originState, '', load.pickupDate);
    if (wideSearchOk === null) {
      // First time this run: the narrow search must find the same postings for this lane.
      const narrow = await cachedSearch(page, load.originState, load.destState, load.pickupDate);
      const ids = list => list.filter(b => sameLane(b, load)).map(b => String(b.LoadId)).sort().join(',');
      wideSearchOk = wide.length < MAX_ROWS && ids(wide) === ids(narrow);
      log(wideSearchOk ? '  (board searches: one per pickup state and date)' : '  (board searches: one per lane - the wider search did not match)');
      if (!wideSearchOk) return narrow;
    }
    if (wide.length < MAX_ROWS) return wide; // the rules below compare delivery state and cities
  }
  return cachedSearch(page, load.originState, load.destState, load.pickupDate);
}

// ---------- main check ----------

// Checks every file; returns per-file results. With apply=true, writes new rates.
async function checkFiles(page, files, { apply, log = console.log }) {
  const trailerGroup = await getTrailerGroups(page);
  const results = [];

  for (const filePath of files) {
    const fileName = path.basename(filePath);
    const manualExport = require('./manual-exports').isManualExport(fileName, { path: filePath });
    // Rows Book Load posts only so the truck can be assigned (bot/booking-posts.js).
    const bookedRows = require('./booking-posts').bookingRows(filePath);
    log(`\nRate check: ${fileName}`);
    setStatus('logged-in', `Rate-checking ${fileName.replace(/^Landstar_Bulk_/, '').replace(/\.xlsx$/i, '')}`);
    const { loads, rateColumn, carrierAmtColumn } = readLoads(filePath);
    const changes = [];
    const warnings = [];
    const skips = [];
    const holds = [];
    const topByRow = new Map(); // row -> the posting it was raised over (for the TMS note)

    for (const load of loads) {
      const lane = `${load.originCity}, ${load.originState} -> ${load.destCity}, ${load.destState} on ${load.pickupDate}`;
      // Hazmat never posts from a blocked place (bot/blocked-origins.js, Daniel 2026-12-15: New Philadelphia, OH).
      if (require('./blocked-origins').isBlockedHazmatOrigin({ ...load, hazmat: load.hazmat || /(^|_)HAZ(_|\.|$)/i.test(fileName.replace(/^Landstar_Bulk_/, '')) })) {
        skips.push(load.rowNumber);
        log(`  row ${load.rowNumber}: ${lane}  SKIPPED - hazmat out of ${load.originCity}: Landstar does not allow posting it`);
        continue;
      }
      if (!load.originState || !load.destState || !load.pickupDate || load.originCountry !== 'US' || load.destCountry !== 'US') {
        warnings.push(`row ${load.rowNumber}: skipped (${lane}) - only US loads with a known ZIP and pickup date are checked`);
        continue;
      }
      // AMERI posts its contract rate whatever the board shows: no board search for it
      // (Daniel 2026-12-05: faster exports; the search result was never used).
      if (isContractRateFile(fileName)) {
        log(`  row ${load.rowNumber}: ${lane}  $${load.rate}  (AMERI: contract rate, posted even if ATZ has it)`);
        continue;
      }
      // Booked in the TMS at an agreed rate and posted only so its truck can be assigned (Daniel
      // 2026-12-10): posted exactly as typed. No board search, never raised, and it posts even when
      // ATZ has the lane, like an export Daniel makes by hand.
      if (bookedRows.has(load.rowNumber)) {
        log(`  row ${load.rowNumber}: ${lane}  $${load.rate}  (booked in the TMS: posted as it is, so the truck can be assigned)`);
        continue;
      }
      const boardLoads = await boardForLoad(page, load, log);
      if (boardLoads.length >= MAX_ROWS) {
        warnings.push(`${load.originState}->${load.destState} ${load.pickupDate}: board returned the ${MAX_ROWS}-row maximum; some postings may be missed`);
      }

      // A load ATZ already has posted on the board is never posted again by you, unless Daniel
      // exported this file by hand (Daniel 2026-12-09: "if I manually post it, yes you can go over ATZ").
      const atzPosting = boardLoads.find(b => isSkipAgencyPosting(b, load));
      if (atzPosting && manualExport) {
        log(`  row ${load.rowNumber}: ${lane}  ATZ has it (#${atzPosting.LoadId}, $${atzPosting.TotalRevenue}), posted anyway: exported by hand`);
      } else if (atzPosting) {
        skips.push(load.rowNumber);
        log(`  row ${load.rowNumber}: ${lane}  SKIPPED - already posted by ${atzPosting.Agency} (#${atzPosting.LoadId}, $${atzPosting.TotalRevenue})`);
        continue;
      }

      // 🔒 Daniel locked this load at its rate (bot/rate-locks.js): posted as typed, never raised.
      if (require('./rate-locks').isRateLocked(load.originZip, load.destZip, load.pickupDate, load.weight)) {
        log(`  row ${load.rowNumber}: ${lane}  $${load.rate}  (rate locked by Daniel)`);
        continue;
      }
      const myGroup = trailerGroup(load.equipment);
      const ownCodes = new Set([...OWN_POSTING_CODES, load.postingCode]);
      // A teammate's posting (bot/team-codes.js) is not competition: never raise to beat it.
      const competitors = boardLoads.filter(b =>
        !ownCodes.has(String(b.Agency || '').trim().toUpperCase()) &&
        !isTeamCode(b.Agency) &&
        boardPickupDate(b) === load.pickupDate &&
        b.OriginState === load.originState && b.DestinationState === load.destState &&
        (((sameCity(b.OriginCity, load.originCity) || (b.OriginZipCode && b.OriginZipCode === load.originZip)) &&
          (sameCity(b.DestinationCity, load.destCity) || (b.DestinationZipCode && b.DestinationZipCode === load.destZip)))
          || isSameLoadNearby(load, b)) &&
        (b.TrailerTypes || []).some(t => trailerGroup(t) === myGroup) &&
        Number(b.TotalRevenue) > 0
      );
      if (isNolanFile(fileName)) {
        // Nolan: the DAT rate, never raised to beat other agents; only RPP posting the same load higher
        // moves it, to exactly RPP's rate, and RPP lower never drops it (nolanRate, Daniel 2026-12-14).
        const rpp = competitors.find(b => String(b.Agency || '').trim().toUpperCase() === MATCH_AGENCY_FOR_NOLAN);
        const matched = nolanRate(load, competitors);
        if (matched !== null) {
          changes.push({ rowNumber: load.rowNumber, newRate: matched });
          log(`  row ${load.rowNumber}: ${lane}  ${load.rate} -> ${matched}  (Nolan: matching RPP's higher rate)`);
        } else {
          log(`  row ${load.rowNumber}: ${lane}  ${load.rate}  (Nolan: DAT rate${rpp ? `; RPP has $${rpp.TotalRevenue}, not higher` : ''})`);
        }
        continue;
      }
      const top = competitors.reduce((best, b) => (!best || Number(b.TotalRevenue) > Number(best.TotalRevenue) ? b : best), null);

      const chRate = getChPostingRate(fileName, load, top);
      if (chRate !== null) {
        if (chRate !== load.rate) changes.push({ rowNumber: load.rowNumber, newRate: chRate });
        log(`  row ${load.rowNumber}: ${lane}  $${load.rate} -> $${chRate}  (CH: same-day competitor + $10, otherwise BIN)`);
        continue;
      }

      if (!top) {
        log(`  row ${load.rowNumber}: ${lane}  $${load.rate}  (no other postings)`);
      } else if (Number(top.TotalRevenue) >= load.rate
        || (matchesTopCompetitor(fileName, load) && Number(top.TotalRevenue) + OUTBID_BY !== load.rate)) {
        const newRate = Number(top.TotalRevenue) + OUTBID_BY;
        // More than $1,500 over the rate it was exported at: not posted, and Daniel is told (Daniel 2026-12-16: "If another
        // agent jacks you up more than $1500 in which you originally posted do not post the load. Let me know").
        // RXO loads only (Daniel 2026-12-16: "this rule only applies to RXO loads").
        if (isRxoExportFile(fileName) && newRate - Number(load.rate) > MAX_EXPORT_RAISE) {
          skips.push(load.rowNumber);
          holds.push({ load, newRate, top });
          log(`  row ${load.rowNumber}: ${lane}  SKIPPED - ${String(top.Agency).trim()} is at $${top.TotalRevenue}, $${Math.round(newRate - load.rate)} over your $${load.rate} (more than $${MAX_EXPORT_RAISE}): not posted`);
          continue;
        }
        changes.push({ rowNumber: load.rowNumber, newRate });
        topByRow.set(load.rowNumber, top);
        log(`  row ${load.rowNumber}: ${lane}  $${load.rate} -> $${newRate}  (top: ${top.Agency} $${top.TotalRevenue})`);
      } else {
        log(`  row ${load.rowNumber}: ${lane}  $${load.rate}  (already highest; next ${top.Agency} $${top.TotalRevenue})`);
      }
    }

    warnings.forEach(w => log(`  ! ${w}`));
    if (changes.length && apply) {
      const fuelOf = new Map(loads.map(load => [load.rowNumber, load.fuel]));
      await writeRates(filePath, rateColumn, carrierAmtColumn, changes.map(change => ({ ...change, fuel: fuelOf.get(change.rowNumber) || 0 })));
      log(`  Updated ${changes.length} rate(s) in ${fileName}`);
      reportFileRateChanges(loads, changes.map(change => ({ ...change, top: topByRow.get(change.rowNumber) })));
    } else if (changes.length) {
      log(`  ${changes.length} rate(s) would change (report only; nothing written)`);
    }
    // Rate changes are written first (they use the original row numbers).
    if (holds.length && apply) reportHeldRaises(holds);
    if (skips.length && apply) {
      await removeRows(filePath, skips);
      log(`  Removed ${skips.length} load(s) from ${fileName} (already posted by ATZ, or hazmat from a blocked place)`);
    } else if (skips.length) {
      log(`  ${skips.length} load(s) already posted by ATZ would be removed (report only)`);
    }
    results.push({ filePath, changes, warnings, skips, remaining: loads.length - skips.length });
  }
  return results;
}

module.exports = {
  MAX_EXPORT_RAISE, isRxoExportFile,
  rateChangeReports,
  getWorkPage, openBoard, showLoggedIn, searchBoard, boardForLoad, checkFiles, sameCity, abbreviates, OWN_POSTING_CODES, isSameLoadNearby,
  getTrailerGroups, boardPickupDate, OUTBID_BY, isSkipAgencyPosting, removeRowsFromSheetXml, SKIP_IF_POSTED_BY,
  isContractRateFile, POSTS_OVER_ATZ_CUSTOMER_NUMBERS,
  matchesTopCompetitor, isNolanFile, nolanRate, MATCH_AGENCY_FOR_NOLAN, getChPostingRate, readLoads, writeRates, removeRows
};

// ---------- standalone report ----------
if (require.main === module) {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const folder = args.find(a => !a.startsWith('--')) || path.join(os.homedir(), 'Downloads');
  const files = fs.existsSync(folder)
    ? fs.readdirSync(folder).filter(n => /^Landstar_Bulk_.*\.(xlsx|xls)$/i.test(n)).map(n => path.join(folder, n)).sort()
    : [];
  (async () => {
    if (!files.length) { console.log(`No Landstar_Bulk_*.xlsx files in ${folder}`); return; }
    const context = await chromium.launchPersistentContext(PROFILE_DIR, { headless: false, viewport: null });
    try {
      const page = await openBoard(context);
      await checkFiles(page, files, { apply });
    } finally {
      await context.close();
    }
  })().catch(err => { console.error('Rate check failed:', err.message); process.exit(1); });
}
