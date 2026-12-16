import { overExportLimit } from './exportGuard.js';
// Teammates' TMS exports by itself (Daniel 2026-11-27: Ivan's RXO loads "should be automatically
// getting imported and exported"; "can this just happen for all my teammates?"; "even the
// accounts that I don't share, when they create their own accounts, I want them to be able to
// work" - he does not want to be bothered, the team should run by itself). New loads go out under
// the teammate's own code, from the teammate's TMS and bot. Tested in teamAutoExport.test.js.

// New loads wait this long with no further change before they export, so a list that arrives in
// several pieces goes out as one export.
export const TEAM_EXPORT_SETTLE_MS = 90 * 1000;

// Accounts a teammate's TMS exports by itself:
//  - shared with them by the TMS owner (Daniel), minus the ones Daniel's own TMS already exports
//    (ownerExports), so nothing is posted twice;
//  - their own accounts (not shared, or shared by them). Hand-added loads there stay manual.
// An account another teammate shares with them is left to that teammate's TMS. Daniel's TMS
// (userId === ownerId) never exports this way.
// Teammates whose TMS never exports by itself (Daniel 2026-12-04: "I do not want agency ANP to
// auto export" - ANP is Olga Castro). They still export by hand with the Export button.
export const NO_TEAM_AUTO_EXPORT_CODES = ['ANP'];
// Any AMERI 18347 account ("AMERI 18347- ATZ", "americo 18347", "AMERI 18347").
const isAmeriAccountName = name => /^AMERI(?:CO)?18347/.test(String(name || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));

// Coolmore (Daniel 2026-12-13: SNB gets all the COOLM van loads, exported automatically; "only vans"):
// of the COOLM sections Daniel shares, a teammate's TMS exports only VAN by itself. Flatbed, reefer
// and hazmat stay manual.
const isCoolmNonVan = name => /^COOLM\b/i.test(String(name || '').trim()) && !/\bVAN\b/i.test(String(name || ''));

