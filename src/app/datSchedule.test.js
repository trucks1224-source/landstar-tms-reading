import test from 'node:test';
import assert from 'node:assert/strict';
import { datTransitDays, deliveryDayFor, applyDatScheduleDefaults } from './datSchedule.js';

test('transit days by miles: under 700 one, 700-1200 two, 1200 and up three', () => {
  assert.equal(datTransitDays('996'), 2);
  assert.equal(datTransitDays('699'), 1);
  assert.equal(datTransitDays('700'), 2);
  assert.equal(datTransitDays('1,199'), 2);
  assert.equal(datTransitDays('1200'), 3);
  assert.equal(datTransitDays(''), 0);
});

test('weekend days count as transit, but a weekend delivery moves to Monday (12/09)', () => {
  const friday = new Date(2026, 11, 11);
  assert.equal(deliveryDayFor(friday, 1).getDate(), 14, 'Friday + 1 = Saturday -> Monday');
  assert.equal(deliveryDayFor(friday, 2).getDate(), 14, 'Friday + 2 = Sunday -> Monday');
  assert.equal(deliveryDayFor(friday, 3).getDate(), 14, 'Friday + 3 = Monday');
  assert.equal(deliveryDayFor(new Date(2026, 11, 10), 3).getDate(), 14, 'Thursday + 3 = Sunday -> Monday');
  assert.equal(deliveryDayFor(new Date(2026, 11, 9), 2).getDate(), 11, 'Wednesday + 2 = Friday');
});

test('a DAT load gets 0800-1600 pickup and a delivery date from its miles (12/09 Thida -> Shippensburg, 996 mi)', () => {
  const load = applyDatScheduleDefaults({ pickupTime: '12/09/2026 0800 - 1600', deliveryTime: '0800 - 1600', miles: '996' });
  assert.equal(load.pickupTime, '12/09/2026 0800 - 1600');
  assert.equal(load.deliveryTime, '12/11/2026 0800 - 1600');
  assert.equal(load.delDate, 'DFL: 12/11/2026');
  assert.equal(applyDatScheduleDefaults({ pickupTime: '12/10/2026', deliveryTime: '', miles: '450' }).pickupTime, '12/10/2026 0800 - 1600', 'no hours -> 8 to 4');
  assert.equal(applyDatScheduleDefaults({ pickupTime: '12/11/2026', deliveryTime: '', miles: '450' }).deliveryTime, '12/14/2026 0800 - 1600', 'Friday pickup delivers Monday');
  assert.equal(applyDatScheduleDefaults({ pickupTime: '12/10/2026 0700 - 1100', deliveryTime: '', miles: '1500' }).pickupTime, '12/10/2026 0700 - 1100', 'hours shown are kept');
  const read = { pickupTime: '12/10/2026 0600', deliveryTime: '12/12/2026 1400', miles: '300' };
  assert.deepEqual(applyDatScheduleDefaults(read), read, 'a delivery date the screenshot shows is kept');
  assert.equal(applyDatScheduleDefaults({ pickupTime: '12/10/2026', deliveryTime: '', miles: '' }).deliveryTime, '', 'no miles: nothing guessed');
});

test('a pickup over two days (DAT "12/9 - 12/11") is first day 0800 to last day 1600; delivery counts from the last day', () => {
  const load = applyDatScheduleDefaults({ pickupTime: '12/09/2026 - 12/11/2026', deliveryTime: '', miles: '1224' });
  assert.equal(load.pickupTime, '12/09/2026 0800 - 12/11/2026 1600');
  assert.equal(load.deliveryTime, '12/14/2026 0800 - 1600', 'Friday 12/11 + 3 = Monday');
});
