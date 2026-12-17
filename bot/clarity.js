// Paramount tracking: reads Landstar Clarity (read-only) for loads booked in the TMS.
//
// The TMS sends the booked Paramount loads it is tracking (status-server.js POST /tracking
// -> tracking-watch.json): { key, customer, loadId, truck, pickupCity, pickupState }.
// Every few minutes the bot opens Clarity's freight list, finds each load's freight bill
// (same tractor number, bill-to customer Paramount), opens the freight bill page and
// reports back through GET /status (trackingResults): the customer tracking link from the
// page's "Share Tracking" box, the pickup ETA, and when the truck arrived at / left the
// shipper. Nothing in Clarity is clicked or changed.
//
//   node clarity.js     <- check once by hand (stop the bot first)

const CLARITY = 'https://clarity.landstaronline.com';

const digits = value => String(value || '').replace(/\D/g, '').replace(/^0+/, '');
const lower = value => String(value || '').toLowerCase().replace(/[^a-z]/g, '');

// Bill-to customer names in Clarity for the customers the TMS tracks.
// "any": every other customer (driver emails), matched by truck number alone.
const BILL_TO = { paramount: /paramount/i, rxo: /\br\s*x\s*o\b/i, any: /[\s\S]*/ };

// The freight bill in Clarity's list for a booked TMS load: same tractor number and the
// customer's bill-to (Paramount unless the TMS says RXO or any). With several, the one
// picking up in the load's pickup city wins.
// Another shipment of the same truck days away from the TMS load's pickup is not this load
// (review 2026-12-08: a 12/07 load took the same truck's 12/01 freight bill).
const PICKUP_TOLERANCE_MS = 2 * 86400000;
function pickupDateMatches(scheduledStart, watched) {
  const ours = Date.parse(watched?.pickupAt);
  const theirs = Date.parse(scheduledStart);
  return !Number.isFinite(ours) || !Number.isFinite(theirs) || Math.abs(ours - theirs) <= PICKUP_TOLERANCE_MS;
}

// A freight bill picking up in another city that a second booked load of the same truck picks up in belongs to that load
// (Daniel 2026-12-16: one truck on Para 2298548 Spartanburg -> Colquitt and 2298550 Colquitt -> Spartanburg; before the
// second bill was in Clarity, both loads took 7742381).
function belongsToOtherLoad(pickupCity, watched, watchList = []) {
  const city = lower(pickupCity);
  if (!city || !lower(watched.pickupCity) || city === lower(watched.pickupCity)) return false;
  return watchList.some(other => other !== watched && other.key !== watched.key && digits(other.truck) === digits(watched.truck) && lower(other.pickupCity) === city);
}

function matchClarityLoad(list, watched, watchList = []) {
  const truck = digits(watched.truck);
  if (!truck) return null;
  const billTo = BILL_TO[watched.billTo] || BILL_TO.paramount;
  const candidates = (list || []).filter(item => digits(item.tractorId) === truck
    && billTo.test(item.freight?.billToCustomer || '')
    && pickupDateMatches(item.origin?.scheduled?.start, watched)
    && !belongsToOtherLoad(item.origin?.location?.city, watched, watchList));
  if (candidates.length <= 1) return candidates[0] || null;
  const city = lower(watched.pickupCity);
  const sameCity = candidates.filter(item => city && lower(item.origin?.location?.city) === city);
  const pool = sameCity.length ? sameCity : candidates;
  // Newest pickup first: an old finished load with the same truck shouldn't win.
  return [...pool].sort((a, b) => Date.parse(b.origin?.scheduled?.start || 0) - Date.parse(a.origin?.scheduled?.start || 0))[0];
}

const ARRIVED_CODES = new Set(['X3', 'AA']);
const DEPARTED_CODES = new Set(['AF', 'CP', 'X6']);

// Clarity gives stop points as latitude/longitude and list points as geoCoordinates [lng, lat].
function geoPoint(location) {
  if (!location) return null;
  const [lngFromList, latFromList] = Array.isArray(location.geoCoordinates) ? location.geoCoordinates : [];
  const lat = Number(location.latitude ?? latFromList);
  const lng = Number(location.longitude ?? lngFromList);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return null;
  return { lat, lng };
}

function statusTime(update) {
  return update?.mulesoftStatusUpdate?.statusDateTime || update?.timestamp || null;
}

// A delivery time before an earlier step of the same load (receiver check-in, leaving or
// reaching the shipper) is not real: Clarity sometimes gives the appointment. null then.
function deliveredTime(time, earlier) {
  const at = Date.parse(time);
  if (!Number.isFinite(at)) return null;
  return earlier.map(Date.parse).some(before => Number.isFinite(before) && at < before) ? null : time;
}

