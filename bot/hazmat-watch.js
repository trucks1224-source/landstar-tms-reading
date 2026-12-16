// Keeps eligible PARA and RXO postings competitive, checking hazmat first.
//
// Every 15 minutes, the bot searches the Landstar board for other agencies' postings
// on the same lane and pickup date with a matching trailer type, exactly like the
// upload-time rate check. When another agency pays the same or more, the posting is
// raised to their rate + $25 through Landstar's own Edit form (Save Changes).
//
// Run on its own (stop the bot first):
//   node hazmat-watch.js          <- report only, changes nothing
//   node hazmat-watch.js --apply  <- also raises the rates

const path = require('path');
const { listPostings } = require('./dedupe');
const {
  openBoard, searchBoard, sameCity, getTrailerGroups, boardPickupDate, OWN_POSTING_CODES, OUTBID_BY, isSameLoadNearby
} = require('./rate-check');
const { capRaise, readHistory, hasBeaten, recordBeaten } = require('./raise-history');
const { TEAM_POSTING_CODES } = require('./team-codes');
const { setStatus, reportRateRaise } = require('./status-server');

// What the TMS needs to find the load and show the raise: the same posting details the TMS
// saved when it exported the load (origin ZIP, destination ZIP, pickup end, weight).
function rateRaiseReport(posting, raise) {
  return {
    landstarLoadId: String(posting.LoadId),
    posting: {
      originZip: String(posting.OriginZipCode || '').trim(),
      destZip: String(posting.DestinationZipCode || '').trim(),
      pickupThru: String(posting.PickupThruDateForDisplay || '').trim(),
      weight: Number(posting.Weight) || 0
    },
    lane: `${posting.OriginCityStateForDisplay || ''} -> ${posting.DestinationCityStateForDisplay || ''}`.trim(),
    from: raise.from,
    to: raise.to,
    competitor: raise.top?.Agency || '',
    competitorRate: Number(raise.top?.TotalRevenue) || 0,
    hazmat: isHazmatPosting(posting),
    ...(raise.capped ? { capped: true, wanted: raise.wanted } : {})
  };
}
const { uploadedSignatures, postingSignature } = require('./bot-postings');

const clean = value => String(value ?? '').trim().toUpperCase();
const eligibleExport = name => /^Landstar_Bulk_(?:Para_1522166|R_X_O_2429200)(?:_|\.xlsx$)/i.test(name);
const isHazmatPosting = load => clean(load.CommodityCode) === 'HAZMAT'
  && clean(load.SourceSystemID) === 'PORTAL'
  && OWN_POSTING_CODES.includes(clean(load.Agency));

// Daniel 2026-11-27: "make sure I'm the highest paid on the board for hazmat loads" - every
// hazmat posting the bot uploaded is checked, whatever the customer, except accounts whose rate
// is fixed by the customer (AMERI's contract rates, CH's own rate, Nolan's DAT rate: Daniel 2026-12-09
// "we cannot go over the posted rate on DAT even if other agents have it posted higher").
const fixedRateExport = name => /^Landstar_Bulk_(?:AMERI(?:CO)?_18347|CH_593772|Nolan_965974)(?:_|\.xlsx$)/i.test(name);

function selectRateWatchPostings(postings, eligible, other, hazmatEligible = new Set(), fixedRate = new Set()) {
  return postings.filter(posting => {
    const signature = postingSignature(posting);
    if (clean(posting.SourceSystemID) !== 'PORTAL' || !OWN_POSTING_CODES.includes(clean(posting.Agency))) return false;
    if (eligible.has(signature) && !other.has(signature)) return true;
    return isHazmatPosting(posting) && hazmatEligible.has(signature) && !fixedRate.has(signature);
  }).sort((a, b) => Number(isHazmatPosting(b)) - Number(isHazmatPosting(a)));
}

