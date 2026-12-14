// Moved out of App.jsx (Daniel 2026-11-27: splitting the TMS's main file). App.jsx imports
// everything here, so it is used exactly as before.
import { useState, useEffect } from 'react';
import { summarizeBookings, isSnbBooking, addBookingEntry } from './bookings.js';

// ---------- Bookings report ----------
// Every booked load is logged here (customer, line haul, when), so weekly and monthly
// booking totals survive deliveries, imports and deletions (Daniel's rule, 2026-11-13).
const bookingLogKey = 'landstar_bookingLog';

// Weekly and monthly booking totals from the booking log: how many loads were booked,
// for which customers, and the total line haul.
// loadTeamBookings (owner only): Olga's (ANP) booked loads from the server, counted in My bookings
// under the same customers as Daniel's (Daniel 2026-12-07: "me and ANP follow the same report").
function BookingsReportPage({ onBack, fuelRates = null, loadTeamBookings = null, paidIndex = null }) {
  const [log, setLog] = useState([]);
  const [teamLog, setTeamLog] = useState([]);
  const [teamError, setTeamError] = useState('');
  useEffect(() => {
    if (!loadTeamBookings) return undefined;
    let cancelled = false;
    const read = async () => {
      try {
        const loads = await loadTeamBookings();
        if (cancelled) return;
        setTeamLog((loads || []).reduce((entries, load) => addBookingEntry(entries, load.customer, load), []));
        setTeamError('');
      } catch (error) {
        if (!cancelled) setTeamError(error.message || "Teammates' bookings could not be read.");
      }
    };
    read();
    const timer = setInterval(read, 5 * 60 * 1000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [loadTeamBookings]);
  useEffect(() => {
    const read = () => {
      try {
        setLog(JSON.parse(localStorage.getItem(bookingLogKey) || '[]'));
      } catch {
        setLog([]);
      }
    };
    read();
    // Stays current while open: removals, new bookings and cloud sync all re-read the log.
    window.addEventListener('landstar-data-changed', read);
    const timer = setInterval(read, 5000);
    return () => {
      window.removeEventListener('landstar-data-changed', read);
      clearInterval(timer);
    };
  }, []);
  // Two reports (Daniel 2026-11-30: "make Ivan's report separately; I want to see what he books
  // and what I book on my side"): his bookings (R X O 2429200 - SNB) are not in Mine.
  const [view, setView] = useState('mine');
  // Teammates' own-account bookings (server): Olga's go to Mine, Ivan's (named "... - SNB") to his tab.
  const ivanLog = [...log, ...teamLog].filter(entry => isSnbBooking(entry?.customer));
  const shownLog = view === 'ivan' ? ivanLog : [...log, ...teamLog].filter(entry => !isSnbBooking(entry?.customer));
  const { weeks, months } = summarizeBookings(shownLog, fuelRates, paidIndex);
  const tab = active => `rounded-lg px-4 text-sm font-semibold cursor-pointer ${active ? 'bg-sky-700 text-white' : 'bg-slate-700 hover:bg-slate-600 text-gray-100'}`;
  const money = value => `$${(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const dayLabel = time => {
    const date = new Date(time);
    return `${String(date.getMonth() + 1).padStart(2, '0')}/${String(date.getDate()).padStart(2, '0')}`;
  };
  const weekLabel = start => `${dayLabel(start)} - ${dayLabel(start + 6 * 86400000)}/${String(new Date(start + 6 * 86400000).getFullYear()).slice(2)}`;
  const monthLabel = key => {
    const [year, month] = key.split('-').map(Number);
    return new Date(year, month - 1, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' });
  };
  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-xl font-bold tracking-wide">📊 Bookings Report{view === 'ivan' ? ' · Ivan (SNB)' : ''}</h2>
        <button type="button" onClick={onBack} className="bg-slate-700 hover:bg-slate-600 text-white px-3 py-1 rounded text-xs font-semibold cursor-pointer">Back to loads</button>
      </div>
      <div className="flex gap-2 mb-4" role="group" aria-label="Whose bookings">
        <button type="button" aria-pressed={view === 'mine'} onClick={() => setView('mine')} className={tab(view === 'mine')} style={{ minHeight: 38 }}>My bookings</button>
        <button type="button" aria-pressed={view === 'ivan'} onClick={() => setView('ivan')} className={tab(view === 'ivan')} style={{ minHeight: 38 }}>Ivan (SNB) · {ivanLog.filter(entry => !entry?.removed).length}</button>
      </div>
      {teamError && <p className="text-amber-300 text-sm mb-2">⚠ {view === 'mine' ? "Olga's (ANP)" : "Ivan's own-account"} bookings are not included right now: {teamError}</p>}
      {!weeks.length && <p className="text-gray-400 text-sm">{view === 'ivan' ? 'Ivan has no bookings recorded yet.' : 'No bookings recorded yet. Book a load and it shows up here.'}</p>}
      <div className="space-y-4">
        {weeks.map(week => (
          <div key={week.start} className="bg-[#161f36]/40 border border-[#1c2541] rounded-xl p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <h3 className="font-bold text-sky-300">Week {weekLabel(week.start)}</h3>
              <span className="text-sm text-gray-100 font-semibold">{week.loads} load{week.loads === 1 ? '' : 's'} booked · Line haul {money(week.lineHaul)} · Total booked {money(week.total)} · Potential {money(week.potential)}</span>
            </div>
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="text-gray-400"><th className="py-1 font-semibold">Customer</th><th className="py-1 font-semibold text-right">Loads</th><th className="py-1 font-semibold text-right">Line haul</th><th className="py-1 font-semibold text-right" title="What the customer pays. Line haul is this minus fuel and extras like loading">Total booked</th><th className="py-1 font-semibold text-right" title="5% of the line haul; straight trucks (D-ST, D-LG, D-RF) pay 11%">Potential</th></tr>
              </thead>
              <tbody>
                {week.customers.map(entry => (
                  <tr key={entry.customer} className={`border-t border-[#1c2541]${entry.snb ? ' text-amber-200 italic' : ''}`} title={entry.snb ? "Ivan's bookings (R X O 2429200 - SNB); included in the week total" : undefined}>
                    <td className="py-1">{entry.customer}</td>
                    <td className="py-1 text-right">{entry.loads}</td>
                    <td className="py-1 text-right">{money(entry.lineHaul)}</td>
                    <td className="py-1 text-right">{money(entry.total)}</td>
                    <td className="py-1 text-right">{money(entry.potential)}</td>
                  </tr>
                ))}
                <tr className="border-t border-[#1c2541] font-bold text-gray-100">
                  <td className="py-1">Week total</td>
                  <td className="py-1 text-right">{week.loads}</td>
                  <td className="py-1 text-right">{money(week.lineHaul)}</td>
                  <td className="py-1 text-right">{money(week.total)}</td>
                  <td className="py-1 text-right">{money(week.potential)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        ))}
      </div>
      {months.length > 0 && (
        <div className="bg-[#161f36]/40 border border-[#1c2541] rounded-xl p-4 mt-6">
          <h3 className="font-bold text-emerald-300 mb-2">Monthly totals</h3>
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="text-gray-400"><th className="py-1 font-semibold">Month</th><th className="py-1 font-semibold text-right">Loads booked</th><th className="py-1 font-semibold text-right">Line haul</th><th className="py-1 font-semibold text-right" title="What the customer pays. Line haul is this minus fuel and extras like loading">Total booked</th><th className="py-1 font-semibold text-right" title="5% of the line haul; straight trucks (D-ST, D-LG, D-RF) pay 11%">Potential</th></tr>
            </thead>
            <tbody>
              {months.map(month => (
                <tr key={month.month} className="border-t border-[#1c2541]">
                  <td className="py-1">{monthLabel(month.month)}</td>
                  <td className="py-1 text-right">{month.loads}</td>
                  <td className="py-1 text-right">{money(month.lineHaul)}</td>
                  <td className="py-1 text-right">{money(month.total)}</td>
                  <td className="py-1 text-right">{money(month.potential)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export {
  bookingLogKey,
  BookingsReportPage
};
