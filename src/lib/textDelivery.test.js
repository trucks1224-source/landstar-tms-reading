import assert from 'node:assert/strict';
import test from 'node:test';
import { phoneKey, whyNotDelivered, textState, textLine, loadTextLines, morningTextReport, SETTLE_MS } from './textDelivery.js';

const timeText = () => '7:00 AM';
const at = Date.parse('2026-12-15T13:00:10Z');
const message = (to, status, extra = {}) => ({ to, status, errorCode: 0, errorMessage: '', at, kind: 'checkin', ...extra });

test('a phone number is compared by its 10 digits', () => {
  assert.equal(phoneKey('+1 (555) 555-0100'), '5555550100');
  assert.equal(phoneKey('555.555.0100'), '5555550100');
  assert.equal(phoneKey(''), '');
});

test('what the texting service says, in plain words', () => {
  assert.equal(textState({ status: 'delivered' }), 'delivered');
  assert.equal(textState({ status: 'undelivered' }), 'failed');
  assert.equal(textState({ status: 'failed' }), 'failed');
  assert.equal(textState({ status: 'sent' }), 'sent', 'handed to the phone company, never confirmed by the phone');
  assert.equal(textState({ status: 'queued' }), 'waiting');
  assert.equal(textLine(message('+15555550100', 'delivered'), { timeText }), 'Morning text delivered 7:00 AM');
  assert.equal(textLine(message('+15555550100', 'sent'), { timeText }), 'Morning text sent 7:00 AM, but the phone has not confirmed it');
  assert.equal(textLine(message('+15555550100', 'queued'), { timeText }), 'Morning text on its way');
  assert.equal(textLine(message('+15555550100', 'undelivered', { errorCode: 30007 }), { timeText }), "Morning text NOT delivered: the driver's phone company filtered it as spam");
  assert.equal(textLine(message('+15555550100', 'delivered', { kind: 'paperwork' }), { timeText }), 'Paperwork link text delivered 7:00 AM');
  assert.match(whyNotDelivered(30034), /not registered for business texts/);
  assert.equal(whyNotDelivered(21610), 'the driver replied STOP to this number');
  assert.equal(whyNotDelivered(39999, 'Something new.'), 'error 39999 (Something new)', "an unknown code keeps the service's own words");
  assert.equal(whyNotDelivered(0, ''), 'no reason was given');
});

test("a booked load shows its driver's texts of the day, and a morning text the service refused", () => {
  const delivery = {
    messages: [
      message('+15555550100', 'delivered'),
      message('+15555550100', 'undelivered', { kind: 'paperwork', errorCode: 30003, at: at + 3 * 60 * 60 * 1000 }),
      message('+15555550100', 'queued', { at: at - 60000 }),
      message('+15555550177', 'delivered')
    ],
    refused: [{ customer: 'AMERI 18347- ATZ', loadId: '2555983', code: 21610, message: 'Attempt to send to unsubscribed recipient', at }]
  };
  const lines = loadTextLines(delivery, 'R X O 2429200 - VAN', { id: '32282073', driverPhone: '(555) 555-0100' }, { timeText });
  assert.deepEqual(lines, [
    { state: 'failed', line: 'Paperwork link text NOT delivered: the phone was off or out of reach' },
    { state: 'delivered', line: 'Morning text delivered 7:00 AM' }
  ], 'newest first, one line per kind (the older check-in try is left out)');
  // The service would not even take this one: said on its load, whatever its phone.
  assert.deepEqual(loadTextLines(delivery, 'AMERI 18347- ATZ', { id: '2555983', driverPhone: '5555550123' }, { timeText }),
    [{ state: 'failed', line: 'Morning text NOT sent: the driver replied STOP to this number' }]);
  // No text today, no phone, or nothing read yet: nothing to show.
  assert.deepEqual(loadTextLines(delivery, 'A', { id: '1', driverPhone: '5555550999' }), []);
  assert.deepEqual(loadTextLines(delivery, 'A', { id: '1', driverPhone: '' }), []);
  assert.deepEqual(loadTextLines(null, 'A', { id: '1', driverPhone: '5555550100' }), []);
});

