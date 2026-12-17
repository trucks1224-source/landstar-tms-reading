// One MercuryGate job for a booked Paramount load (see mercurygate.js for the screens):
//   step "booked":    Customer Reference Number, pickup + drop stops from the rate
//                     confirmation, and the special instructions (tracking notice).
//   step "pickedUp":  upload the rate confirmation PDF as a Customer Confirmation Sheet.
// dryRun = practice: every form is filled and photographed, then cancelled.
//
//   node mercurygate-job.js <order#> <freightBill> [booked|pickedUp] [--save]   (stop the bot first)

const { automaticDispatchEnabled: AUTOMATIC_DISPATCH_ENABLED, rxoReference: RXO_REFERENCE, rxoDelivery: RXO_DELIVERY, voidOnRemoveCapacity: VOID_ON_REMOVE, rxoPickup: RXO_PICKUP, accessorials: ACCESSORIALS, freightBillSync: FREIGHT_BILL_SYNC } = require('./automation-policy.json');
// 🔁 steps "times" and "rate" (Daniel 12/17): a change made on a booked load in the TMS goes onto the freight bill. Own switch.
const SYNC_MODE = ['practice', 'save'].includes(FREIGHT_BILL_SYNC) ? FREIGHT_BILL_SYNC : 'off';
// 💲 step "accessorials" (12/17, Daniel's videos): the charges picked on the TMS load go on the Customer Rate. Own switch: off | practice | save.
const ACCESSORIALS_MODE = ['practice', 'save'].includes(ACCESSORIALS) ? ACCESSORIALS : 'off';
// The pickup stop with its Location Code (Daniel's video 12/16), done with the delivery job: "rxoPickup": off | practice | save.
const PICKUP_MODE = ['practice', 'save'].includes(RXO_PICKUP) ? RXO_PICKUP : 'off';
// 🗑 step "void" (12/16, Daniel's video): Remove capacity in the TMS voids the load in MercuryGate. Own switch: off | practice | save.
const VOID_MODE = ['practice', 'save'].includes(VOID_ON_REMOVE) ? VOID_ON_REMOVE : 'off';
// 🧾 step "reference" (RXO, 12/14): only the Customer Reference Number = the RXO load number. Its own
// switch (automation-policy.json "rxoReference": off | practice | save), apart from automatic dispatch.
const REFERENCE_MODE = ['practice', 'save'].includes(RXO_REFERENCE) ? RXO_REFERENCE : 'off';
// 🧾 step "delivery" (RXO, 12/15, Daniel's recording): the delivery stop's name, street address and
// appointment from RXO's full rate confirmation, only while MercuryGate still shows "TBD" there. Its own
// switch too ("rxoDelivery": off | practice | save).
const DELIVERY_MODE = ['practice', 'save'].includes(RXO_DELIVERY) ? RXO_DELIVERY : 'off';
const jobAllowed = (job, { dispatch = AUTOMATIC_DISPATCH_ENABLED, referenceMode = REFERENCE_MODE, deliveryMode = DELIVERY_MODE, voidMode = VOID_MODE, chargesMode = ACCESSORIALS_MODE, syncMode = SYNC_MODE } = {}) => (
  ['times', 'rate'].includes(job?.step) ? syncMode !== 'off' : job?.step === 'reference' ? referenceMode !== 'off' : job?.step === 'delivery' ? deliveryMode !== 'off' : job?.step === 'void' ? voidMode !== 'off'
    : job?.step === 'accessorials' ? chargesMode !== 'off' : Boolean(dispatch));
const { openMercuryGate, openLoadWindow, closeLeftoverWindow, addCustomerReference, fillStop, fillPickupStop, appendDrop, voidLoad, stopTexts, addSpecialInstructions, uploadConfirmation, addAccessorials, editStopTimes, setCustomerRate } = require('./mercurygate');
const { readRateConfirmation, downloadRateCon } = require('./ratecon');
const { readRxoRateConfirmation } = require('./rxo-ratecon');
// AMERI pickups in Aladdin, WY go in as American Colloid, Colony, WY, Location Code 1350002-SC (Daniel 12/17).
const { knownPickup } = require('./known-pickups');

