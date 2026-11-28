// 📞 Calls the AI phone helper answered (api/voice.js, Daniel 2026-11-28), for Daniel only: who
// called, the lanes they want with matching open loads, and any offer on a load (open the load,
// then send the offer to the customer's chat from its offer box). Reads the call_leads table.
import React, { useEffect, useState } from 'react';
import { matchLaneToLoads, findOfferedLoad } from '../lib/callLeads.js';

const issueLabel = { breakdown: 'Breakdown', accident: 'Accident', late: 'Running late', shipper: 'Shipper problem', receiver: 'Receiver problem', charges: 'Charges', paperwork: 'Paperwork', pay: 'Pay question', other: 'Issue' };

const when = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
};
const phone = value => String(value || '').replace(/^\+1/, '').replace(/^(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3');

export default function CallsPanel({ supabase, customerOrdersMap, onOpenLoad, onPrepareOffer, onClose, onCount }) {
  const [calls, setCalls] = useState(null);
  const [error, setError] = useState('');
  const [openTranscript, setOpenTranscript] = useState('');

  useEffect(() => {
    if (!supabase) return undefined;
    let cancelled = false;
    const load = async () => {
      const { data, error: loadError } = await supabase.from('call_leads').select('*').order('created_at', { ascending: false }).limit(50);
      if (cancelled) return;
      if (loadError) { setError(/does not exist|schema cache/i.test(loadError.message) ? 'The calls table is not set up yet.' : loadError.message); return; }
      setError('');
      // Driver issues first (urgent ones on top), then the newest calls.
      setCalls((data || []).slice().sort((a, b) => Number(Boolean(b.issue?.kind)) * (b.urgent ? 2 : 1) - Number(Boolean(a.issue?.kind)) * (a.urgent ? 2 : 1)));
      onCount?.((data || []).filter(call => !call.seen).length);
    };
    load();
    const timer = setInterval(load, 30000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [supabase]);

  const markSeen = async call => {
    if (call.seen) return;
    await supabase.from('call_leads').update({ seen: true }).eq('call_sid', call.call_sid);
    setCalls(current => (current || []).map(item => (item.call_sid === call.call_sid ? { ...item, seen: true } : item)));
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-start justify-center p-3 normal-case tracking-normal text-left" role="dialog" aria-label="Calls">
      <div className="bg-[#121829] border border-cyan-600 rounded-lg shadow-2xl w-[44rem] max-w-full max-h-[90vh] overflow-y-auto p-4 text-sm text-gray-200">
        <div className="flex items-center gap-2 mb-3">
          <h2 className="text-base font-bold text-cyan-200">📞 Calls the AI answered</h2>
          <button type="button" onClick={onClose} className="ml-auto px-3 rounded bg-slate-700 hover:bg-slate-600 text-white" style={{ minHeight: 38 }}>Close</button>
        </div>
        {error && <p className="text-amber-300">{error}</p>}
        {!error && calls === null && <p className="text-gray-400">Loading…</p>}
        {!error && calls?.length === 0 && <p className="text-gray-400">No calls yet. Calls you miss show here after the AI talks to the driver.</p>}
        <ul className="space-y-3">
          {(calls || []).map(call => (
            <li key={call.call_sid} className={`border rounded p-3 ${call.issue?.kind ? 'border-red-500 bg-red-950/30' : call.seen ? 'border-[#1c2541]' : 'border-cyan-500'}`} onMouseEnter={() => markSeen(call)} onFocus={() => markSeen(call)}>
              {call.issue?.kind && (() => {
                const issue = call.issue;
                const found = findOfferedLoad(issue.loadId || call.known_load?.loadId, customerOrdersMap);
                return (
                  <div className="mb-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-red-700 text-white font-bold">⚠ {call.urgent ? 'URGENT · ' : ''}{issueLabel[issue.kind] || 'Issue'}</span>
                      {issue.loadId && <span className="text-red-100">load #{issue.loadId}</span>}
                      {found && (
                        <button type="button" onClick={() => { markSeen(call); onOpenLoad(found.customer, found.load); }} className="px-3 rounded bg-red-800 hover:bg-red-700 text-white" style={{ minHeight: 38 }}>
                          Open load ({found.customer})
                        </button>
                      )}
                    </div>
                    <p className="mt-1 text-red-100">{issue.details}</p>
                    <p className="text-xs text-red-200">{[issue.location && `Where: ${issue.location}`, issue.safe && `Safe: ${issue.safe}`, issue.canMove && `Truck moves: ${issue.canMove}`, issue.newEta && `New ETA: ${issue.newEta}`, issue.charges && `Charges: ${issue.charges}`].filter(Boolean).join(' · ')}</p>
                  </div>
                );
              })()}
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-white">{call.driver_name || 'Caller'}{call.company ? ` · ${call.company}` : ''}</span>
                <span className="text-cyan-300 select-all">{phone(call.callback_number || call.from_number)}</span>
                {call.truck && <span>Truck {call.truck}</span>}
                {call.mc && <span>MC {call.mc}</span>}
                <span className="ml-auto text-xs text-gray-400">{when(call.created_at)}{call.status !== 'done' ? ' · call in progress / cut off' : ''}</span>
              </div>
              {call.summary && <p className="mt-1 text-gray-300">{call.summary}</p>}
              {(call.offers || []).filter(offer => offer.loadId).map(offer => {
                const found = findOfferedLoad(offer.loadId, customerOrdersMap);
                return (
                  <div key={offer.loadId} className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="text-violet-200">Offer on #{offer.loadId}{offer.rate ? `: driver wants $${Number(offer.rate).toLocaleString('en-US')}` : ''}</span>
                    {found ? (
                      <button type="button" onClick={() => { markSeen(call); onPrepareOffer(found.customer, found.load, offer.rate); }}
                        title="Opens the load with the driver's rate in the offer box. Nothing is sent until you tap Send."
                        className="px-3 rounded bg-violet-700 hover:bg-violet-600 text-white" style={{ minHeight: 38 }}>
                        Prepare offer ({found.customer})
                      </button>
                    ) : <span className="text-xs text-amber-300">not in the TMS</span>}
                  </div>
                );
              })}
              {(call.lanes || []).map((lane, index) => {
                const matches = matchLaneToLoads(lane, customerOrdersMap);
                return (
                  <div key={index} className="mt-2">
                    <span className="text-emerald-200">Wants: {lane.origin || '?'} → {lane.destination || 'anywhere'}{lane.equipment ? ` · ${lane.equipment}` : ''}{lane.available ? ` · ${lane.available}` : ''}</span>
                    <div className="mt-1 flex flex-wrap gap-2">
                      {matches.length ? matches.map(({ customer, load }) => (
                        <button key={`${customer}|${load.id}`} type="button" onClick={() => onOpenLoad(customer, load)}
                          className="px-2 rounded bg-slate-700 hover:bg-slate-600 text-white text-xs" style={{ minHeight: 34 }}
                          title={customer}>
                          #{load.id} {load.origCity}, {load.origSt} → {load.destCity}, {load.destSt}{load.rateInput ? ` $${load.rateInput}` : ''}
                        </button>
                      )) : <span className="text-xs text-gray-500">No open loads match yet.</span>}
                    </div>
                  </div>
                );
              })}
              <button type="button" onClick={() => setOpenTranscript(current => (current === call.call_sid ? '' : call.call_sid))} className="mt-2 text-xs text-gray-400 hover:text-white underline">
                {openTranscript === call.call_sid ? 'Hide the call' : 'Show what was said'}
              </button>
              {openTranscript === call.call_sid && (
                <div className="mt-1 space-y-1 text-xs">
                  {(call.transcript || []).map((line, index) => (
                    <p key={index}><span className={line.who === 'caller' ? 'text-cyan-300' : line.who === 'text' ? 'text-emerald-300' : 'text-gray-400'}>{line.who === 'caller' ? 'Driver' : line.who === 'text' ? 'Text sent' : 'AI'}:</span> {line.text}</p>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
