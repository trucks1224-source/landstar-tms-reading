import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDispatchSubject, parseDispatchPdf, isAmeriDispatch, dispatchRecipients, buildDispatchNotice, sentKey, DISPATCH_QUERY } from './_lib/ameriDispatch.js';

// Text pdf.js reads from the real PDFs (12/09 AMERI rate confirmation, 12/08 Paramount BCO detail).
const RATE_CON = 'Freight Bill #   6684862   Equipment   VAN   REFR  Total Miles   1,188  Carrier   Southwest Freightlines  Pickup / Stops  Stop #1 Pickup -  Shipper/Facility   Appointment   Appointment #  Target Window   12/10/2026 06:00 - 12/10/2026 06:00  Location   American Colloid  Address   692 Us Hwy 212 W  Address   Colony, WY   82710  Contact   Phone  Notes   50501334  Stop #2 Drop -  Shipper/Facility   Target Window   12/12/2026 10:30 - 12/12/2026 10:30  Location   Walmart 6031 Transportation  Address   23701 W Southern Ave  Address   Buckeye, AZ   85326-4928';
const BCO = 'BCO Load Detail  BCO   JGP Truckers LLC  Driver(s)   Garth Ferguson  Freight Bill #   6790622  Load #   EL13422966  Customer Reference #   2294312  References  Customer Reference Number:   2294312  Load Number:   193393946  Stop Information  Stop # 1 Pickup  Appointment Time   -   Appointment #  Target   Time   12/09/2026 07:00   -   12/09/2026 14:00  Company   Alta Performance Materials  Address   2801 State Road 60 W  City ST Zip   Bartow, FL 33830-9003  Contact   BETTY  Stop # 2 Drop  Company   Composites One  Address   169 Kincaid Rd  City ST Zip   Madisonville, TN 37354-6227';

test('dispatch subjects: carrier rate confirmations and BCO details, never replies', () => {
  assert.deepEqual(parseDispatchSubject('Landstar Revised Carrier Rate Confirmation - 6684862'), { kind: 'carrier', freightBill: '6684862' });
  assert.deepEqual(parseDispatchSubject('Landstar Carrier Rate Confirmation - 6684862'), { kind: 'carrier', freightBill: '6684862' });
  assert.deepEqual(parseDispatchSubject('BCO Load Detail for load: - 6790622'), { kind: 'driver', freightBill: '6790622' });
  assert.deepEqual(parseDispatchSubject('BCO Load Detail for - 5698079'), { kind: 'driver', freightBill: '5698079' });
  assert.equal(parseDispatchSubject('Re: Landstar Revised Carrier Rate Confirmation - 6684862'), null);
  assert.equal(parseDispatchSubject('Paramount Transportation Logistics Svcs Rate Confirmation for order: 2294312'), null);
});

test('the pickup and Landstar load number come out of both PDFs', () => {
  assert.deepEqual(parseDispatchPdf(RATE_CON), { deliveryDate: '12/12/2026', loadNumber: '', shipper: 'American Colloid', city: 'COLONY', state: 'WY', pickupDate: '12/10/2026' });
  assert.deepEqual(parseDispatchPdf(BCO), { deliveryDate: '', loadNumber: '193393946', shipper: 'Alta Performance Materials', city: 'BARTOW', state: 'FL', pickupDate: '12/09/2026' });
});

test('AMERI: by shipper, by the Landstar load number, or by an AMERI load on that lane and day', () => {
  assert.equal(isAmeriDispatch(parseDispatchPdf(RATE_CON), []), true, 'American Colloid');
  const bco = parseDispatchPdf(BCO);
  assert.equal(isAmeriDispatch(bco, []), false, 'a Paramount load is not AMERI');
  assert.equal(isAmeriDispatch(bco, [{ landstarLoadId: '193393946' }]), true);
  assert.equal(isAmeriDispatch(bco, [{ origCity: 'Bartow', origSt: 'FL', pickupTime: '12/09/2026 0700 - 1400' }]), true);
  assert.equal(isAmeriDispatch(bco, [{ origCity: 'Bartow', origSt: 'FL', pickupTime: '12/10/2026 0700' }]), false, 'another day');
});

