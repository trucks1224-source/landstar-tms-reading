// 💬 Chat offers (Daniel 2026-12-14): "read the replies that we get back from the chat with the offers and put it
// somewhere in my TMS. Also put a little section where we can put in the offers manually as well."
// Every offer of the last 3 days (the chat bot's outbox, bot/chat-outbox.js) with what the chat answered
// under it (read by bot/chat-bot.js checkOfferReplies), newest first. The box at the top sends an offer on
// any load number, or only writes down one already made in the chat by hand (its replies are read too).
// Nothing reaches a chat without a tap on Send.
//
// 12/15 (Daniel: "let me send offers from my offer page and remove offers that are already covered"):
//   - New offer on any offer in the list: only the new rate is typed, the load is already known;
//   - an offer the customer answered "covered" leaves the list at once (its load comes off Landstar by itself,
//     App.jsx coveredRemovals); Show covered brings them back. Remove takes any offer off the list.
import React, { useState } from 'react';
import { unreadReplyCount, coveredReply, offerId, offerRate, chatCounter } from '../lib/chatReplies.js';

const big = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 text-white font-semibold';
const chatNames = { rxo: 'RXO (LANDJA18)', para: 'Para', ch: 'CH (Josh)' };
const stateText = { queued: 'waiting to send', sent: 'sent', check: 'sent, check the chat', failed: 'not sent', manual: 'made by hand' };
const when = at => (at ? new Date(at).toLocaleString('en-US', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
const field = 'tms-slim-input w-full';
const dollars = text => Math.round(Number(String(text).replace(/[$,]/g, '')) || 0);
const money = amount => `$${amount.toLocaleString('en-US')}`;

export default function ChatOffersPanel({ items, error = '', seen, onClose, findLoad, findOfferLoad = null, hidden = null, onRemove = null, onOpenLoad, onSend, onSaveOnly }) {
  const [kind, setKind] = useState('rxo');
  const [loadId, setLoadId] = useState('');
  const [rate, setRate] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  // The offer a new rate is being typed for: { id, rate, note }.
  const [again, setAgain] = useState(null);
  const [againBusy, setAgainBusy] = useState(false);
  const [againMessage, setAgainMessage] = useState('');
  const [showCovered, setShowCovered] = useState(false);
  const id = loadId.replace(/\D/g, '');
  const amount = dollars(rate);
  const found = id.length >= 5 ? findLoad(id) : null;
  const ready = id.length >= 5 && amount > 0;
  const offers = [...(items || [])].filter(item => item.kind !== 'team' && !hidden?.has(offerId(item))).sort((a, b) => Number(b.at) - Number(a.at));
  const hiddenCount = offers.filter(item => coveredReply(item)).length;
  const shown = offers.filter(item => showCovered || !coveredReply(item));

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

  // A new offer on a load already in the list: the same Send as the box at the top, with the load filled in.
  const sendAgain = async (item, target) => {
    const newRate = dollars(again?.rate);
    if (!newRate || againBusy) return;
    setAgainBusy(true);
    setAgainMessage('');
    try {
      const number = String(item.loadId || target?.load?.id || '').replace(/\D/g, '');
      const result = await onSend({ kind: item.kind, loadId: number, rate: newRate, note: String(again.note || '').trim(), found: target });
      if (result) setAgainMessage(result); else setAgain(null);
    } catch (failure) {
      setAgainMessage(failure.message || 'Did not work.');
    } finally {
      setAgainBusy(false);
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
              <input type="text" inputMode="numeric" value={loadId} onChange={e => setLoadId(e.target.value)} placeholder="load number" className={`${field} mt-1`} />
            </label>
            <label>Rate to the customer ($)
              <input type="text" inputMode="decimal" value={rate} onChange={e => setRate(e.target.value)} placeholder="rate" className={`${field} mt-1`} />
            </label>
            <label>Note (optional)
              <input type="text" value={note} onChange={e => setNote(e.target.value)} placeholder="optional" className={`${field} mt-1`} />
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
              {busy ? 'Working…' : `Send to ${chatNames[kind]}${amount ? ` ${money(amount)}` : ''}`}
            </button>
            <button type="button" disabled={!ready || busy} onClick={() => run(onSaveOnly)}
              title="You already made this offer in the chat yourself: it is only written down here, and the chat's replies to it are read."
              className={`${big} bg-slate-700 hover:bg-slate-600 disabled:opacity-50`} style={{ minHeight: 38 }}>
              Save only (I sent it myself)
            </button>
          </div>
          {!ready && !message && <p className="mt-2 text-xs text-gray-400">Type the load number and the rate, then Send. For a load already in the list below, use its New offer button.</p>}
          {message && <p className="mt-2 text-amber-300">{message}</p>}
        </div>

        {error && <p className="text-amber-300 mb-2">{error}</p>}
        {!error && items === null && <p className="text-gray-400">Loading…</p>}
        {!error && items && !offers.length && <p className="text-gray-400">No offers in the last 3 days.</p>}
        {hiddenCount > 0 && (
          <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-gray-400" data-kind="covered-offers">
            <span>{hiddenCount} covered offer{hiddenCount === 1 ? ' is' : 's are'} {showCovered ? 'shown below' : 'left out'}.</span>
            <button type="button" onClick={() => setShowCovered(value => !value)}
              className={`${big} bg-slate-700 hover:bg-slate-600 text-xs`} style={{ minHeight: 38 }}>{showCovered ? 'Hide covered' : 'Show covered'}</button>
          </div>
        )}
        {!error && offers.length > 0 && !shown.length && <p className="text-gray-400">No open offers.</p>}
        <ul className="space-y-2">
          {shown.map(item => {
            const rowId = offerId(item);
            const target = (findOfferLoad ? findOfferLoad(item) : null) || (item.loadId ? findLoad(item.loadId) : null);
            const unread = unreadReplyCount([item], seen);
            const covered = Boolean(coveredReply(item));
            const canOfferAgain = !covered && item.state !== 'queued' && Boolean(target || String(item.loadId || '').replace(/\D/g, '').length >= 5);
            const lastRate = offerRate(item.text);
            const typing = again?.id === rowId;
            const counter = canOfferAgain ? chatCounter(item) : null;
            const newRate = typing ? dollars(again.rate) : 0;
            return (
              <li key={rowId} data-offer-covered={covered ? 'true' : undefined} className={`rounded border p-2 ${covered ? 'border-red-800 opacity-80' : unread ? 'border-amber-500' : 'border-[#1c2541]'}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-gray-400">{when(item.at)} · {chatNames[item.kind] || item.kind} · {stateText[item.state] || item.state}</span>
                  {covered && <span className="text-xs font-bold bg-red-700 text-white px-2 py-0.5 rounded">COVERED</span>}
                  <span className="ml-auto flex flex-wrap gap-2">
                    {counter && !typing && (
                      <button type="button" disabled={againBusy}
                        onClick={async () => {
                          setAgainBusy(true);
                          try {
                            const number = String(item.loadId || target?.load?.id || '').replace(/\D/g, '');
                            const result = await onSend({ kind: item.kind, loadId: number, rate: counter.amount, note: '', found: target });
                            if (result) setAgainMessage(result);
                          } catch (failure) { setAgainMessage(failure.message || 'Did not work.'); } finally { setAgainBusy(false); }
                        }}
                        title={`The chat countered ${money(counter.amount)}: one tap sends the offer at that rate.`}
                        className={`${big} bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-xs`} style={{ minHeight: 38 }}>✅ Accept {money(counter.amount)}</button>
                    )}
                    {canOfferAgain && !typing && (
                      <button type="button" onClick={() => { setAgain({ id: rowId, rate: '', note: '' }); setAgainMessage(''); }}
                        title="Send another offer on this load: only the new rate is typed."
                        className={`${big} bg-violet-700 hover:bg-violet-600 text-xs`} style={{ minHeight: 38 }}>New offer</button>
                    )}
                    {target && (
                      <button type="button" onClick={() => onOpenLoad(target.customer, target.load)}
                        className={`${big} bg-slate-700 hover:bg-slate-600 text-xs`} style={{ minHeight: 38 }}>Open load</button>
                    )}
                    {onRemove && (
                      <button type="button" onClick={() => onRemove(rowId)} title="Take this offer off the list (nothing is sent to the chat)."
                        className={`${big} bg-red-800 hover:bg-red-700 text-xs`} style={{ minHeight: 38 }}>✕ Remove</button>
                    )}
                  </span>
                </div>
                <p className="text-white mt-1">{item.text}</p>
                {typing && (
                  <div className="mt-2 rounded border border-violet-600 p-2" data-kind="offer-again">
                    <div className="grid gap-2 sm:grid-cols-3 text-xs text-gray-400">
                      <label>New rate to the customer ($)
                        <input autoFocus type="text" inputMode="decimal" value={again.rate} placeholder={lastRate ? `last offer ${money(lastRate)}` : 'rate'}
                          onChange={e => setAgain(current => ({ ...current, rate: e.target.value }))}
                          onKeyDown={e => { if (e.key === 'Enter') void sendAgain(item, target); }}
                          className={`${field} mt-1`} />
                      </label>
                      <label className="sm:col-span-2">Note (optional)
                        <input type="text" value={again.note} placeholder="optional"
                          onChange={e => setAgain(current => ({ ...current, note: e.target.value }))}
                          onKeyDown={e => { if (e.key === 'Enter') void sendAgain(item, target); }}
                          className={`${field} mt-1`} />
                      </label>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button type="button" disabled={!newRate || againBusy} onClick={() => { void sendAgain(item, target); }}
                        className={`${big} bg-violet-700 hover:bg-violet-600 disabled:opacity-50`} style={{ minHeight: 38 }}>
                        {againBusy ? 'Working…' : `Send${newRate ? ` ${money(newRate)}` : ''} to ${chatNames[item.kind] || item.kind}`}
                      </button>
                      <button type="button" onClick={() => setAgain(null)} className={`${big} bg-slate-700 hover:bg-slate-600`} style={{ minHeight: 38 }}>Cancel</button>
                    </div>
                    {againMessage && <p className="mt-2 text-amber-300">{againMessage}</p>}
                  </div>
                )}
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
