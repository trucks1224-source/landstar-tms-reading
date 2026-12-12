import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDispatchSubject, parseDispatchPdf, isAmeriDispatch, dispatchRecipients, buildDispatchNotice, sentKey } from './_lib/ameriDispatch.js';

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
