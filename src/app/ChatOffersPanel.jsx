// 💬 Chat offers (Daniel 2026-12-14): "read the replies that we get back from the chat with the offers and put it
// somewhere in my TMS. Also put a little section where we can put in the offers manually as well."
// Every offer of the last 3 days (the chat bot's outbox, bot/chat-outbox.js) with what the chat answered
// under it (read by bot/chat-bot.js checkOfferReplies), newest first. The box at the top sends an offer on
// any load number, or only writes down one already made in the chat by hand (its replies are read too).
// Nothing reaches a chat without a tap on Send.
import React, { useState } from 'react';
import { unreadReplyCount } from '../lib/chatReplies.js';

const big = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 text-white font-semibold';
const chatNames = { rxo: 'RXO (LANDJA18)', para: 'Para', ch: 'CH (Josh)' };
const stateText = { queued: 'waiting to send', sent: 'sent', check: 'sent, check the chat', failed: 'not sent', manual: 'made by hand' };
const when = at => (at ? new Date(at).toLocaleString('en-US', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
const field = 'tms-slim-input w-full';

export default function ChatOffersPanel({ items, error = '', seen, onClose, findLoad, onOpenLoad, onSend, onSaveOnly }) {
  const [kind, setKind] = useState('rxo');
  const [loadId, setLoadId] = useState('');
  const [rate, setRate] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const id = loadId.replace(/\D/g, '');
  const amount = Math.round(Number(String(rate).replace(/[$,]/g, '')) || 0);
  const found = id.length >= 5 ? findLoad(id) : null;
  const ready = id.length >= 5 && amount > 0;
  const offers = [...(items || [])].filter(item => item.kind !== 'team').sort((a, b) => Number(b.at) - Number(a.at));

  const run = async action => {
    if (!ready || busy) return;
    setBusy(true);
    setMessage('');
    try {
      const result = await action({ kind, loadId: id, rate: amount, note: note.trim(), found });
      setMessage(result || '');
      if (!result) { setLoadId(''); setRate(''); setNote(''); }
    } catch (failure) {
      setMessage(failure.message || 'Did not work.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black/60 flex items-start justify-center sm:p-3 normal-case tracking-normal text-left" role="dialog" aria-label="Chat offers">
      <div className="bg-[#121829] sm:border border-violet-600 sm:rounded-lg shadow-2xl w-full h-full sm:w-[48rem] sm:h-auto sm:max-h-[90vh] overflow-y-auto p-4 text-base sm:text-sm text-gray-200">
        <div className="flex items-center gap-2 mb-3 sticky top-0 bg-[#121829] py-1 z-10">
          <h2 className="text-lg sm:text-base font-bold text-violet-200">💬 Chat offers and replies</h2>
          <button type="button" onClick={onClose} className={`${big} ml-auto bg-slate-700 hover:bg-slate-600`} style={{ minHeight: 38 }}>Close</button>
        </div>

        <div className="rounded border border-[#1c2541] p-3 mb-3" data-kind="manual-offer">
          <p className="font-semibold text-violet-200 mb-2">Add an offer</p>
          <div className="grid gap-2 sm:grid-cols-4 text-xs text-gray-400">
            <label>Chat
              <select value={kind} onChange={e => setKind(e.target.value)} className={`${field} mt-1`}>
                {Object.entries(chatNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label>Load #
              <input type="text" inputMode="numeric" value={loadId} onChange={e => setLoadId(e.target.value)} placeholder="24950817" className={`${field} mt-1`} />
            </label>
            <label>Rate to the customer ($)
              <input type="text" inputMode="decimal" value={rate} onChange={e => setRate(e.target.value)} placeholder="2800" className={`${field} mt-1`} />
            </label>
            <label>Note (optional)
              <input type="text" value={note} onChange={e => setNote(e.target.value)} placeholder="Can pick up 8 AM" className={`${field} mt-1`} />
            </label>
          </div>
          {id.length >= 5 && (
            <p className="mt-2 text-xs">{found
              ? <span className="text-emerald-300">Load {id} found in {found.customer}{found.load.origCity ? `: ${found.load.origCity}, ${found.load.origSt} → ${found.load.destCity}, ${found.load.destSt}` : ''}. The offer is saved on it too.</span>
              : <span className="text-amber-300">Load {id} is not in your TMS; the offer is still sent and its replies read.</span>}</p>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={!ready || busy} onClick={() => run(onSend)}
              className={`${big} bg-violet-700 hover:bg-violet-600 disabled:opacity-50`} style={{ minHeight: 38 }}>
              {busy ? 'Working…' : `Send to ${chatNames[kind]}${amount ? ` $${amount.toLocaleString('en-US')}` : ''}`}
            </button>
            <button type="button" disabled={!ready || busy} onClick={() => run(onSaveOnly)}
              title="You already made this offer in the chat yourself: it is only written down here, and the chat's replies to it are read."
              className={`${big} bg-slate-700 hover:bg-slate-600 disabled:opacity-50`} style={{ minHeight: 38 }}>
              Save only (I sent it myself)
            </button>
          </div>
          {message && <p className="mt-2 text-amber-300">{message}</p>}
        </div>

        {error && <p className="text-amber-300 mb-2">{error}</p>}
        {!error && items === null && <p className="text-gray-400">Loading…</p>}
        {!error && items && !offers.length && <p className="text-gray-400">No offers in the last 3 days.</p>}
        <ul className="space-y-2">
          {offers.map(item => {
            const target = item.loadId ? findLoad(item.loadId) : null;
            const unread = unreadReplyCount([item], seen);
            return (
              <li key={item.name || item.key} className={`rounded border p-2 ${unread ? 'border-amber-500' : 'border-[#1c2541]'}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-gray-400">{when(item.at)} · {chatNames[item.kind] || item.kind} · {stateText[item.state] || item.state}</span>
                  {target && (
                    <button type="button" onClick={() => onOpenLoad(target.customer, target.load)}
                      className={`${big} ml-auto bg-slate-700 hover:bg-slate-600 text-xs`} style={{ minHeight: 38 }}>Open load</button>
                  )}
                </div>
                <p className="text-white mt-1">{item.text}</p>
                {(item.replies || []).length > 0 ? (
                  <ul className="mt-1 space-y-1 border-l-2 border-amber-400 pl-2">
                    {item.replies.map(reply => (
                      <li key={reply.key} className="text-sm">
                        <span className="text-amber-200 font-semibold">{reply.from || 'Reply'}</span>
                        <span className="text-xs text-gray-400"> · {when(reply.at)}</span>
                        <p className="whitespace-pre-wrap text-gray-100">{reply.text}</p>
                      </li>
                    ))}
                  </ul>
                ) : item.state !== 'failed' && item.state !== 'queued' ? <p className="text-xs text-gray-500 mt-1">No reply yet.</p> : null}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