// Other agencies' postings that compete with `mine` (same lane, pickup date and trailer group).
// A teammate's posting (bot/team-codes.js) is never competition: the team never outbids itself.
function findCompetitors(mine, boardLoads, trailerGroup, ownCodes = OWN_POSTING_CODES) {
  const own = new Set([...ownCodes, ...TEAM_POSTING_CODES].map(clean));
  const myGroups = new Set((mine.TrailerTypes || []).map(t => trailerGroup(t)));
  const sameZipOrCity = (zip, city, myZip, myCity) =>
    (clean(zip) && clean(zip) === clean(myZip)) || sameCity(city, myCity) || clean(city) === clean(myCity);
  return boardLoads.filter(b =>
    !own.has(clean(b.Agency))
    && b.LoadId !== mine.LoadId
    && boardPickupDate(b) === boardPickupDate(mine)
    && clean(b.OriginState) === clean(mine.OriginState)
    && clean(b.DestinationState) === clean(mine.DestinationState)
    && ((sameZipOrCity(b.OriginZipCode, b.OriginCity, mine.OriginZipCode, mine.OriginCity)
      && sameZipOrCity(b.DestinationZipCode, b.DestinationCity, mine.DestinationZipCode, mine.DestinationCity))
      // The same load re-posted from neighboring towns to hide it (rate-check.js isSameLoadNearby).
      || isSameLoadNearby({
        originZip: mine.OriginZipCode, originCity: mine.OriginCity, originState: mine.OriginState,
        destZip: mine.DestinationZipCode, destCity: mine.DestinationCity, destState: mine.DestinationState, weight: mine.Weight
      }, b))
    && (b.TrailerTypes || []).some(t => myGroups.has(trailerGroup(t)))
    && Number(b.TotalRevenue) > 0);
}

// The raise for one posting, or null when it already pays the most on its lane.
// The first raise on a load has no limit; once it was raised before (`beatenBefore`), any later
// bump, by any agency code, stops at +$1,500 and is marked capped (agencies use several codes).
// Since 2026-12-16 such a bump over +$1,500 is not raised at all: it is held for Daniel's OK in the TMS ("let me know so I
// can approve if there are more than $1500"), unless he already approved that rate (approvedRate, bot/approved-raises.js).
function planRaise(mine, competitors, outbidBy = OUTBID_BY, beatenBefore = () => false, approvedRate = () => 0) {
  const top = competitors.reduce((best, b) => (!best || Number(b.TotalRevenue) > Number(best.TotalRevenue) ? b : best), null);
  if (!top || Number(top.TotalRevenue) < Number(mine.TotalRevenue)) return null;
  const wanted0 = Number(top.TotalRevenue) + outbidBy;
  const comeback = beatenBefore(mine.LoadId, top.Agency);
  const { capped, wanted } = comeback ? capRaise(mine.TotalRevenue, wanted0) : { capped: false };
  if (!capped) return { loadId: mine.LoadId, from: Number(mine.TotalRevenue), to: wanted0, top };
  if (Number(approvedRate(mine.LoadId)) >= wanted) return { loadId: mine.LoadId, from: Number(mine.TotalRevenue), to: wanted, top, approved: true };
  return { loadId: mine.LoadId, from: Number(mine.TotalRevenue), to: wanted, top, held: true, wanted };
}

// "$8,275.00" -> 8275
const moneyValue = text => Number(String(text ?? '').replace(/[^0-9.]/g, ''));

// Every number in a saved request body, to confirm the new rate is really in it.
function numbersIn(value, out = []) {
  if (value && typeof value === 'object') Object.values(value).forEach(v => numbersIn(v, out));
  else if (value !== null && value !== '' && Number.isFinite(Number(value))) out.push(Number(value));
  return out;
}