// What the TMS needs from a freight bill: pickup ETA, arrived / left the shipper, delivery ETA.
function summarizeClarityLoad(detail, listItem = {}) {
  const stops = Array.isArray(detail?.stops) ? detail.stops : [];
  const pickup = stops.find(stop => /pick/i.test(stop.stopTypeCode || '')) || stops[0] || null;
  const delivery = [...stops].reverse().find(stop => /deliver|drop|consign/i.test(stop.stopTypeCode || '')) || stops[stops.length - 1] || null;
  const updates = Array.isArray(pickup?.statusUpdates) ? pickup.statusUpdates : [];
  const codeOf = update => String(update?.mulesoftStatusUpdate?.status?.code || '').toUpperCase();
  const textOf = update => `${update?.description || ''} ${update?.mulesoftStatusUpdate?.status?.description || ''}`;
  const arrived = updates.find(update => ARRIVED_CODES.has(codeOf(update)) || /\barriv/i.test(textOf(update)) && !/estimated/i.test(textOf(update)));
  // A bare "completed" can be a completed check-in; only a completed loading counts.
  const departed = updates.find(update => DEPARTED_CODES.has(codeOf(update)) || /depart|picked up|\bloaded\b|completed loading/i.test(textOf(update)) && !/estimated/i.test(textOf(update)));
  const nextStopId = String(listItem.nextStop?.id || detail?.nextStop?.id || '');
  const eta = listItem.eta?.estimate || null;
  const pickupDone = Boolean(pickup?.isComplete) || Boolean(departed);
  // Delivered: the delivery stop is complete, or a "delivered" status (EDI D1 / CD).
  const deliveryUpdates = delivery && delivery !== pickup && Array.isArray(delivery.statusUpdates) ? delivery.statusUpdates : [];
  const delivered = deliveryUpdates.find(update => ['D1', 'CD'].includes(codeOf(update))
    || /delivered|completed unloading/i.test(textOf(update)) && !/estimated/i.test(textOf(update)));
  const deliveryDone = Boolean(delivery && delivery !== pickup && (delivery.isComplete || delivered));
  const arrivedReceiver = deliveryUpdates.find(update => ARRIVED_CODES.has(codeOf(update))
    || /\barriv/i.test(textOf(update)) && !/estimated/i.test(textOf(update)));
  const location = stop => (stop?.location ? `${stop.location.city || ''}, ${stop.location.state?.code || stop.location.state || ''}`.replace(/^, |, $/g, '') : '');
  // The truck's last ping: the freight list has it (actualDate), and so does the freight bill
  // page itself (timestamp). Loads opened directly have only the page's, so use the newer one.
  const pingTime = ping => Date.parse(ping?.actualDate || ping?.timestamp || '') || 0;
  // No ping yet, Clarity sends an empty shell ({ state: {}, country: {} }): not a location.
  const hasPlace = ping => Boolean(ping && (geoPoint(ping) || (typeof ping.city === 'string' && ping.city.trim())));
  const lastPing = [listItem.lastLocation, detail?.lastLocation].filter(hasPlace)
    .sort((a, b) => pingTime(b) - pingTime(a))[0] || null;
  const operator = (pickup?.operators || [])[0]?.displayName
    || [listItem.operator?.firstName, listItem.operator?.lastName].filter(Boolean).join(' ');
  return {
    freightBill: String(detail?.freightBillNumber || detail?.id || listItem.orderId || ''),
    driver: operator || '',
    pickupCity: location(pickup),
    deliveryCity: location(delivery),
    pickupTimezone: pickup?.timezone || listItem.origin?.location?.timezone || '',
    deliveryTimezone: delivery?.timezone || listItem.destination?.location?.timezone || '',
    pickupScheduled: pickup?.scheduled?.start || listItem.origin?.scheduled?.start || null,
    deliveryScheduled: delivery?.scheduled?.start || listItem.destination?.scheduled?.start || null,
    // The ETA in the list is for the next stop.
    pickupEta: !pickupDone && pickup && nextStopId === String(pickup.id) ? eta : null,
    deliveryEta: pickupDone && delivery && nextStopId === String(delivery.id) ? eta : null,
    etaStatus: listItem.eta?.status || '',
    arrivedShipperAt: statusTime(arrived) || null,
    // Done with no departure time recorded: 'done' (the TMS shows no time for it).
    leftShipperAt: pickupDone || deliveryDone ? (statusTime(departed) || 'done') : null,
    deliveredAt: deliveryDone ? (deliveredTime(statusTime(delivered), [statusTime(arrivedReceiver), statusTime(departed), statusTime(arrived)]) || 'done') : null,
    // Clarity has a delivered status (EDI D1 / CD), not only the stop marked complete: the stop
    // is marked complete when the driver checks in at the receiver, hours before he is unloaded,
    // so the TMS counts "done" alone as at the receiver, not delivered (2026-12-08).
    deliveredStatus: Boolean(delivered),
    lastLocation: lastPing ? [lastPing.city, typeof lastPing.state === 'string' ? lastPing.state : lastPing.state?.code].filter(Boolean).join(', ') : '',
    lastLocationAt: lastPing ? lastPing.actualDate || lastPing.timestamp || null : null,
    // Arrived at the receiver (delivery check-in); deliveredAt is the check-out.
    arrivedReceiverAt: statusTime(arrivedReceiver) || null,
    // GPS points {lat, lng} for the 10-mile check on check-in / check-out emails.
    truckPoint: geoPoint(lastPing),
    pickupPoint: geoPoint(pickup?.location) || geoPoint(listItem.origin?.location),
    deliveryPoint: geoPoint(delivery?.location) || geoPoint(listItem.destination?.location)
  };
}

