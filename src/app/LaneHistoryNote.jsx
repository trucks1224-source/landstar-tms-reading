// Lane history on a load's details (Daniel 2026-11-28: "know your best lanes"): what was booked
// before on this lane, the last driver, and a warning with a suggested rate when this load's rate is
// more than 10% under what drivers took. Numbers come from src/lib/laneHistory.js.
import React, { useMemo } from 'react';
import { laneStats, rateWarning } from '../lib/laneHistory.js';
import { laneDrivers } from '../lib/laneTexts.js';

const dollars = value => `$${Number(value || 0).toLocaleString('en-US')}`;

// approvedDrivers ({ phone: name }, Daniel only, else null): drivers who hauled this lane get a
// button to turn on texts about new loads on their lanes (src/lib/laneTexts.js).
export default function LaneHistoryNote({ customerOrdersMap, load, approvedDrivers = null, onToggleDriver }) {
  const stats = useMemo(() => laneStats(customerOrdersMap, load), [customerOrdersMap, load]);
  const drivers = useMemo(() => (approvedDrivers ? laneDrivers(customerOrdersMap, load).slice(0, 4) : []), [customerOrdersMap, load, approvedDrivers]);
  if (!stats) return null;
  const warning = rateWarning(load, stats);
  const lane = stats.scope === 'city' ? `${load.origCity} → ${load.destCity}` : `${load.origSt} → ${load.destSt}`;
  const last = stats.last;
  return (
    <div className={`rounded-lg border px-3 py-2 mb-3 text-sm ${warning.low ? 'border-amber-500 bg-amber-950/40 text-amber-100' : 'border-[#1c2541] bg-[#0b132b] text-gray-200'}`}
      role="note" aria-label="Lane history">
      <div>
        📈 <b>{lane}</b>: booked {stats.count}× before, average {dollars(stats.average)}
        {stats.count > 1 && ` (${dollars(stats.lowest)}–${dollars(stats.highest)})`}
        {last && ` · last ${dollars(last.rate)}${last.driver ? ` with ${last.driver}` : ''}`}
      </div>
      {warning.low && (
        <div className="mt-1 font-semibold">
          ⚠️ This rate is {warning.percent}% under what drivers took on this lane. Suggested: {dollars(warning.suggested)}
        </div>
      )}
      {drivers.length > 0 && (
        <div className="flex flex-wrap gap-2 mt-2" role="group" aria-label="Text drivers new loads on their lanes">
          {drivers.map(driver => {
            const on = Object.prototype.hasOwnProperty.call(approvedDrivers, driver.phone);
            return (
              <button key={driver.phone} type="button" aria-pressed={on} onClick={() => onToggleDriver?.(driver.phone, driver.name, !on)}
                className={`rounded-lg px-3 text-sm font-semibold text-white ${on ? 'bg-emerald-700 hover:bg-emerald-600' : 'bg-slate-700 hover:bg-slate-600'}`}
                style={{ minHeight: 38 }} title={on ? 'Texts about new loads on their lanes are on. Tap to stop.' : 'Text this driver new loads on lanes they hauled (no rates)'}>
                {on ? '✅' : '📱'} {on ? 'Texting' : 'Text'} {driver.name || driver.phone} new loads
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