// Whether MercuryGate's delivery stop may be filled from the rate confirmation's delivery:
// texts = what each stop shows on the load window. -> { fill: true } | { skip: message } | { error }.
// 12/15: an RXO freight bill shows its route twice in the Plan view (the execution load EL- and the customer load
// CL-: Roanoke -> Ponca City on both), 4 panels. When the second pair is the same two stops, the first pair is the
// load: its delivery is filled (the practice picture shows which one before anything is saved).
const sameStop = (a, b) => String(a || '').replace(/\s+/g, ' ').trim().toUpperCase() === String(b || '').replace(/\s+/g, ' ').trim().toUpperCase();
// The route shown twice (EL- and CL-): its first half. 12/16: also with more than two stops (6 panels for 3 stops).
const dedupeRoute = allTexts => {
  const half = allTexts.length / 2;
  if (allTexts.length < 4 || allTexts.length % 2) return allTexts;
  return allTexts.slice(0, half).every((text, index) => sameStop(text, allTexts[half + index])) ? allTexts.slice(0, half) : allTexts;
};

// What to do with each delivery (12/16, Daniel's multi-stop loads): MercuryGate's stops after the pickup are matched to the rate
// confirmation's drops by ZIP. A named stop that matches is left as it is (someone already did it); the TBD stop gets the drop with
// its ZIP (or the last drop still missing); drops not in MercuryGate are added with Append New Drop. A named stop matching no drop
// means it is not this load: nothing is typed.
// -> { error } or { fill: { index, drop } | null, append: [drops], kept: [drops] }
function planDeliveryStops(allTexts, drops) {
  const texts = dedupeRoute(allTexts).map(text => String(text || '').replace(/\s+/g, ' ').trim());
  if (texts.length < 2) return { error: `MercuryGate shows ${texts.length} stop(s) for this freight bill; nothing was typed.` };
  const zipsOf = text => text.match(/\b\d{5}\b/g) || [];
  const left = [...drops];
  const take = stop => { const index = left.indexOf(stop); if (index >= 0) left.splice(index, 1); return stop; };
  const kept = [];
  let tbd = null;
  for (let index = 1; index < texts.length; index += 1) {
    const text = texts[index];
    const match = left.find(stop => zipsOf(text).includes(stop.zip));
    if (/\bTBD\b/i.test(text)) {
      if (tbd) return { error: `MercuryGate has more than one TBD delivery ("${text.slice(0, 50)}"); nothing was typed.` };
      tbd = { index, text, match };
      continue;
    }
    if (!match) return { error: `MercuryGate's stop "${text.slice(0, 60)}" is not on the RXO rate confirmation; nothing was typed.` };
    kept.push(take(match));
  }
  let fill = null;
  if (tbd) {
    const drop = tbd.match && left.includes(tbd.match) ? tbd.match : left[left.length - 1];
    if (!drop) return { error: `MercuryGate has a TBD delivery but every drop of the rate confirmation is already there; nothing was typed.` };
    // A TBD stop in the same city under another ZIP (Weatherford 76085 for Keg 1 at 76087, 12/16) is that drop.
    if (zipsOf(tbd.text).length && !zipsOf(tbd.text).includes(drop.zip) && !tbd.match && !tbd.text.toUpperCase().includes(String(drop.city || '').toUpperCase())) {
      return { error: `MercuryGate's delivery stop is "${tbd.text.slice(0, 80)}", but the rate confirmation delivers to ${drop.city}, ${drop.state} ${drop.zip}. Nothing was typed.` };
    }
    fill = { index: tbd.index, drop: take(drop) };
  }
  return { fill, append: left, kept };
}
function checkDeliveryStop(allTexts, drop) {
  const texts = dedupeRoute(allTexts);
  if (texts.length !== 2) return { error: `MercuryGate shows ${texts.length} stops for this freight bill (${texts.map(text => `"${String(text).replace(/\s+/g, ' ').trim().slice(0, 40)}"`).join(', ')}); the delivery is filled only on a load with one pickup and one delivery.` };
  const shown = String(texts[1] || '').replace(/\s+/g, ' ').trim();
  const zips = shown.match(/\b\d{5}\b/g) || [];
  if (zips.length && !zips.includes(drop.zip)) return { error: `MercuryGate's delivery stop is "${shown.slice(0, 80)}", but the rate confirmation delivers to ${drop.city}, ${drop.state} ${drop.zip}. Nothing was typed.` };
  // Daniel fills it while it says "TBD"; a stop someone already named is left as it is.
  if (shown && !/\bTBD\b/i.test(shown)) return { skip: `The delivery stop is already filled in MercuryGate ("${shown.slice(0, 60)}"); left as it is.` };
  return { fill: true };
}

