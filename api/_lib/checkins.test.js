import test from 'node:test';
import assert from 'node:assert/strict';
import { dueCheckins, checkinText, isUrgentText } from './checkins.js';

const now = new Date(2026, 10, 29, 8, 0);
const booked = (id, extra = {}) => ({ id, status: 'BOOKED', driver: 'Rodney', driverPhone: '(555) 555-0100', pickupTime: '11/28/2026 0800 - 1000', deliveryTime: '11/30/2026 0800 - 1500', origCity: 'LUCKEY', destCity: 'WARREN', ...extra });

test('drivers on the road today get one check-in text', () => {
  const map = { 'R X O 2429200 - Panels': [
    booked('1'),
    booked('2', { pickupTime: '11/30/2026 0800' }),
    booked('3', { deliveryTime: '11/28/2026 1500' }),
    booked('4', { trackingStage: 'Delivered' }),
    booked('5', { driverPhone: '' }),
    booked('6', { status: 'OPEN' })
  ] };
  assert.deepEqual(dueCheckins(map, {}, now).map(item => item.load.id), ['1'], 'not before pickup, not after delivery, not delivered, needs a phone, booked only');
  assert.equal(dueCheckins(map, {}, now)[0].to, '+15555550100');
  assert.deepEqual(dueCheckins(map, { 'R X O 2429200 - Panels|1': '2026-11-29' }, now), [], 'already texted today');
});

test('the check-in text and urgent replies', () => {
  assert.equal(checkinText(booked('24763776', { landstarLoadId: '191000777' })), 'Good morning Rodney, Daniel with Landstar here. Please reply with your location and ETA for Landstar #191000777 (Luckey -> Warren). Thank you! Reply STOP to stop texts.');
  assert.equal(isUrgentText('broke down on I-40, waiting on tow'), true);
  assert.equal(isUrgentText('In Memphis, ETA 3pm'), false);
});

test('pickup morning: the text asks if the driver is good to go and the ETA to the shipper (12/12)', () => {
  const morning = booked('9', { pickupTime: '11/29/2026 0800 - 1000', origCity: 'BARTOW', origSt: 'FL', landstarLoadId: '191000999' });
  assert.match(checkinText(morning, now), /^Good morning Rodney, Daniel with Landstar here\. Are you good to go for today's pickup in Bartow, FL \(Landstar #191000999\)\? Please reply with your ETA to the shipper\./);
  assert.match(checkinText({ ...morning, trackingStage: 'Loaded' }, now), /location and ETA/, 'already loaded: the usual text');
  assert.match(checkinText(booked('24763776'), now), /location and ETA/, 'picked up yesterday: the usual text');
});
