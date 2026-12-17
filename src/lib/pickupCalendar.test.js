import test from 'node:test';
import assert from 'node:assert/strict';
import { dayKey, parseDayKey, addDays, weekdayOf, dayLabel, monthWeeks, shiftMonth, monthTitle, parseDayText } from './pickupCalendar.js';

test('calendar days: keys, moving by days, weekday and the label on the Date button (12/14)', () => {
  assert.equal(dayKey(2026, 11, 5), '2026-12-05');
  assert.deepEqual(parseDayKey('2026-12-14'), { year: 2026, month: 11, date: 14 });
  assert.equal(parseDayKey('2026-02-30'), null);
  assert.equal(parseDayKey('12/14/2026'), null);
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(weekdayOf('2026-12-14'), 1, '12/14/2026 is a Monday');
  assert.equal(dayLabel('2026-12-16'), 'Wed 12/16');
  assert.equal(dayLabel(''), '');
  assert.equal(monthTitle(2026, 11), 'December 2026');
  assert.deepEqual(shiftMonth(2026, 11, 1), { year: 2027, month: 0 });
  assert.deepEqual(shiftMonth(2026, 0, -1), { year: 2025, month: 11 });
});

test('a month page: whole weeks from Sunday, the days of the months around it filled in (12/14)', () => {
  const weeks = monthWeeks(2026, 11); // December 2026: the 1st is a Tuesday, the 31st a Thursday
  assert.equal(weeks.length, 5);
  assert.ok(weeks.every(week => week.length === 7));
  assert.deepEqual(weeks[0].map(cell => cell.day.slice(8)), ['29', '30', '01', '02', '03', '04', '05']);
  assert.deepEqual(weeks[0].map(cell => cell.inMonth), [false, false, true, true, true, true, true]);
  assert.equal(weeks[4][4].day, '2026-12-31');
  assert.equal(weeks[4][6].day, '2027-01-02');
  assert.equal(monthWeeks(2026, 7).length, 6, 'August 2026 starts on a Saturday: six weeks');
  assert.equal(monthWeeks(2026, 1).length, 4, 'February 2026 starts on a Sunday and has 28 days: four weeks');
});

test('a typed or spoken day becomes a calendar day (12/14)', () => {
  const today = '2026-12-14'; // Monday
  assert.equal(parseDayText('today', today), today);
  assert.equal(parseDayText('Tomorrow', today), '2026-12-15');
  assert.equal(parseDayText('Friday', today), '2026-12-18');
  assert.equal(parseDayText('fri', today), '2026-12-18');
  assert.equal(parseDayText('monday', today), today, 'today counts for its own weekday');
  assert.equal(parseDayText('next monday', today), '2026-12-21');
  assert.equal(parseDayText('next friday', today), '2026-12-18');
  assert.equal(parseDayText('on Thursday', today), '2026-12-17');
  assert.equal(parseDayText('12/18', today), '2026-12-18');
  assert.equal(parseDayText('12-18-26', today), '2026-12-18');
  assert.equal(parseDayText('12/18/2026', today), '2026-12-18');
  assert.equal(parseDayText('12 18', today), '2026-12-18');
  assert.equal(parseDayText('1/5', today), '2027-01-05', 'January typed in December is next year');
  assert.equal(parseDayText('12/1', today), '2026-12-01', 'two weeks back stays this year');
  assert.equal(parseDayText('Dec 18', today), '2026-12-18');
  assert.equal(parseDayText('December 18th', today), '2026-12-18');
  assert.equal(parseDayText('18 dec', today), '2026-12-18');
  assert.equal(parseDayText('January 5 2027', today), '2027-01-05');
  assert.equal(parseDayText('the 18th', today), '2026-12-18');
  assert.equal(parseDayText('3', today), '2027-01-03', 'the 3rd has passed: next month');
  assert.equal(parseDayText('2/30', today), '');
  assert.equal(parseDayText('13/40', today), '');
  assert.equal(parseDayText('chicago', today), '');
  assert.equal(parseDayText('', today), '');
});
