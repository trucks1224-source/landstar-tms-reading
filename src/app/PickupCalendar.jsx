// 📅 Pickup-day calendar under the load list's day row (Daniel 2026-12-14: "Can you make this calendar more
// user friendly"). It replaces the browser's own date picker, whose days and arrows were too small to click:
// big day buttons, big month arrows, the number of loads picking up on each day (with the list's other
// filters on), and a box that takes a typed or spoken day ("Friday", "12/18", "Dec 18").
// Used like a date box: value 'YYYY-MM-DD', onChange({ target: { value } }). Days: src/lib/pickupCalendar.js.
import React, { useState } from 'react';
import { parseDayKey, monthWeeks, shiftMonth, monthTitle, weekdayNames, parseDayText, dayLabel } from '../lib/pickupCalendar.js';

function CalendarPanel({ id, value, counts, today, onPick, onClose }) {
  const start = parseDayKey(value) || parseDayKey(today);
  const [shown, setShown] = useState({ year: start.year, month: start.month });
  const [typed, setTyped] = useState('');
  const [missed, setMissed] = useState(false);
  const weeks = monthWeeks(shown.year, shown.month);
  const go = () => {
    const day = parseDayText(typed, today);
    if (day) onPick(day);
    else setMissed(true);
  };
  // A mouse or a keyboard: the box is ready to type or speak into. A phone: no keyboard over the calendar.
  const typeFirst = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && !window.matchMedia('(pointer: coarse)').matches;
  return (
    <div id={id} className="tms-cal" role="dialog" aria-label="Pickup day calendar" onKeyDown={event => { if (event.key === 'Escape') onClose(); }}>
      <div className="tms-cal-head">
        <button type="button" className="tms-slim-btn" aria-label="Month before" title="Month before"
          onClick={() => setShown(shiftMonth(shown.year, shown.month, -1))}>◀</button>
        <span className="tms-cal-title" aria-live="polite">{monthTitle(shown.year, shown.month)}</span>
        <button type="button" className="tms-slim-btn" aria-label="Month after" title="Month after"
          onClick={() => setShown(shiftMonth(shown.year, shown.month, 1))}>▶</button>
        <button type="button" className="tms-slim-btn tms-cal-close" onClick={onClose}>Close</button>
      </div>
      <div className="tms-cal-grid">
        {weekdayNames.map(name => <span key={name} className="tms-cal-weekday">{name}</span>)}
        {weeks.flat().map(({ day, inMonth }) => {
          const count = Number(counts?.[day]) || 0;
          return (
            <button
              key={day}
              type="button"
              className="tms-cal-day"
              data-out={!inMonth}
              data-today={day === today}
              data-loads={count > 0}
              aria-pressed={day === value}
              aria-label={`${dayLabel(day)}, ${count ? `${count} load${count === 1 ? '' : 's'}` : 'no loads'}`}
              title={`${dayLabel(day)}${day === today ? ' (today)' : ''}: ${count ? `${count.toLocaleString('en-US')} load${count === 1 ? '' : 's'}` : 'no loads'}`}
              onClick={() => onPick(day)}
            >
              <span className="tms-cal-num">{Number(day.slice(8))}</span>
              <span className="tms-cal-count">{count ? count.toLocaleString('en-US') : ''}</span>
            </button>
          );
        })}
      </div>
      <form className="tms-cal-type" onSubmit={event => { event.preventDefault(); go(); }}>
        <input
          type="text"
          value={typed}
          onChange={event => { setTyped(event.target.value); setMissed(false); }}
          placeholder="Or type a day: Friday, 12/18"
          aria-label="Type a pickup day"
          className="tms-slim-input"
          autoFocus={typeFirst}
        />
        <button type="submit" className="tms-slim-btn" data-tone="violet" disabled={!typed.trim()}>Go</button>
      </form>
      {missed
        ? <p className="tms-cal-hint" role="alert">I did not get that day. Try "Friday", "12/18" or "Dec 18".</p>
        : <p className="tms-cal-note">The small number is how many loads pick up that day.</p>}
    </div>
  );
}

export default function PickupCalendar({ id, open = false, value = '', counts = {}, today, onChange, onClose }) {
  if (!open) return null;
  const pick = day => {
    onChange({ target: { value: day } });
    onClose();
  };
  return <CalendarPanel id={id} value={value} counts={counts} today={today} onPick={pick} onClose={onClose} />;
}