function trackingLinkFromToken(token) {
  return token ? `${CLARITY}/customer?token=${encodeURIComponent(token)}` : '';
}

// Opens a Clarity page and returns the JSON of the first response whose URL matches.
async function openAndCapture(page, url, patterns, timeout = 45000) {
  const captured = {};
  const waiters = patterns.map(([name, regex]) => page.waitForResponse(
    response => regex.test(response.url()) && response.request().method() === 'GET' && response.ok(),
    { timeout }
  ).then(async response => { captured[name] = await response.json().catch(() => null); }).catch(() => {}));
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await Promise.all(waiters);
  return captured;
}

// Tractor numbers and bill-to of freight bills opened directly (dispatched loads that aren't in
// Clarity's freight list yet), so a bill that belongs to no watched truck isn't opened every time.
const openedBills = new Map();

// Tractor numbers on a freight bill's detail (load level and every stop).
function tractorsOf(detail) {
  const ids = [...(detail?.tractors || []), ...(detail?.stops || []).flatMap(stop => stop.tractors || [])]
    .map(tractor => digits(tractor?.id || tractor?.tractorId || tractor));
  return [...new Set(ids.filter(Boolean))];
}

// A dispatched freight bill opened directly matches a watched load: same truck and bill-to.
function billMatchesWatched(info, watched) {
  const billTo = BILL_TO[watched.billTo] || BILL_TO.paramount;
  return info.tractors.includes(digits(watched.truck)) && billTo.test(info.customer || '');
}