// A teammate's list the OWNER posts for now (Daniel 2026-12-14: "we're still waiting for his code to be
// fully set up on Landstar ... anything from 0-450 from the vans is gonna be posted under my code using his
// number"): AHP's list goes up from Daniel's TMS under Daniel's code, with AHP's call-back phone (the
// list's customer rule). AHP's own TMS exports nothing from it meanwhile. Take the name out when AHP's
// code works on Landstar.
export const OWNER_POSTS_FOR = ['R X O 2429200 - AHP'];
const nameKey = name => String(name || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export const ownerPostsFor = name => OWNER_POSTS_FOR.some(item => nameKey(item) === nameKey(name));
// Shared lists a teammate's TMS never exports by itself; Daniel exports them from his TMS as usual, under ANQ with the
// teammate's phone (Daniel 2026-12-16: Nolan VAN shared with AHP, "still post under my code with his phone number"; AHP's
// TMS was auto-exporting it under AHP, which has no working Landstar code yet).
export const TEAMMATE_NEVER_EXPORTS = ['Nolan 965974 - VAN'];
const teammateNeverExports = name => TEAMMATE_NEVER_EXPORTS.some(item => nameKey(item) === nameKey(name));
// The loads of such a list Daniel's TMS still has to post: open, pickup not past, not taken off Landstar,
// and not already posted under one of his codes (a load AHP's TMS marked "exported" was never posted:
// his bot has no working code). Each load once per session.
// "Posted under his code" means a posting that is still his: the code on its posting record AND the
// load still marked exported (Daniel 2026-12-15, "did AHP get all his loads": 17 AHP loads fell off
// Landstar on 12/14, the repost check cleared their export marks to post them again, but they kept the
// old ANQ posting record and this rule skipped them for good). A new day's import clears the mark too.
export function getOwnerPostLoads(orders, ownCodes = [], tried = new Set(), now = Date.now()) {
  const mine = new Set(ownCodes.map(code => String(code || '').trim().toUpperCase()).filter(Boolean));
  const postedByMe = load => mine.has(String(load.landstarPosting?.code || '').trim().toUpperCase())
    && Boolean(load.landstarExportedAt) && !isStaleUnconfirmedExport(load, now);
  return (orders || []).filter(load => load
    && String(load.status || '').trim().toUpperCase() === 'OPEN'
    && !load.landstarRemoval
    && !isPickupPast(load, now)
    && !postedByMe(load)
    && !tried.has(String(load.id)));
}

// A shared account whose new loads a teammate's TMS exports by itself (the rule below for shared
// accounts), so its postings are up under that teammate's code, not the owner's (12/14: the owner's
// board copy must leave them alone; src/lib/boardPostings.js isForeignPosting).
export function isTeammateAutoExported(name, { ownerExports = () => false } = {}) {
  return !isAmeriAccountName(name) && !ownerExports(name) && !isCoolmNonVan(name) && !ownerPostsFor(name) && !teammateNeverExports(name);
}

// A teammate's TMS holds its automatic exports while its bot is not running (Daniel 2026-12-14: "make
// sure everybody's imports and exports are working properly"; AHP's TMS had marked 2,400 loads as
// exported with his bot off, so none was on Landstar, and the bot never posts a file from before
// today). The loads stay as they are and go out by themselves once the bot runs. Only on a browser
// that has seen its bot running before: some never reach the bot at all (Jorge's Chrome), and those
// keep exporting as before.
export const holdTeamExport = ({ state = '', everOn = false } = {}) => Boolean(everOn) && state === 'off';

// An export from an earlier day that Landstar never confirmed: no confirmation, no Landstar #, no
// error to fix first. Its file is set aside by the bot, never posted late (bot/stale-exports.js), so
// the load would stay "exported" for good (12/14: 12 of Ivan's loads exported at 10:33 PM with his bot
// off; 829 of AHP's from the day before). It exports again, once a day at most.
export function isStaleUnconfirmedExport(load, now = Date.now()) {
  const exportedAt = Date.parse(load?.landstarExportedAt || '');
  if (!Number.isFinite(exportedAt)) return false;
  if (load.landstarConfirmedAt || load.landstarLoadId || load.landstarOffBoardAt || load.landstarError || load.exportError) return false;
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  return exportedAt < today.getTime();
}

export function getTeamAutoExportAccounts({ userId, ownerId, sharedCustomers, brokers, ownerExports = () => false, postingCode = '' }) {
  if (!userId || !ownerId || userId === ownerId) return [];
  if (NO_TEAM_AUTO_EXPORT_CODES.includes(String(postingCode || '').trim().toUpperCase())) return [];
  const accounts = [];
  for (const name of brokers || []) {
    // AMERI never exports by itself, in anyone's TMS (Daniel 2026-12-04): only with the Export button.
    if (isAmeriAccountName(name)) continue;
    const shared = sharedCustomers?.[name];
    if (!shared || shared.isOwner) accounts.push({ account: name, own: true });
    else if (shared.ownerId === ownerId && !ownerExports(name) && !isCoolmNonVan(name) && !ownerPostsFor(name) && !teammateNeverExports(name)) accounts.push({ account: name, own: false });
  }
  return accounts;
}

// The last date in a pickup window ("12/01/2026 0800 - 12/04/2026 1500") is before today.
export function isPickupPast(load, now = Date.now()) {
  const dates = [...String(load?.pickupTime || '').matchAll(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/g)];
  if (!dates.length) return false;
  const [, month, day, year] = dates[dates.length - 1];
  const last = new Date(year.length === 2 ? 2000 + Number(year) : Number(year), Number(month) - 1, Number(day));
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  return last.getTime() < today.getTime();
}

// Open loads never posted (or exported on an earlier day and never confirmed: isStaleUnconfirmedExport),
// not taken off Landstar, pickup not past, and not tried yet this
// session (a load whose export failed is not retried in a loop; it waits for the next TMS start).
// skipHandAdded: in a teammate's own accounts a load typed by hand is exported by hand.
export function getLoadsToAutoExport(orders, tried = new Set(), { skipHandAdded = false, now = Date.now() } = {}) {
  return (orders || []).filter(load => load
    && String(load.status || '').trim().toUpperCase() === 'OPEN'
    && (!load.landstarExportedAt || isStaleUnconfirmedExport(load, now))
    && !load.landstarRemoval
    && !(skipHandAdded && load.manualEntry)
    && !isPickupPast(load, now)
    && !tried.has(String(load.id))
    // Exported 3 times today already: not again by itself (src/lib/exportGuard.js, 12/16).
    && !overExportLimit(load, now));
}

// The owner's TMS exports every account by itself (Daniel 2026-12-16: "you can automatically turn exports for every account
// on"; "don't auto export the UPS loads"; "you can export the AMERI ... but don't post it on Landstar until I have a rate").
// Only the loads not up under his code (getOwnerPostLoads), so a list imported again exports only its new loads, and only
// loads with a rate (Nolan: "only export loads that have rates"). Left out: UPS, lists a teammate's TMS posts under their own
// code (postedByOthers), paused accounts, everything while he is away from the office, and from 7 PM to 6 AM every account
// but AMERI (the nightly reset, bot/nightly-rxo.js).
export const NIGHT_HOLD_FROM_HOUR = 19;
export const NIGHT_HOLD_UNTIL_HOUR = 6;
export const inNightHold = (now = Date.now()) => { const hour = new Date(now).getHours(); return hour >= NIGHT_HOLD_FROM_HOUR || hour < NIGHT_HOLD_UNTIL_HOUR; };
const hasRate = load => Number(String(load?.rateInput ?? '').replace(/[$,]/g, '')) > 0;

export function ownerAutoExportAccounts(brokers, { isUps = () => false, postedByOthers = () => false, paused = [], away = false, isAmeri = isAmeriAccountName, now = Date.now() } = {}) {
  if (away) return [];
  const night = inNightHold(now);
  // Para posts overnight too (Daniel 2026-12-16: Para stays on the board at 7 PM).
  return (brokers || []).filter(account => !isUps(account) && !postedByOthers(account) && !paused.includes(account) && (!night || isAmeri(account) || /^\s*para\b/i.test(String(account))));
}

export function ownerAutoExportLoads(orders, ownCodes = [], tried = new Set(), now = Date.now()) {
  return getOwnerPostLoads(orders, ownCodes, tried, now).filter(load => hasRate(load) && !overExportLimit(load, now));
}

// AMERI loads still open with no rate: they post on DAT but wait for a rate before Landstar; Daniel is told once per load.
export function ameriLoadsWithoutRate(ordersMap, notified = new Set(), now = Date.now()) {
  return Object.entries(ordersMap || {}).filter(([name]) => isAmeriAccountName(name))
    .flatMap(([customer, loads]) => (loads || []).filter(load => load && String(load.status || '').trim().toUpperCase() === 'OPEN'
      && !hasRate(load) && !isPickupPast(load, now) && !notified.has(`${customer}|${load.id}`)).map(load => ({ customer, load })));
}
