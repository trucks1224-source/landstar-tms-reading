// 📅 Quick picks for the pickup / delivery calendar (Daniel 2026-12-11: "Is there any way to make the
// calendar more user friendly as well"). One tap sets a day or the hours, keeping the other part.
// Values look like "12/14/2026 0800 - 1600" or "12/06/2026 0800 - 12/11/2026 1600".
// Tested in scheduleQuick.test.js.

const pad = value => String(value).padStart(2, '0');
export const dayText = date => `${pad(date.getMonth() + 1)}/${pad(date.getDate())}/${date.getFullYear()}`;
const DATE = /(\d{1,2})\/(\d{1,2})\/(\d{4})/g;
export const DEFAULT_HOURS = ['0800', '1600'];
export const HOUR_CHOICES = [['0600', '1400'], ['0700', '1500'], ['0800', '1600'], ['0800', '1700'], ['0900', '1700'], ['0000', '2359']];

// { dates: [Date], hours: [from, to] } read from a schedule text.
export function readSchedule(text) {
  const value = String(text || '');
  const dates = [...value.matchAll(DATE)].map(match => new Date(Number(match[3]), Number(match[1]) - 1, Number(match[2])));
  const hours = [...value.replace(DATE, ' ').matchAll(/\b(\d{4})\b/g)].map(match => match[1]);
  return { dates, hours: hours.length >= 2 ? [hours[0], hours[hours.length - 1]] : hours.length === 1 ? [hours[0], hours[0]] : null };
}

// One day with hours: "12/14/2026 0800 - 1600".
export function scheduleOn(date, hours = DEFAULT_HOURS) {
  const [from, to] = hours || DEFAULT_HOURS;
  return from === to ? `${dayText(date)} ${from}` : `${dayText(date)} ${from} - ${to}`;
}

// The day picked, keeping the hours already there.
export function withDay(text, date) {
  return scheduleOn(date, readSchedule(text).hours || DEFAULT_HOURS);
}

// The hours picked, keeping the day(s) already there (today when none).
export function withHours(text, hours, today = new Date()) {
  const { dates } = readSchedule(text);
  const first = dates[0] || today;
  const last = dates[dates.length - 1] || first;
  if (dayText(first) === dayText(last)) return scheduleOn(first, hours);
  return `${dayText(first)} ${hours[0]} - ${dayText(last)} ${hours[1]}`;
}

// The next 8 days from today: [{ date, label }] ("Today", "Tomorrow", "Mon 12/14").
export function dayChoices(today = new Date(), count = 8) {
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + index);
    const label = index === 0 ? 'Today' : index === 1 ? 'Tomorrow' : `${names[date.getDay()]} ${date.getMonth() + 1}/${date.getDate()}`;
    return { date, label };
  });
}

// Delivery days counted from the pickup's last day: same day, then the next three weekdays.
export function deliveryChoices(pickupText) {
  const { dates } = readSchedule(pickupText);
  const last = dates[dates.length - 1];
  if (!last) return [];
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  // Business days after the pickup (a weekend never delivers), each day once.
  const out = [{ date: new Date(last), label: `Same day (${names[last.getDay()]} ${last.getMonth() + 1}/${last.getDate()})` }];
  const date = new Date(last);
  for (let step = 1; out.length < 4; step += 1) {
    date.setDate(date.getDate() + 1);
    if (date.getDay() === 0 || date.getDay() === 6) continue;
    const day = new Date(date);
    const label = out.length === 1 ? 'Next day' : `+${out.length} days`;
    out.push({ date: day, label: `${label} (${names[day.getDay()]} ${day.getMonth() + 1}/${day.getDate()})` });
  }
  return out;
}

export const hoursLabel = ([from, to]) => (from === '0000' && to === '2359' ? 'Any time' : `${from.slice(0, 2)}-${to.slice(0, 2)}`);