test('recipients: the carrier or driver, never Daniel; his Landstar address on Cc', () => {
  assert.deepEqual(dispatchRecipients({ from: 'daniel.gomez@landstarmail.com', to: 'dispatch@swflines.com, daniel.gomez@landstarmail.com' }, 'trucks1224@gmail.com', 'daniel.gomez@landstarmail.com'),
    { to: ['dispatch@swflines.com'], cc: ['daniel.gomez@landstarmail.com'] });
  assert.deepEqual(dispatchRecipients({ from: 'x@landstarmail.com', to: 'daniel.gomez@landstarmail.com, Trucks1224@gmail.com' }, 'trucks1224@gmail.com', 'daniel.gomez@landstarmail.com').to, []);
});

test('the notice text and the once-only key', () => {
  const text = buildDispatchNotice();
  assert.match(text, /^\*\*\*\*WE CANNOT LOAD OR DELIVER EARLY OR THERE WILL BE A \$500 FINE\*\*\*\*\r?\n/);
  assert.match(text, /\$350 FINE/);
  assert.match(text, /DO NOT SPEAK DIRECTLY WITH FACILITIES/);
  assert.match(text, /trucks1224@gmail\.com 484-650-8300/);
  assert.match(text, /Please email copy of POD once load is completed\./);
  assert.equal(sentKey('6684862', ['B@x.com', 'a@y.com']), sentKey('6684862', ['a@y.com', 'b@x.com']));
});