// Changes one posting's flat rate with the portal's Edit form; true when Landstar saved it.
// The rate is typed key by key (a value set directly is not always picked up by Landstar's
// form, which then saved the old rate + $0.01 instead of the raise, 2026-11-23), checked in
// the box before saving, and checked again in the request Landstar receives.
async function raisePostingRate(context, loadId, rate, log) {
  const page = await context.newPage();
  try {
    let saved = null;
    let sentBody = null;
    page.on('response', response => {
      if (/\/loadboards\/v1\/availableLoad$/.test(response.url()) && response.request().method() === 'PATCH') {
        saved = response.status();
        try { sentBody = JSON.parse(response.request().postData() || 'null'); } catch { sentBody = null; }
      }
    });
    await page.goto(`https://portal.landstaronline.com/agent/detail/PORTAL/${loadId}/LRGR`, { waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForURL(/portal\.landstaronline\.com\/agent\/detail/, { timeout: 60000 }).catch(() => {});
    await page.getByRole('button', { name: /^\s*edit\s*$/i }).first().click({ timeout: 30000 });
    const flat = page.locator('input[formcontrolname="flatRate"]');
    await flat.waitFor({ timeout: 30000 });
    // Landstar's rate box reformats typed digits (typing 1945 left "$1760.02", 2026-11-23), so
    // try a few ways to enter the rate and keep the first one the box really shows.
    // A posting with a flat fuel surcharge (Daniel 2026-12-05: rate = linehaul, fuel separate) keeps
    // its fuel: the raise is to the total, so the rate box gets the total minus that fuel.
    let fuel = 0;
    try {
      const fuelBox = page.locator('input[formcontrolname="fuelAccessorialFlatRate"]');
      if (await fuelBox.count()) fuel = moneyValue(await fuelBox.inputValue()) || 0;
    } catch { fuel = 0; } // no fuel box to read: the posting has no flat fuel
    const target = Math.round((Number(rate) - fuel) * 100) / 100;
    if (!(target > 0)) throw new Error(`Load #${loadId}: the fuel ($${fuel}) is more than the new total $${rate}; nothing was saved.`);
    const shows = async () => moneyValue(await flat.inputValue().catch(() => ''));
    const tried = [];
    const ways = [
      ['typed', async () => {
        await flat.click();
        await flat.press('Control+A');
        await flat.press('Backspace');
        await flat.pressSequentially(String(target), { delay: 40 });
      }],
      ['cleared then typed with cents', async () => {
        await flat.click({ clickCount: 3 });
        await flat.press('Delete');
        for (let i = 0; i < 12; i += 1) await flat.press('Backspace');
        await flat.pressSequentially(target.toFixed(2), { delay: 40 });
      }],
      ['set directly', async () => {
        await flat.evaluate((el, value) => {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          el.focus();
          setter.call(el, value);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }, target.toFixed(2));
      }]
    ];
    let entered = false;
    for (const [name, enter] of ways) {
      await enter();
      await flat.blur();
      await page.waitForTimeout(500);
      const value = await shows();
      tried.push(`${name}: $${value}`);
      if (Math.abs(value - target) < 0.005) { entered = true; break; }
    }
    if (!entered) {
      // Evidence for fixing this: what the box is and what each way left in it.
      const box = await flat.evaluate(el => [...el.attributes].map(a => `${a.name}="${a.value}"`).join(' ')).catch(() => '');
      const shot = path.join(__dirname, 'logs', `rate-box-${loadId}.png`);
      await page.screenshot({ path: shot, fullPage: true }).catch(() => {});
      throw new Error(`The rate box for load #${loadId} would not take $${target}${fuel ? ` (total $${rate} with $${fuel} fuel)` : ''} (${tried.join('; ')}); nothing was saved. Box: ${box.slice(0, 400)}. Screenshot: ${shot}`);
    }
    const save = page.getByRole('button', { name: /^\s*save(?:\s+changes)?\s*$/i });
    await save.click({ timeout: 15000 });
    for (let i = 0; i < 30 && saved === null; i += 1) await page.waitForTimeout(500);
    if (saved !== 204) {
      throw new Error(`Landstar did not confirm saving rate for load #${loadId} (${saved === null ? 'no answer; verify before retrying' : `HTTP ${saved}`}).`);
    }
    if (sentBody && !numbersIn(sentBody).some(n => Math.abs(n - target) < 0.005)) {
      throw new Error(`Landstar saved load #${loadId} without the new rate $${rate} (sent: ${JSON.stringify(sentBody).slice(0, 300)}).`);
    }
    return true;
  } finally {
    await page.close().catch(() => {});
  }
}

// Which postings a round looks at first (Daniel 2026-12-16): loads an agent already raised against us (they come back),
// then hazmat, then the soonest pickup. A round stops for the next AMERI pass and carries on, so the late ones still come.
function checkOrder(postings, history = {}) {
  const bumped = posting => Object.keys(history || {}).some(key => key.startsWith(`${posting.LoadId}|`));
  const pickup = posting => { const at = boardPickupDate(posting); const ms = Date.parse(at || ''); return Number.isFinite(ms) ? ms : Infinity; };
  return [...postings].sort((a, b) => Number(bumped(b)) - Number(bumped(a))
    || Number(isHazmatPosting(b)) - Number(isHazmatPosting(a))
    || pickup(a) - pickup(b));
}

// One full pass. Returns the raises made (or planned, without apply).
// shouldYield: checked before each posting; when it returns true the pass stops early and the
// result is marked yielded (raises already saved stay saved; the next pass picks up the rest).
// progress: { done: Set of load IDs } kept by the caller across yields, so a pass that stops for
// new exports carries on where it stopped instead of starting over (Daniel 2026-12-02: a pass of
// ~1,100 postings took over an hour and held every new export the whole time). Cleared when a
// pass finishes. Each call checks at least one posting before it can yield, so it always moves on.
async function checkHazmatRates(context, { apply = true, log = console.log, shouldYield, progress } = {}) {
  setStatus('logged-in', 'Checking board rates: every hazmat load, plus PARA and RXO');
  const board = await openBoard(context, log);
  const eligible = uploadedSignatures(undefined, undefined, { test: eligibleExport });
  const other = uploadedSignatures(undefined, undefined, { test: name => !eligibleExport(name) });
  const hazmatEligible = uploadedSignatures(undefined, undefined, { test: name => !fixedRateExport(name) });
  const fixedRate = uploadedSignatures(undefined, undefined, { test: fixedRateExport });
  const mine = selectRateWatchPostings(await listPostings(board, OWN_POSTING_CODES, log), eligible, other, hazmatEligible, fixedRate);
  if (!mine.length) {
    log('  No verified PARA or RXO postings to check; unmatched or ambiguous postings are left unchanged.');
    return [];
  }
  const trailerGroup = await getTrailerGroups(board);
  const searches = new Map();
  const raises = [];
  const done = progress?.done instanceof Set ? progress.done : null;
  // The loads that matter most first (Daniel 2026-12-16, "smarter and faster"): see checkOrder.
  const todo = checkOrder(done ? mine.filter(posting => !done.has(String(posting.LoadId ?? posting.loadId ?? ''))) : mine, readHistory());
  if (done && todo.length < mine.length) log(`  Rate check continues: ${mine.length - todo.length} of ${mine.length} posting(s) already checked this pass.`);
  let checkedThisCall = 0;
  for (const posting of todo) {
    if (checkedThisCall > 0 && shouldYield && shouldYield()) {
      log(`  PARA/RXO rate check paused for new exports after ${raises.length} raise(s); it continues where it stopped once they are prepared.`);
      raises.yielded = true;
      return raises;
    }
    checkedThisCall += 1;
    if (done) done.add(String(posting.LoadId ?? posting.loadId ?? ''));
    // 🔒 Daniel locked this load at its rate (bot/rate-locks.js): never raised to beat other agents.
    if (require('./rate-locks').isRateLocked(posting.OriginZipCode, posting.DestinationZipCode, boardPickupDate(posting), posting.Weight)) {
      log(`  #${posting.LoadId} ${posting.OriginCityStateForDisplay} -> ${posting.DestinationCityStateForDisplay}: rate locked by Daniel, not raised`);
      continue;
    }
    // Booked in the TMS and posted only so its truck can be assigned (bot/booking-posts.js): the
    // rate is the one agreed with the truck, never raised.
    if (require('./booking-posts').isBookingPost(postingSignature(posting))) {
      log(`  #${posting.LoadId} ${posting.OriginCityStateForDisplay} -> ${posting.DestinationCityStateForDisplay}: booked in the TMS, not raised`);
      continue;
    }
    const date = boardPickupDate(posting);
    const key = `${posting.OriginState}|${posting.DestinationState}|${date}`;
    if (!searches.has(key)) searches.set(key, await searchBoard(board, posting.OriginState, posting.DestinationState, date));
    const history = readHistory();
    const approved = require('./approved-raises').readApproved();
    const raise = planRaise(posting, findCompetitors(posting, searches.get(key), trailerGroup), OUTBID_BY,
      loadId => hasBeaten(history, loadId), loadId => require('./approved-raises').approvedRate(loadId, approved));
    const lane = `${posting.OriginCityStateForDisplay} -> ${posting.DestinationCityStateForDisplay} ${posting.PickupFromDateForDisplay}`;
    if (!raise) continue;
    // Bumped again by more than $1,500: not raised; it waits in the TMS's list for Daniel's OK (12/16).
    if (raise.held) {
      log(`  #${raise.loadId} ${lane}: ${raise.top.Agency} is at $${raise.top.TotalRevenue}, more than $1,500 over your $${raise.from} after your first raise: waiting for your OK in the TMS`);
      if (apply) reportRateRaise({ ...rateRaiseReport(posting, raise), held: true, sweep: true });
      continue;
    }
    log(`  #${raise.loadId} ${lane}${isHazmatPosting(posting) ? ' [HAZMAT]' : ''}: $${raise.from} -> $${raise.to} (${raise.top.Agency} pays $${raise.top.TotalRevenue}${raise.capped ? `; bumped again after our first raise, CAPPED at +$1,500, would have been $${raise.wanted}` : ''})`);
    if (apply) {
      // One load that will not save must not stop the rest of the pass (hazmat first).
      try {
        raise.saved = await raisePostingRate(context, raise.loadId, raise.to, log);
        if (raise.saved) recordBeaten(raise.loadId, raise.top?.Agency);
        reportRateRaise(rateRaiseReport(posting, raise));
      } catch (error) {
        raise.saved = false;
        raise.error = error.message.split('\n')[0];
        log(`    ! not raised: ${raise.error}`);
      }
    }
    raises.push(raise);
  }
  if (done) done.clear();
  const saved = raises.filter(r => r.saved).length;
  const failed = raises.filter(r => r.error).length;
  log(`  Rate check (every hazmat load, plus PARA/RXO): ${mine.length} posting(s) (${mine.filter(isHazmatPosting).length} hazmat), ${raises.length} outbid${apply ? `, ${saved} raised${failed ? `, ${failed} could not be saved` : ''}` : ' (report only)'}.`);
  return raises;
}

module.exports = { checkOrder, checkHazmatRates, findCompetitors, planRaise, isHazmatPosting, raisePostingRate, selectRateWatchPostings, eligibleExport, fixedRateExport, rateRaiseReport };

if (require.main === module) {
  const { chromium } = require('playwright');
  (async () => {
    const context = await chromium.launchPersistentContext(path.join(__dirname, 'browser-profile'), { headless: false, viewport: null });
    await checkHazmatRates(context, { apply: process.argv.includes('--apply') });
    await context.close();
  })().catch(error => {
    console.error(error.message);
    process.exit(1);
  });
}
