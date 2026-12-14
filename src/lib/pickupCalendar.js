// 📅 The pickup-day calendar of the load list (Daniel 2026-12-14: "Can you make this calendar more user
// friendly"; the browser's own little date picker had tiny days and arrows). Plain calendar days as
// 'YYYY-MM-DD' text, the same form the list's pickup filter uses; no clock times, so no time zones.
// Tested in pickupCalendar.test.js.

const pad = value => String(value).padStart(2, '0');
export const dayKey = (year, month, date) => `${year}-${pad(month + 1)}-${pad(date)}`;

// 'YYYY-MM-DD' -> { year, month (0-11), date }, or null when it is not a real day.
export function parseDayKey(day) {
  const match = String(day || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const [year, month, date] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  const real = new Date(Date.UTC(year, month, date));
  if (real.getUTCFullYear() !== year || real.getUTCMonth() !== month || real.getUTCDate() !== date) return null;
  return { year, month, date };
}

export function addDays(day, count) {
  const parts = parseDayKey(day);
  if (!parts) return '';
  const moved = new Date(Date.UTC(parts.year, parts.month, parts.date + count));
  return dayKey(moved.getUTCFullYear(), moved.getUTCMonth(), moved.getUTCDate());
}

// 0 = Sunday ... 6 = Saturday.
export function weekdayOf(day) {
  const parts = parseDayKey(day);
  return parts ? new Date(Date.UTC(parts.year, parts.month, parts.date)).getUTCDay() : -1;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const weekdayNames = WEEKDAYS;
export const monthTitle = (year, month) => `${MONTHS[month]} ${year}`;

// "Wed 12/16" (on the Date button and in the filter tag).
export function dayLabel(day) {
  const parts = parseDayKey(day);
  return parts ? `${WEEKDAYS[weekdayOf(day)]} ${parts.month + 1}/${parts.date}` : '';
}

// The weeks a month's page shows, Sunday first: [[{ day, inMonth }, x7], ...] (5 or 6 weeks; the days of
// the months before and after fill the first and last week).
export function monthWeeks(year, month) {
  const first = dayKey(year, month, 1);
  const start = addDays(first, -weekdayOf(first));
  const weeks = [];
  for (let week = 0; week < 6; week += 1) {
    const days = Array.from({ length: 7 }, (_, index) => {
      const day = addDays(start, week * 7 + index);
      return { day, inMonth: parseDayKey(day).month === month };
    });
    if (week > 0 && !days.some(cell => cell.inMonth)) break;
    weeks.push(days);
  }
  return weeks;
}

// The month before or after: { year, month }.
export function shiftMonth(year, month, by) {
  const moved = new Date(Date.UTC(year, month + by, 1));
  return { year: moved.getUTCFullYear(), month: moved.getUTCMonth() };
}

const WEEKDAY_WORDS = [
  ['sunday', 'sun'], ['monday', 'mon'], ['tuesday', 'tues', 'tue'], ['wednesday', 'weds', 'wed'],
  ['thursday', 'thurs', 'thur', 'thu'], ['friday', 'fri'], ['saturday', 'sat']
];
const MONTH_WORDS = [
  ['january', 'jan'], ['february', 'feb'], ['march', 'mar'], ['april', 'apr'], ['may'], ['june', 'jun'],
  ['july', 'jul'], ['august', 'aug'], ['september', 'sept', 'sep'], ['october', 'oct'], ['november', 'nov'], ['december', 'dec']
];
const indexOfWord = (lists, word) => lists.findIndex(words => words.includes(word));

// A month and day with no year: this year, or next year when that day is more than a month behind us
// ("1/5" typed in December is January of next year).
function nearestYear(month, date, today) {
  const now = parseDayKey(today);
  const sameYear = dayKey(now.year, month, date);
  if (!parseDayKey(sameYear)) return parseDayKey(dayKey(now.year + 1, month, date)) ? dayKey(now.year + 1, month, date) : '';
  return sameYear < addDays(today, -31) ? dayKey(now.year + 1, month, date) : sameYear;
}

// What Daniel types or says in the calendar's box -> 'YYYY-MM-DD', or '' when it is not a day:
// "today", "tomorrow", "Friday" (the coming one, today included), "next Friday" (the one after today),
// "12/18", "12-18-26", "12 18", "Dec 18", "December 18th", "18 Dec", "the 18th", "18".
export function parseDayText(text, today) {
  if (!parseDayKey(today)) return '';
  const clean = String(text || '').toLowerCase().replace(/[.,]/g, ' ').replace(/\b(\d{1,2})(st|nd|rd|th)\b/g, '$1')
    .replace(/\b(the|on|of|for|pick ?up|pickup|show|loads?)\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean === 'today' || clean === 'now') return today;
  if (clean === 'tomorrow') return addDays(today, 1);
  const words = clean.split(' ');
  // A weekday: the coming one (today counts); "next" = strictly after today.
  const next = words[0] === 'next';
  const weekday = indexOfWord(WEEKDAY_WORDS, words[next ? 1 : 0]);
  if (weekday >= 0 && words.length === (next ? 2 : 1)) {
    const ahead = (weekday - weekdayOf(today) + 7) % 7;
    return addDays(today, next && ahead === 0 ? 7 : ahead);
  }
  // 12/18, 12-18, 12/18/26, 12/18/2026, "12 18"
  const numbers = clean.match(/^(\d{1,2})[\/\- ](\d{1,2})(?:[\/\- ](\d{2}|\d{4}))?$/);
  if (numbers) {
    const [month, date] = [Number(numbers[1]) - 1, Number(numbers[2])];
    if (!numbers[3]) return month >= 0 && month <= 11 ? nearestYear(month, date, today) : '';
    const year = numbers[3].length === 2 ? 2000 + Number(numbers[3]) : Number(numbers[3]);
    return parseDayKey(dayKey(year, month, date)) ? dayKey(year, month, date) : '';
  }
  // Dec 18, December 18 2026, 18 Dec
  const named = clean.match(/^([a-z]+) (\d{1,2})(?: (\d{4}))?$/) || clean.match(/^(\d{1,2}) ([a-z]+)(?: (\d{4}))?$/);
  if (named) {
    const monthFirst = /^[a-z]/.test(named[1]);
    const month = indexOfWord(MONTH_WORDS, monthFirst ? named[1] : named[2]);
    const date = Number(monthFirst ? named[2] : named[1]);
    if (month < 0) return '';
    if (named[3]) return parseDayKey(dayKey(Number(named[3]), month, date)) ? dayKey(Number(named[3]), month, date) : '';
    return nearestYear(month, date, today);
  }
  // "18": the 18th of this month, or of next month when it has passed.
  if (/^\d{1,2}$/.test(clean)) {
    const now = parseDayKey(today);
    const date = Number(clean);
    const thisMonth = dayKey(now.year, now.month, date);
    if (parseDayKey(thisMonth) && thisMonth >= today) return thisMonth;
    const after = shiftMonth(now.year, now.month, 1);
    const nextMonth = dayKey(after.year, after.month, date);
    return parseDayKey(nextMonth) ? nextMonth : '';
  }
  return '';
}
