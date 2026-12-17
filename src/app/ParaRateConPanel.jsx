// Para rate confirmations waiting for Daniel (12/16, his video; "one click each"): one card per booked Para load whose rate
// confirmation email has not been accepted yet. Accept sends it to the helper bot (bot/para-accept.js), which types "Daniel"
// as the signature, the driver, cell, tractor and trailer, chooses Accept and submits. Nothing happens without the click.
// Large buttons (about 38px).
import React from 'react';

export default function ParaRateConPanel({ items, onAccept }) {
  if (!items?.length) return null;
  return (
    <div id="para-ratecons" className="fixed right-4 top-24 z-40 w-[30rem] max-w-[calc(100vw-2rem)] max-h-[50vh] overflow-y-auto bg-[#121829] border-2 border-sky-400 rounded-lg shadow-2xl p-3 normal-case tracking-normal text-left text-sm text-white" role="region" aria-label="Para rate confirmations to accept">
      <h2 className="font-bold text-sky-200 mb-2">📝 Para rate confirmations ({items.length})</h2>
      {items.map(item => (
        <div key={item.order} className="border border-sky-500/60 bg-sky-950/30 rounded p-2 mb-2 flex items-center gap-2">
          <div className="flex-1 min-w-0">
            <p className="font-bold text-sky-100">#{item.order} · {item.lane}</p>
            <p className="text-gray-300">{item.driver || 'no driver'} · {item.cell || 'no cell'} · truck {item.tractor || '?'}{item.trailer ? ` · trailer ${item.trailer}` : ''}</p>
            <p className="text-gray-400 text-xs">{item.problem || `Your booked rate ${item.rate || '?'} · signs as Daniel and accepts`}</p>
          </div>
          <button type="button" disabled={Boolean(item.problem) || item.sending} onClick={() => onAccept(item)}
            className="bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-600 disabled:cursor-not-allowed text-white px-3 min-h-[38px] rounded font-semibold cursor-pointer">
            {item.sending ? 'Sending…' : 'Accept'}
          </button>
        </div>
      ))}
    </div>
  );
}