test('AMERI carrier loads: a daily POD reminder from the morning after delivery, first 3 as Gmail drafts, until the carrier sends a file (12/11)', async () => {
  const { podReminderDue, podDeliveryDay, findAmeriLoad, buildPodReminder, POD_REMINDER_MAX } = await import('./_lib/ameriDispatch.js');
  const { runAmeriPodReminders } = await import('./_lib/gmailThread.js');
  const day = (d, h = 0) => new Date(2026, 11, d, h).getTime();
  const loads = [{ id: '2555768', landstarLoadId: '194000111', origCity: 'COLONY', origSt: 'WY', pickupTime: '12/10/2026 0600', deliveryTime: '12/11/2026 0530' }];
  const info = { loadNumber: '194000111', city: 'COLONY', state: 'WY', pickupDate: '12/10/2026' };
  assert.equal(findAmeriLoad(info, loads).id, '2555768');
  assert.equal(podDeliveryDay(info, loads[0]), day(11));
  assert.equal(podDeliveryDay(info, null), day(12), 'no load: 2 days after pickup');
  assert.equal(podReminderDue({ deliveryDay: day(11), now: day(11, 15) }), false, 'the delivery day itself');
  assert.equal(podReminderDue({ deliveryDay: day(11), now: day(12, 7) }), false, 'before 8 AM');
  assert.equal(podReminderDue({ deliveryDay: day(11), now: day(12, 9) }), true);
  assert.equal(podReminderDue({ deliveryDay: day(11), now: day(12, 9), sent: POD_REMINDER_MAX }), false);
  assert.match(buildPodReminder('6684862'), /POD REMINDER: freight bill 6684862[\s\S]*signed POD/);

  const ME = 'agent@example.com';
  const b64 = text => Buffer.from(text).toString('base64url');
  const msg = (id, from, text, date, extra = {}) => ({ id, internalDate: String(date), payload: { headers: [{ name: 'From', value: from }, { name: 'Subject', value: 'Landstar Carrier Rate Confirmation - 6684862' }, { name: 'To', value: 'dispatch@carrier.example' }, { name: 'Message-ID', value: `<${id}>` }], mimeType: 'multipart/mixed', parts: [{ mimeType: 'text/plain', body: { data: b64(text) } }, ...(extra.parts || [])] } });
  const pdfPart = { filename: 'ratecon.pdf', mimeType: 'application/pdf', body: { attachmentId: 'att1' } };
  let thread = { id: 't1', messages: [msg('m1', 'Landstar <rates@landstarmail.com>', 'rate con', day(10, 6), { parts: [pdfPart] }), msg('m2', ME, '$350 FINE notice', day(10, 7))] };
  const calls = [];
  const answer = (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET' });
    if (url.includes('/threads?')) return { threads: [{ id: thread.id }] };
    if (url.includes(`/threads/${thread.id}`)) return thread;
    if (url.includes('/attachments/')) return { data: b64('pdf') };
    return {};
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => ({ ok: true, status: 200, json: async () => answer(String(url), options), headers: { get: () => null } });
  process.env.GMAIL_REQUEST_SPACING_MS = '0';
  try {
    const keys = new Set();
    const store = { has: key => keys.has(key), add: key => keys.add(key) };
    const deps = { connectGmail: async () => ({ accessToken: 't', myEmail: ME }) };
    const run = now => runAmeriPodReminders({ store, readPdfText: async () => 'Stop #1 Pickup Target Window 12/10/2026 06:00 Location American Colloid Address 692 Us Hwy 212 W Address Colony, WY 82710 Load Number: 194000111', loadAmeriLoads: async () => loads, now }, deps);
    assert.deepEqual(await run(day(11, 15)), [], 'not before the morning after delivery');
    const first = await run(day(12, 9));
    assert.deepEqual([first[0].drafted, first[0].reminder, first[0].to], [true, 1, ['dispatch@carrier.example']]);
    assert.ok(calls.some(call => call.url.endsWith('/drafts') && call.method === 'POST'), 'saved as a Gmail draft');
    assert.deepEqual(await run(day(12, 11)), [], 'once a day');
    // The Gmail reader keeps a read for 30 seconds: move its clock past that.
    const realNow = Date.now;
    const later = realNow() + 60000;
    Date.now = () => later;
    thread = { ...thread, id: 't2', messages: [...thread.messages, msg('m3', 'dispatch@carrier.example', 'pod attached', day(12, 12), { parts: [{ filename: 'POD.jpg', body: { attachmentId: 'a2' } }] })] };
    const done = await run(day(13, 9));
    assert.equal(done[0].podReceived, true);
    assert.deepEqual(await run(day(14, 9)), []);
    Date.now = realNow;
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.GMAIL_REQUEST_SPACING_MS;
  }
});

test("AMERI carrier loads: the carrier's POD goes on AMERICO's rate confirmation email, first 3 as Gmail drafts with an alert, never twice (12/15)", async () => {
  const { buildPodForward, pickCarrierPodFiles } = await import('./_lib/ameriDispatch.js');
  const { runAmeriPodReminders } = await import('./_lib/gmailThread.js');
  const day = (d, h = 0) => new Date(2026, 11, d, h).getTime();
  const load = { id: '2555805', landstarLoadId: '194000222', origCity: 'COLONY', origSt: 'WY', destCity: 'SANGER', destSt: 'TX', pickupTime: '12/10/2026 0600', deliveryTime: '12/12/2026 0800' };
  assert.match(buildPodForward(load), /^Hello,\n\nAttached is the signed proof of delivery for order 2555805 \(Colony, WY to Sanger, TX\)\.\n\nThank you!\nDaniel Urdaneta/);
  // A signature logo (small, shown inside the email) is not paperwork; the same file quoted again counts once.
  const logo = { filename: 'image001.png', mimeType: 'image/png', headers: [{ name: 'Content-ID', value: '<logo>' }], body: { attachmentId: 'logo', size: 31000 } };
  const pod = { filename: 'POD 6684999.pdf', mimeType: 'application/pdf', body: { attachmentId: 'pod', size: 1500000 } };
  const photo = { filename: 'IMG_0042.jpg', mimeType: 'image/jpeg', headers: [{ name: 'Content-Disposition', value: 'inline; filename="IMG_0042.jpg"' }], body: { attachmentId: 'photo', size: 900000 } };
  assert.deepEqual(pickCarrierPodFiles([{ messageId: 'a', part: logo }, { messageId: 'a', part: pod }, { messageId: 'b', part: pod }, { messageId: 'b', part: photo }]).map(file => file.filename), ['POD 6684999.pdf', 'IMG_0042.jpg']);

  const ME = 'agent@example.com';
  const b64 = text => Buffer.from(text).toString('base64url');
  const msg = (id, from, subject, to, text, date, parts = []) => ({ id, internalDate: String(date), payload: { headers: [{ name: 'From', value: from }, { name: 'Subject', value: subject }, { name: 'To', value: to }, { name: 'Message-ID', value: `<${id}>` }], mimeType: 'multipart/mixed', parts: [{ mimeType: 'text/plain', body: { data: b64(text) } }, ...parts] } });
  const RATECON = 'Landstar Revised Carrier Rate Confirmation - 6684999';
  const ORDER = 'Ameri-Co Logistics, Inc. Rate Confirmation for order: 2555805';
  const carrierThread = { id: 'p1', messages: [
    msg('p1m1', 'Landstar <rates@landstarmail.com>', RATECON, 'dispatch@carrier.example', 'rate con', day(9, 12), [{ filename: 'ratecon.pdf', mimeType: 'application/pdf', body: { attachmentId: 'rc', size: 90000 } }]),
    msg('p1m2', ME, RATECON, 'dispatch@carrier.example', '$350 FINE notice', day(9, 13)),
    msg('p1m3', 'Planner <planner@carrier.example>', RATECON, ME, 'BOL from the shipper', day(10, 9), [{ filename: 'BOL at pickup.pdf', mimeType: 'application/pdf', body: { attachmentId: 'bol', size: 400000 } }, logo]),
    msg('p1m4', 'Planner <planner@carrier.example>', RATECON, ME, 'Adding dispatch for visibility', day(14, 19), [pod, logo])
  ] };
  let customerThread = { id: 'c1', messages: [
    msg('c1m1', 'Teresa <teresa@mineralstech.com>', ORDER, ME, 'accepted', day(9, 11)),
    msg('c1m2', ME, ORDER, 'Teresa <teresa@mineralstech.com>', 'running late', day(12, 14))
  ] };
  let customerFound = true;
  const calls = [];
  const answer = (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET', body: String(options.body || '') });
    if (url.includes('/threads?') && decodeURIComponent(url).includes('Rate Confirmation for order')) return { threads: customerFound ? [{ id: 'c1' }] : [] };
    if (url.includes('/threads?')) return { threads: [{ id: 'p1' }] };
    if (url.includes('/threads/p1')) return carrierThread;
    if (url.includes('/threads/c1')) return customerThread;
    if (url.includes('/attachments/')) return { data: b64(`file ${url.split('/attachments/')[1]}`) };
    return { id: 'sent' };
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => ({ ok: true, status: 200, json: async () => answer(String(url), options), headers: { get: () => null } });
  process.env.GMAIL_REQUEST_SPACING_MS = '0';
  const realNow = Date.now;
  // Past the earlier test's moved clock (the Gmail reader spaces its requests by it).
  let clock = realNow() + 10 * 60 * 1000;
  Date.now = () => clock;
  try {
    const keys = new Set(['pod|6684999']); // the POD was marked "in" before this was built: still forwarded
    const store = { has: key => keys.has(key), add: key => keys.add(key) };
    const deps = { connectGmail: async () => ({ accessToken: 't-forward', myEmail: ME }) };
    const readPdfText = async () => 'Stop #1 Pickup Target Window 12/10/2026 06:00 Location American Colloid Address 692 Us Hwy 212 W Address Colony, WY 82710 Stop #2 Drop Target Window 12/12/2026 08:00 Load Number: 194000222';
    const run = (options = {}) => runAmeriPodReminders({ store, readPdfText, loadAmeriLoads: async () => [load], now: day(15, 9), ...options }, deps);

    // A load known only by its pickup place and day is a guess: its POD is never sent on.
    assert.deepEqual(await run({ loadAmeriLoads: async () => [{ ...load, landstarLoadId: '' }] }), []);
    // The freight bill the TMS has on the load names it for sure, whatever else is picked up there that day.
    const twin = { ...load, id: '2555768', landstarLoadId: '', destCity: 'LOVELAND', destSt: 'CO' };
    const billed = { ...load, landstarLoadId: '', paramountTracking: { freightBill: '6684999' } };
    assert.equal((await run({ loadAmeriLoads: async () => [twin, billed], dryRun: true }))[0].order, '2555805');
    clock += 31 * 60 * 1000;
    // No AMERICO email for the order: nothing is sent anywhere, and it is looked for again half an hour later.
    customerFound = false;
    assert.deepEqual(await run(), [{ freightBill: '6684999', order: '2555805', forwardNoThread: true }]);
    assert.deepEqual(await run(), [], 'not asked again right away');
    clock += 31 * 60 * 1000;
    customerFound = true;

    const first = await run();
    assert.deepEqual(first, [{ freightBill: '6684999', order: '2555805', forwarded: true, drafted: true, to: ['Teresa <teresa@mineralstech.com>'], files: ['POD 6684999.pdf'] }], 'only the file from the delivery day on: not the BOL from pickup, not the logo');
    const draft = calls.find(call => call.url.includes('/upload/gmail/v1/users/me/drafts'));
    assert.ok(draft, 'saved as a Gmail draft');
    assert.match(draft.body, /\{"message":\{"threadId":"c1"\}\}/);
    assert.match(draft.body, /To: Teresa <teresa@mineralstech\.com>/);
    assert.equal(/carrier\.example/.test(draft.body.split('Content-Type: multipart/mixed')[0]), false, 'the carrier is not on the email to the customer');
    assert.equal(calls.some(call => call.url.includes('/upload/gmail/v1/users/me/messages/send')), false, 'nothing was sent to the customer');
    const alert = calls.find(call => call.url.endsWith('/messages/send') && call.method === 'POST');
    assert.match(Buffer.from(JSON.parse(alert.body).raw, 'base64url').toString('utf8'), /To: agent@example\.com/);
    clock += 31 * 60 * 1000;
    assert.deepEqual(await run(), [], 'once per freight bill');

    // After the first three, it is sent; a POD already sent there by hand is not sent again.
    keys.delete('podForward|6684999');
    ['podForwardDraft|2', 'podForwardDraft|3'].forEach(key => keys.add(key));
    clock += 31 * 60 * 1000;
    calls.length = 0;
    const sent = await run();
    assert.equal(sent[0].drafted, false);
    assert.ok(calls.some(call => call.url.includes('/upload/gmail/v1/users/me/messages/send')));
    keys.delete('podForward|6684999');
    customerThread = { ...customerThread, messages: [...customerThread.messages, msg('c1m3', ME, ORDER, 'Teresa <teresa@mineralstech.com>', 'POD attached', day(15, 8), [pod])] };
    clock += 31 * 60 * 1000;
    calls.length = 0;
    assert.deepEqual(await run(), [{ freightBill: '6684999', order: '2555805', forwardAlready: true }]);
    assert.equal(calls.some(call => call.method === 'POST'), false);
  } finally {
    Date.now = realNow;
    globalThis.fetch = realFetch;
    delete process.env.GMAIL_REQUEST_SPACING_MS;
  }
});

test('tenders are searched for, and the tender PDF font\'s "Arerican Colloid" is AMERI (AF Transport, 12/17)', () => {
  assert.match(DISPATCH_QUERY, /subject:"Load Tender"/);
  assert.deepEqual(parseDispatchSubject('Landstar Revised Load Tender 7785171 (Freight Bill Number)'), { kind: 'carrier', freightBill: '7785171', tender: true });
  const tender = 'Freight Bill # 7785171 Load Number: 195102827 Stop # 1 Pickup Target Window 12/17/2026 08:00 Location Arerican Colloid Address 92 Hwy 37 Address LOVELL, WY 82431 Stop # 2 Delivery 12/21/2026';
  assert.equal(isAmeriDispatch(parseDispatchPdf(tender), []), true);
});