// Daniel's special instructions for Paramount loads (2026-11-06).
const PARAMOUNT_NOTES = '***Please use the trucker tools link they will send you via text. Customers will charge back $100 '
  + 'if the tracking app is not used. The tracking app must be set to always track. The tracking app must be used on the '
  + 'entire trip. Please let me know if you have any issues. Please don\'t leave the shipper unless you\'re using the tracking '
  + 'tool app. Please let me know immediately if the link was not sent to you. The customer also requires POD within 2 '
  + 'hours of delivery. Thank you!';

// The times on the tender (rate confirmation) for the TMS: { pickup: { early, late, city }, drop: {...} }, each
// early / late { date: 'M/D/YYYY', time: 'HH:MM' } as the readers give them; null when not read.
function tenderTimes(pickup, drop) {
  const stop = item => (item?.early ? { early: item.early, late: item.late || item.early, city: item.city || '', state: item.state || '' } : null);
  return { pickup: stop(pickup), drop: stop(drop) };
}

// onStepDone(name): a step that saved for real (so a retry doesn't save it twice).
async function runMercuryGateJob(context, job, { dryRun = true, log = console.log, onStepDone = () => {}, policy = {}, screens: givenScreens = {} } = {}) {
  const screens = { openMercuryGate, openLoadWindow, addCustomerReference, fillStop, fillPickupStop, appendDrop, voidLoad, stopTexts, addAccessorials, editStopTimes, setCustomerRate, readRxoRateConfirmation, readParaRateConfirmation: readRateConfirmation, ...givenScreens };
  if (!jobAllowed(job, policy)) throw new Error('Automatic dispatch is disabled. Assign capacity on Landstar only; finish dispatch manually.');
  if (job.step === 'delivery') {
    // Nothing but the delivery stop. Until RXO's full rate confirmation is out the job waits (the TMS asks again later).
    // A Para load (12/16): Para's own rate confirmation (bot/ratecon.js), one delivery.
    const order = String(job.loadId);
    // AMERI's rate confirmation is the same McLeod form as Para's (12/17: read the same way); its shipper is not typed yet.
    const ameri = /^\s*ameri/i.test(String(job.customer || ''));
    const para = /^\s*para\b/i.test(String(job.customer || '')) || ameri;
    log(`  MercuryGate: reading ${ameri ? 'AMERI' : para ? 'Para' : "RXO"}'s rate confirmation for load ${order}...`);
    // Para's PDF not in Gmail yet: waits and is asked again later, like RXO's (12/16: 2298548/2298550 failed for good instead).
    const rateCon = para ? await screens.readParaRateConfirmation(context, order).catch(error => /No PDF|No "Rate Confirmation|quota limit|Email checks are paused/i.test(error.message) ? { waiting: true, message: String(error.message).split('\n')[0] } : Promise.reject(error)) : await screens.readRxoRateConfirmation(context, order);
    if (rateCon.waiting) return { ok: false, waiting: true, message: rateCon.message, results: [] };
    if (rateCon.error && rateCon.readText) log(`  MercuryGate: what the bot read on order ${order}: ${rateCon.readText}`);
    if (rateCon.error) return { ok: false, message: rateCon.error, results: [] };
    // Every delivery of the rate confirmation (12/16: same-address SO rows are already one drop). The delivery MercuryGate
    // already has (TBD) gets the drop with its ZIP (usually the last); the others are added with Append New Drop, in order.
    // Each stop's Comments get its Reference # box (Daniel 12/16: "anything that's on the reference box is put in the comment box").
    // Para stops carry no Reference # list (their rate confirmation has none per stop).
    const drops = (rateCon.drops || [rateCon.drop]).map(stop => ({ references: [], ...stop }));
    const comments = stop => (stop.references || []).join('\n');
    // The tender's own pickup and delivery times go back to the TMS, which compares them with the load (Daniel 12/17: "when
    // there's a time discrepancy can you let me know, 90% of the time it goes with the tender"). Sent even when MercuryGate fails.
    const tender = tenderTimes(rateCon.pickup, drops[drops.length - 1]);
    const fillStops = async () => {
    const page = await context.newPage();
    try {
      await screens.openMercuryGate(page, log);
      const loadPage = await screens.openLoadWindow(context, page, job.freightBill);
      try {
        const plan = drops.length === 1 ? null : planDeliveryStops(await screens.stopTexts(loadPage), drops);
        // One drop: as before (one pickup and one delivery, TBD only).
        let target = drops[0];
        let others = [];
        // A delivery already in MercuryGate no longer ends the job before the pickup (12/17: 25021572's delivery was saved and its
        // pickup failed; sent again, the pickup must still be done).
        let deliveryDone = '';
        if (!plan) {
          const check = checkDeliveryStop(await screens.stopTexts(loadPage), target);
          if (check.error) return { ok: false, message: check.error, results: [] };
          if (check.skip) { deliveryDone = check.skip; target = null; }
        } else {
          if (plan.error) return { ok: false, message: plan.error, results: [] };
          if (!plan.fill && !plan.append.length) deliveryDone = `Every delivery is already in MercuryGate (${plan.kept.map(stop => stop.city).join(', ')}); left as it is.`;
          target = plan.fill ? plan.fill.drop : null;
          others = plan.append;
        }
        const describe = (result, stop) => {
          const window = stop.early.time === stop.late.time && stop.early.date === stop.late.date ? `${stop.early.date} ${stop.early.time}` : `${stop.early.date} ${stop.early.time} - ${stop.late.date === stop.early.date ? '' : `${stop.late.date} `}${stop.late.time}`;
          return { ...result, message: `${result.message}, ${stop.address}, ${window}${stop.references.length ? `. Comments: ${stop.references.join(', ')}` : ''}` };
        };
        const results = [];
        // The pickup first, while it still says TBD (practice until the switch says save). A pickup that cannot be done never
        // stops the delivery: it is said in the results.
        const pickupMode = policy.pickupMode || PICKUP_MODE;
        // Para loads too (12/16: Daniel asked to practice the pickup on them); their rate confirmation names the shipper.
        // AMERI too (Daniel 12/17, his video): the pickup with every BOL and reference number in its comments.
        if (pickupMode !== 'off' && rateCon.pickup) {
          const shownPickup = String(dedupeRoute(await screens.stopTexts(loadPage))[0] || '').replace(/\s+/g, ' ').trim();
          if (/\bTBD\b/i.test(shownPickup)) {
            try {
              results.push(await screens.fillPickupStop(loadPage, knownPickup(job.customer, rateCon.pickup), { dryRun: dryRun || pickupMode !== 'save', shotName: `${order}-pickup` }));
            } catch (error) {
              results.push({ skipped: true, message: `Pickup not filled: ${error.message}` });
            }
          } else {
            // Said in the results (12/17: 25021572 sent again showed nothing about its pickup).
            results.push({ skipped: true, message: `Pickup not TBD in MercuryGate, left as it is: "${shownPickup.slice(0, 80)}"` });
          }
        }
        if (deliveryDone) return { ok: true, results: [...results, { skipped: true, message: deliveryDone }] };
        if (target) results.push(describe(await screens.fillStop(loadPage, plan?.fill ? plan.fill.index : 1, { ...target, comments: comments(target) }, { dryRun, shotName: `${order}-delivery` }), target));
        if (plan?.kept.length) results.push({ skipped: true, message: `Already in MercuryGate, left as it is: ${plan.kept.map(stop => `${stop.name}, ${stop.city}`).join('; ')}` });
        for (const [index, stop] of others.entries()) {
          try {
            results.push(describe(await screens.appendDrop(loadPage, { ...stop, comments: comments(stop) }, { dryRun, shotName: `${order}-drop-${index + 2}` }), stop));
          } catch (error) {
            results.push({ ok: false, message: `Extra delivery ${stop.name}, ${stop.city}: ${error.message}` });
            break; // the next ones would be out of order
          }
        }
        const allDone = results.every(result => result.ok !== false);
        if (!dryRun && allDone) onStepDone('delivery');
        return { ok: allDone, ...(allDone ? {} : { message: results.find(result => result.ok === false).message }), results };
      } finally {
        await loadPage.close().catch(() => {});
      }
    } finally {
      await page.close().catch(() => {});
    }
    };
    const outcome = await fillStops().catch(error => ({ ok: false, message: error.message, results: [] }));
    return { ...outcome, tender };
  }
  if (job.step === 'void') {
    // Nothing but the void (capacity was removed in the TMS).
    const page = await context.newPage();
    try {
      await screens.openMercuryGate(page, log);
      const result = await screens.voidLoad(page, job.freightBill, { dryRun, shotName: `${String(job.loadId)}-void` });
      if (!dryRun) onStepDone('void');
      return { ok: true, results: [result] };
    } finally {
      await page.close().catch(() => {});
    }
  }
  if (job.step === 'accessorials') {
    // Nothing but the charges on the Customer Rate (route list -> Financials -> Customer Load -> pencil -> Edit Customer Rate).
    const page = await context.newPage();
    try {
      await screens.openMercuryGate(page, log);
      const result = await screens.addAccessorials(page, job.freightBill, job.charges || [], { dryRun, shotName: `${String(job.loadId)}-accessorials` });
      if (!dryRun && !result.skipped) onStepDone('accessorials');
      return { ok: true, results: [result] };
    } finally {
      await page.close().catch(() => {});
    }
  }
  if (job.step === 'times') {
    // 🔁 Nothing but the dates / times of the pickup and the last delivery, on stops already filled in.
    const order = String(job.loadId);
    const page = await context.newPage();
    try {
      await screens.openMercuryGate(page, log);
      const loadPage = await screens.openLoadWindow(context, page, job.freightBill);
      try {
        const results = [];
        for (const [index, window, label] of [[0, job.times?.pickup, 'pickup'], ['last', job.times?.drop, 'delivery']]) {
          if (!window) continue;
          try {
            results.push(await screens.editStopTimes(loadPage, index, window, { dryRun, label, shotName: `${order}-${label}-times` }));
          } catch (error) {
            results.push({ ok: false, message: `${label} times not changed: ${error.message}` });
          }
        }
        const allDone = results.every(result => result.ok !== false);
        if (!dryRun && allDone) onStepDone('times');
        return { ok: allDone, ...(allDone ? {} : { message: results.find(result => result.ok === false).message }), results };
      } finally {
        await loadPage.close().catch(() => {});
      }
    } finally {
      await page.close().catch(() => {});
    }
  }
  if (job.step === 'rate') {
    // 🔁 Nothing but the Customer Rate's Line Haul (with the fuel line, the load's rate).
    const page = await context.newPage();
    try {
      await screens.openMercuryGate(page, log);
      const result = await screens.setCustomerRate(page, job.freightBill, job.amount, { dryRun, shotName: `${String(job.loadId)}-rate` });
      if (!dryRun && !result.skipped) onStepDone('rate');
      return { ok: true, results: [result] };
    } finally {
      await page.close().catch(() => {});
    }
  }
  if (job.step === 'reference') {
    // Nothing but the reference: no rate confirmation is read, no stop or note is touched.
    const order = String(job.loadId);
    const page = await context.newPage();
    try {
      await screens.openMercuryGate(page, log);
      const loadPage = await screens.openLoadWindow(context, page, job.freightBill);
      try {
        const result = await screens.addCustomerReference(loadPage, order, { dryRun, shotName: `${order}-reference` });
        if (!dryRun && !result.skipped) onStepDone('reference');
        return { ok: true, results: [result] };
      } finally {
        await loadPage.close().catch(() => {});
      }
    } finally {
      await page.close().catch(() => {});
    }
  }
  const done = new Set(job.done || []);
  const step = async (name, run) => {
    if (done.has(name)) return { skipped: true, message: `${name}: already saved on an earlier try` };
    const result = await run();
    if (!dryRun && !result.skipped) onStepDone(name);
    return result;
  };
  const order = String(job.loadId);
  const results = [];
  const page = await context.newPage();
  try {
    if (job.step === 'pickedUp') {
      const pdfFile = await downloadRateCon(order);
      await openMercuryGate(page, log);
      const loadPage = await openLoadWindow(context, page, job.freightBill);
      try {
        results.push(await uploadConfirmation(loadPage, pdfFile, { dryRun, shotName: `${order}-upload` }));
      } finally {
        await loadPage.close().catch(() => {});
      }
      return { ok: true, results };
    }
    log(`  MercuryGate: reading the rate confirmation for order ${order}...`);
    const rateCon = await readRateConfirmation(context, order);
    if (rateCon.error) return { ok: false, message: rateCon.error, results };
    await openMercuryGate(page, log);
    const loadPage = await openLoadWindow(context, page, job.freightBill);
    // One step failing (e.g. MercuryGate can't find a stop's ZIP) doesn't stop the others;
    // its window is closed so the next step can click, and the job reports what failed.
    const failed = [];
    const tryStep = async (name, run) => {
      try {
        results.push(await step(name, run));
      } catch (error) {
        if (/not signed in|HTTP 5\d\d|Internal Server Error|JDBC|net::ERR|ECONNRESET|Target (page|closed)/i.test(error.message)) throw error;
        failed.push(`${name}: ${error.message.split('\n')[0]}`);
        results.push({ message: `${name} failed: ${error.message.split('\n')[0]}` });
        await closeLeftoverWindow(loadPage).catch(() => {});
      }
    };
    try {
      await tryStep('reference', () => addCustomerReference(loadPage, order, { dryRun, shotName: `${order}-reference` }));
      await tryStep('pickup', () => fillStop(loadPage, 0, rateCon.pickup, { dryRun, shotName: `${order}-pickup` }));
      await tryStep('drop', () => fillStop(loadPage, 1, rateCon.drop, { dryRun, shotName: `${order}-drop` }));
      await tryStep('notes', () => addSpecialInstructions(loadPage, PARAMOUNT_NOTES, { dryRun, shotName: `${order}-notes` }));
    } finally {
      await loadPage.close().catch(() => {});
    }
    const rateConSummary = { order: rateCon.order, bol: rateCon.bol, reference: rateCon.reference, pickup: rateCon.pickup, drop: rateCon.drop };
    if (failed.length) return { ok: false, message: `Not finished in MercuryGate - ${failed.join('; ')}`, rateCon: rateConSummary, results };
    return { ok: true, rateCon: rateConSummary, results };
  } finally {
    await page.close().catch(() => {});
  }
}

// Runs the first queued job (status-server's mercurygate-queue.json) and reports the result.
async function runNextMercuryGateJob(context, log = console.log) {
  if (!AUTOMATIC_DISPATCH_ENABLED && REFERENCE_MODE === 'off' && DELIVERY_MODE === 'off' && VOID_MODE === 'off' && ACCESSORIALS_MODE === 'off' && SYNC_MODE === 'off') return;
  const { readMercuryGateQueue, writeMercuryGateQueue, reportMercuryGateResult } = require('./status-server');
  // Jobs waiting for a retry (MercuryGate down) are skipped until their time comes.
  const job = readMercuryGateQueue().find(item => jobAllowed(item) && (!item.nextAt || item.nextAt <= Date.now()));
  if (!job) return;
  const key = `${job.loadId}|${job.step}`;
  let outcome;
  try {
    // Remember each saved step on the queued job, so a retry skips it (no duplicate references).
    const onStepDone = name => {
      const queue = readMercuryGateQueue();
      const entry = queue.find(item => `${item.loadId}|${item.step}` === key && item.mode === job.mode);
      if (entry) entry.done = [...new Set([...(entry.done || []), name])];
      job.done = [...new Set([...(job.done || []), name])];
      writeMercuryGateQueue(queue);
    };
    // The reference job saves only when its switch says "save" (a queued "save" from before a switch back to practice does not).
    const dryRun = job.step === 'reference' ? !(job.mode === 'save' && REFERENCE_MODE === 'save')
      : job.step === 'delivery' ? !(job.mode === 'save' && DELIVERY_MODE === 'save')
      : job.step === 'void' ? !(job.mode === 'save' && VOID_MODE === 'save')
      : job.step === 'accessorials' ? !(job.mode === 'save' && ACCESSORIALS_MODE === 'save')
      : ['times', 'rate'].includes(job.step) ? !(job.mode === 'save' && SYNC_MODE === 'save') : job.mode !== 'save';
    outcome = await runMercuryGateJob(context, job, { dryRun, log, onStepDone });
  } catch (error) {
    outcome = { ok: false, message: error.message, results: [] };
  }
  const left = readMercuryGateQueue().filter(item => `${item.loadId}|${item.step}` !== key || item.mode !== job.mode);
  // MercuryGate down or not signing in: try again every 10 minutes for about 2 hours.
  // Anything else (e.g. a form that didn't open): one more try right away.
  const attempts = (job.attempts || 0) + 1;
  // Only MercuryGate being down/unreachable is retried for a while; a form problem is not.
  const outage = /not signed in|HTTP 5\d\d|Internal Server Error|JDBC|net::ERR|ECONNRESET/i.test(outcome.message || '');
  // Waiting for RXO's full rate confirmation is not a failure: the job leaves the queue and the TMS asks again in an hour.
  if (outcome.waiting) { /* not queued again here */ }
  else if (!outcome.ok && outage && attempts < 12) left.push({ ...job, attempts, nextAt: Date.now() + 10 * 60 * 1000 });
  else if (!outcome.ok && attempts < 2) left.push({ ...job, attempts });
  writeMercuryGateQueue(left);
  reportMercuryGateResult({
    customer: job.customer, loadId: job.loadId, freightBill: job.freightBill, step: job.step, mode: job.mode,
    ok: Boolean(outcome.ok), waiting: Boolean(outcome.waiting), message: outcome.message || '', rateCon: outcome.rateCon || null, tender: outcome.tender || null, times: job.times || null, amount: job.amount ?? null,
    retrying: !outcome.ok && left.some(item => `${item.loadId}|${item.step}` === key && item.mode === job.mode),
    results: (outcome.results || []).map(item => ({ message: item.message, skipped: Boolean(item.skipped), shot: item.shot ? require('path').basename(item.shot) : '' }))
  });
  log(`  MercuryGate ${job.step} (${job.mode}) for order ${job.loadId}: ${outcome.ok ? (outcome.results || []).map(item => item.message).join('; ') || 'done' : outcome.waiting ? `waiting - ${outcome.message}` : `failed - ${outcome.message}`}`);
}

// A queued job that is due now (not waiting for a retry).
function hasDueMercuryGateJob() {
  if (!AUTOMATIC_DISPATCH_ENABLED && REFERENCE_MODE === 'off' && DELIVERY_MODE === 'off' && VOID_MODE === 'off' && ACCESSORIALS_MODE === 'off' && SYNC_MODE === 'off') return false;
  const { readMercuryGateQueue } = require('./status-server');
  return readMercuryGateQueue().some(item => jobAllowed(item) && (!item.nextAt || item.nextAt <= Date.now()));
}

module.exports = {
  VOID_MODE, ACCESSORIALS_MODE,
  PICKUP_MODE, planDeliveryStops, tenderTimes, runMercuryGateJob, runNextMercuryGateJob, hasDueMercuryGateJob, jobAllowed, checkDeliveryStop, REFERENCE_MODE, DELIVERY_MODE, PARAMOUNT_NOTES };

if (require.main === module) {
  (async () => {
    if (!AUTOMATIC_DISPATCH_ENABLED) throw new Error('Automatic dispatch is disabled. Finish dispatch manually after Assign Capacity.');
    const path = require('path');
    const { chromium } = require('playwright');
    const [order, freightBill, step = 'booked'] = process.argv.slice(2);
    const dryRun = !process.argv.includes('--save');
    const context = await chromium.launchPersistentContext(path.join(__dirname, 'browser-profile'), { headless: false, viewport: null });
    await require('./rate-check').openBoard(context, console.log); // Landstar Online sign-in (MercuryGate rides on it)
    const outcome = await runMercuryGateJob(context, { loadId: order, freightBill, step }, { dryRun }).catch(async error => {
      console.log('  [error]', error.message);
      for (const [i, p] of context.pages().entries()) { console.log('  [page]', i, p.url()); await p.screenshot({ path: `mercurygate-shots/debug-${i}.png` }).catch(() => {}); }
      return { ok: false, message: error.message };
    });
    console.log(JSON.stringify(outcome, null, 1));
    console.log(dryRun ? 'Practice run: nothing was saved in MercuryGate.' : 'Saved in MercuryGate.');
    await context.close();
  })().catch(error => { console.error(error.message); process.exit(1); });
}
