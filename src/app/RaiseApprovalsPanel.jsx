// Over $1,500: one list of the loads another agent is more than $1,500 over, each with Approve and Deny
// (Daniel 2026-12-16; src/app/raiseApprovals.js). Large buttons (about 38px) for voice and mouse.
import React from 'react';

const money = value => `$${Math.round(Number(value) || 0).toLocaleString('en-US')}`;

export default function RaiseApprovalsPanel({ items, onApprove, onDeny, onApproveAll, onDenyAll }) {
  if (!items?.length) return null;
  return (
    <div id="raise-approvals" className="fixed right-4 bottom-16 z-40 w-[34rem] max-w-[calc(100vw-2rem)] max-h-[60vh] overflow-y-auto bg-[#121829] border-2 border-amber-400 rounded-lg shadow-2xl p-3 normal-case tracking-normal text-left text-sm text-white" role="region" aria-label="Loads over $1,500 waiting for you">
      <div className="flex items-center gap-2 mb-2">
        <h2 className="font-bold text-amber-200 flex-1">🛑 Over $1,500: your call ({items.length})</h2>
        {items.length > 1 && (
          <>
            <button type="button" onClick={onApproveAll} className="bg-emerald-700 hover:bg-emerald-600 text-white px-3 min-h-[38px] rounded font-semibold cursor-pointer">Approve all</button>
            <button type="button" onClick={onDenyAll} className="bg-slate-700 hover:bg-slate-600 text-white px-3 min-h-[38px] rounded cursor-pointer">Deny all</button>
          </>
        )}
      </div>
      {items.map(item => (
        <div key={item.id} className="border border-amber-500/60 bg-amber-950/30 rounded p-2 mb-2 flex items-center gap-2">
          <div className="flex-1 min-w-0">
            <p className="font-bold text-amber-100 truncate" title={item.lane}>{item.lane || 'A load'}</p>
            <p className="text-gray-300">
              {item.kind === 'sweep' ? 'Posted, bumped again: ' : 'Not posted: '}
              {item.competitor || 'another agent'} {money(item.competitorRate)} vs your {money(item.from)} (+{money(item.competitorRate - item.from)})
            </p>
            <p className="text-gray-400 text-xs">{item.customer || ''}{item.loadId ? ` · #${item.loadId}` : ''} · Approve posts it at {money(item.to)}</p>
          </div>
          <button type="button" onClick={() => onApprove(item)} className="bg-emerald-600 hover:bg-emerald-500 text-white px-3 min-h-[38px] rounded font-semibold cursor-pointer">Approve</button>
          <button type="button" onClick={() => onDeny(item)} className="bg-slate-700 hover:bg-slate-600 text-white px-3 min-h-[38px] rounded cursor-pointer">Deny</button>
        </div>
      ))}
    </div>
  );
}
