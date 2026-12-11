import test from 'node:test';
import assert from 'node:assert/strict';
import { withDay, withHours, dayChoices, deliveryChoices, readSchedule } from './scheduleQuick.js';

test('calendar quick picks: a day keeps the hours, hours keep the day, delivery counts from pickup (12/11)', () => {
  assert.equal(withDay('12/11/2026 0700 - 1500', new Date(2026, 11, 14)), '12/14/2026 0700 - 1500');
  assert.equal(withDay('', new Date(2026, 11, 14)), '12/14/2026 0800 - 1600', 'no hours yet: 8 to 4');
  assert.equal(withHours('12/14/2026 0800 - 1600', ['0600', '1400']), '12/14/2026 0600 - 1400');
  assert.equal(withHours('12/06/2026 0800 - 12/11/2026 1600', ['0700', '1500']), '12/06/2026 0700 - 12/11/2026 1500', 'a window over several days keeps its days');
  const days = dayChoices(new Date(2026, 11, 11));
  assert.deepEqual(days.slice(0, 3).map(day => day.label), ['Today', 'Tomorrow', 'Sun 12/13']);
  const delivery = deliveryChoices('12/11/2026 0800 - 1600');
  assert.deepEqual(delivery.map(day => day.label), ['Same day (Fri 12/11)', 'Next day (Mon 12/14)', '+2 days (Tue 12/15)', '+3 days (Wed 12/16)'], 'Friday pickup: weekends never deliver');
  assert.deepEqual(readSchedule('12/14/2026 0800 - 1600').hours, ['0800', '1600']);
  assert.deepEqual(deliveryChoices(''), []);
});