// Checks every watched load once. Returns [{ key, ok, ...summary, trackingLink } | { key, ok:false, message }].
// candidateBills: freight bills from Daniel's "BCO Load Detail" emails, opened directly when a
// watched truck isn't in Clarity's freight list (a load dispatched before pickup can be missing).
async function checkTracking(context, watchList, { log = console.log, candidateBills = [] } = {}) {
  if (!watchList.length) return [];
  const page = await context.newPage();
  const results = [];
  const openFreightBill = async freightBill => {
    const captured = await openAndCapture(page, `${CLARITY}/freight/${freightBill}`, [
      ['detail', new RegExp(`/api/load/${freightBill}(\\?|$)`)],
      ['share', /\/api\/viewonly\/generate/]
    ]);
    let link = trackingLinkFromToken(captured.share?.token);
    if (!link) {
      // Read the Share Tracking box as the page shows it.
      link = await page.locator('input[value*="/customer?token="], a[href*="/customer?token="]').first()
        .evaluate(el => el.value || el.href).catch(() => '');
    }
    if (captured.detail) {
      openedBills.set(String(freightBill), { tractors: tractorsOf(captured.detail), customer: captured.detail.customer?.name || '', at: Date.now() });
    }
    return { detail: captured.detail, link };
  };
  try {
    // Ask the list page for more rows than its default 25, so every active load is there.
    await page.route(/clarity\.landstaronline\.com\/api\/load\?/, route => {
      const url = route.request().url().replace(/pageSize=\d+/, 'pageSize=200');
      route.continue({ url });
    });
    const { list } = await openAndCapture(page, `${CLARITY}/freight/list`, [['list', /\/api\/load\?/]], 90000);
    if (!list) throw new Error('Clarity did not load the freight list (signed out?)');
    const rows = Array.isArray(list.data) ? list.data : [];
    log(`  Clarity: ${rows.length} freight bill(s) listed.`);
    // Truck and driver per freight bill, for loads booked on the Landstar website (clarity-freight.js).
    try { require('./clarity-freight').saveClarityFreight(rows); } catch (error) { log(`  ! Could not save Clarity trucks: ${error.message}`); }
    const listed = new Set(rows.map(row => String(row.orderId)));
    for (const watched of watchList) {
      const match = matchClarityLoad(rows, watched, watchList);
      const stopCity = detail => (detail?.stops || []).find(stop => /pick/i.test(stop.stopTypeCode || ''))?.location?.city;
      let freightBill = match ? String(match.orderId) : '';
      let opened = null;
      if (!match && watched.freightBill) {
        // Found before but gone from the list (Clarity drops loads near or after delivery):
        // open that freight bill directly, as long as it still carries this truck.
        const result = await openFreightBill(watched.freightBill);
        const info = openedBills.get(String(watched.freightBill));
        const pickupStop = (result.detail?.stops || []).find(stop => /pick/i.test(stop.stopTypeCode || ''));
        if (result.detail && info && (!watched.truck || !info.tractors.length || info.tractors.includes(digits(watched.truck)))
          && pickupDateMatches(pickupStop?.scheduled?.start, watched) && !belongsToOtherLoad(stopCity(result.detail), watched, watchList)) {
          freightBill = String(watched.freightBill);
          opened = result;
        }
      }
      if (!freightBill && digits(watched.truck)) {
        // Not in the list: try the freight bills Daniel just dispatched (BCO Load Detail emails).
        // (An approved carrier's load has no truck to look for: only its own freight bill is opened.)
        for (const bill of candidateBills.map(String).filter(item => /^\d{5,}$/.test(item) && !listed.has(item))) {
          const known = openedBills.get(bill);
          // Re-read a non-matching bill after 30 minutes (the truck may be assigned since).
          if (known && Date.now() - known.at < 30 * 60 * 1000 && !billMatchesWatched(known, watched)) continue;
          const result = await openFreightBill(bill);
          const info = openedBills.get(bill);
          const pickupStop = (result.detail?.stops || []).find(stop => /pick/i.test(stop.stopTypeCode || ''));
          if (result.detail && info && billMatchesWatched(info, watched) && pickupDateMatches(pickupStop?.scheduled?.start, watched)
            && !belongsToOtherLoad(stopCity(result.detail), watched, watchList)) {
            freightBill = bill;
            opened = result;
            break;
          }
        }
      }
      if (!freightBill) {
        results.push({ key: watched.key, customer: watched.customer, loadId: watched.loadId, ok: false, message: `No ${watched.billTo === 'rxo' ? 'RXO ' : watched.billTo === 'any' ? '' : 'Paramount '}freight bill with truck ${watched.truck} in Clarity yet.` });
        continue;
      }
      const { detail, link } = opened || await openFreightBill(freightBill);
      if (!detail) {
        results.push({ key: watched.key, customer: watched.customer, loadId: watched.loadId, ok: false, message: `Could not read freight bill ${freightBill} in Clarity.` });
        continue;
      }
      const captured = { detail };
      const summary = summarizeClarityLoad(captured.detail, match || {});
      log(`  ${watched.customer} #${watched.loadId}: freight bill ${freightBill}${summary.leftShipperAt ? ', left shipper' : summary.arrivedShipperAt ? ', at shipper' : ''}.`);
      if (!summary.truckPoint) log('    No GPS ping from this truck in Clarity yet (the 10-mile check is skipped for it).');
      results.push({ key: watched.key, customer: watched.customer, loadId: watched.loadId, ok: true, trackingLink: link, ...summary, freightBill });
    }
  } finally {
    await page.close().catch(() => {});
  }
  return results;
}

module.exports = { belongsToOtherLoad, pickupDateMatches, matchClarityLoad, summarizeClarityLoad, trackingLinkFromToken, checkTracking, tractorsOf, billMatchesWatched };

if (require.main === module) {
  (async () => {
    const path = require('path');
    const { chromium } = require('playwright');
    const { openBoard } = require('./rate-check');
    const { readTrackingWatch } = require('./status-server');
    const context = await chromium.launchPersistentContext(path.join(__dirname, 'browser-profile'), { headless: false, viewport: null });
    await openBoard(context, console.log);
    const results = await checkTracking(context, readTrackingWatch());
    console.log(JSON.stringify(results, null, 1));
    await context.close();
  })().catch(error => { console.error(error.message); process.exit(1); });
}
