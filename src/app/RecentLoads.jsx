// 🕘 Recent loads (Daniel 2026-12-10, "Ideas to find loads faster on a call" -> "do these three ideas"):
// a short row under the search box with the last loads he opened and the ones booked in the last day,
// one click away. Remembered in this browser (landstar_recentLoads). Buttons are 38px tall (large
// click targets).
import React, { useEffect, useState } from 'react';

import { RECENT_KEY, addRecent, recentChips, readRecent } from './recentLoads.js';

const title = value => String(value || '').toLowerCase().replace(/\b[a-z]/g, letter => letter.toUpperCase());

export default function RecentLoads({ customerOrdersMap, selectedOrder, selectedBroker, onOpen }) {
  const [recent, setRecent] = useState(readRecent);
  const openedId = selectedOrder?.id;
  useEffect(() => {
    if (!openedId || !selectedBroker) return;
    const next = addRecent(readRecent(), selectedBroker, openedId);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* full storage: this visit only */ }
    setRecent(next);
  }, [openedId, selectedBroker]);
  const chips = recentChips(recent, customerOrdersMap);
  if (!chips.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 mb-2" role="group" aria-label="Recent loads">
      <span className="text-[11px] text-gray-400 mr-1" title="The last loads you opened, and loads booked in the last day">🕘 Recent</span>
      {chips.map(({ customer, load, kind }) => (
        <button
          key={`${customer}|${load.id}`}
          type="button"
          onClick={() => onOpen(customer, load)}
          title={`${customer} #${load.id}${kind === 'booked' ? ' · booked' : ''}`}
          style={{ minHeight: 38 }}
          className={`px-2.5 rounded-lg text-xs font-semibold cursor-pointer border ${kind === 'booked' ? 'bg-emerald-900/50 border-emerald-500/60 text-emerald-100 hover:bg-emerald-800/60' : 'bg-slate-800 border-slate-600 text-gray-100 hover:bg-slate-700'}`}
        >
          {kind === 'booked' ? '✅ ' : ''}{title(load.origCity)} → {title(load.destCity)} <span className="opacity-70">#{String(load.id).slice(-6)}</span>
        </button>
      ))}
    </div>
  );
}