test('the morning notice: how many reached the phone, and which drivers did not get it', () => {
  const entries = [
    { customer: 'R X O 2429200 - VAN', load: { id: '32282073', driver: 'Pat Driver', driverPhone: '5555550100' } },
    { customer: 'Para 1522166 - HAZ', load: { id: '2297013', driver: 'Sam Hauler', driverPhone: '5555550101' } }
  ];
  const now = at + SETTLE_MS + 1000;
  const good = morningTextReport({ messages: [message('+15555550100', 'delivered'), message('+15555550101', 'delivered')] }, entries, { now });
  assert.equal(good.tone, 'auto');
  assert.equal(good.text, '📱 Morning driver texts (2 drivers): 2 delivered.');
  const mixed = morningTextReport({
    messages: [message('+15555550100', 'delivered'), message('+15555550101', 'undelivered', { errorCode: 30006 }), message('+15555550102', 'sent')],
    refused: [{ customer: 'AMERI 18347- ATZ', loadId: '2555983', code: 21610, message: '', at }]
  }, entries, { now });
  assert.equal(mixed.tone, 'warn');
  assert.equal(mixed.text, '📱 Morning driver texts (4 drivers): 1 delivered, 1 sent but not confirmed by the phone, 1 NOT delivered, 1 not sent at all. '
    + '#2297013 Sam: that number is a landline or cannot get texts; #2555983: the driver replied STOP to this number. Those drivers did not get the text.');
  // Every one failed the same way: said once, as a problem with the texting number.
  const blocked = morningTextReport({ messages: [
    message('+15555550100', 'undelivered', { errorCode: 30034 }), message('+15555550101', 'undelivered', { errorCode: 30034 }), message('+15555550199', 'undelivered', { errorCode: 30034 })
  ] }, entries, { now });
  assert.match(blocked.text, /3 NOT delivered\. All 3 for the same reason: the texting number is not registered for business texts yet \(A2P 10DLC\) \(#32282073 Pat, #2297013 Sam, the phone ending 0199\)\. Those drivers did not get the text\.$/);
  // Still going out: no notice yet; ten minutes later it is said as it stands.
  const moving = { messages: [message('+15555550100', 'delivered'), message('+15555550101', 'queued')] };
  assert.equal(morningTextReport(moving, entries, { now: at + 60000 }), null);
  assert.match(morningTextReport(moving, entries, { now }).text, /1 delivered, 1 still on the way\.$/);
  // Two tries to one phone count once (the newest); other kinds of text are not the morning texts.
  const twice = morningTextReport({ messages: [
    message('+15555550100', 'undelivered', { errorCode: 30003, at: at - 5000 }), message('+15555550100', 'delivered'), message('+15555550101', 'delivered', { kind: 'lane' })
  ] }, entries, { now });
  assert.equal(twice.text, '📱 Morning driver texts (1 driver): 1 delivered.');
  assert.equal(morningTextReport({ messages: [message('+15555550101', 'delivered', { kind: 'paperwork' })] }, entries, { now }), null);
  assert.equal(morningTextReport(null, entries), null);
  assert.equal(good.day, new Date(at).toDateString());
});

test('which text a message is, from its words', async () => {
  const { textKind } = await import('./textDelivery.js');
  assert.equal(textKind("Good morning Pat, Daniel with Landstar here. Are you good to go for today's pickup in Dallas, TX (Landstar #1)? Please reply with your ETA to the shipper."), 'checkin');
  assert.equal(textKind('Good morning Sam, Daniel with Landstar here. Please reply with your location and ETA for load 2.'), 'checkin');
  assert.equal(textKind('Hi Lee, Daniel with Landstar here. New loads on your lanes:\nLandstar #1 Dallas, TX -> Edison, NJ'), 'lane');
  assert.equal(textKind('Upload your paperwork here: https://landstar-tms-reading-cffe.vercel.app/p/AbC123xyz_9'), 'paperwork');
  assert.equal(textKind('Thanks for calling. Loads near you: ...'), 'other');
  assert.equal(textKind(''), 'other');
});
