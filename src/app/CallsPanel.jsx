// 📞 Calls and offers (api/voice.js, Daniel 2026-11-28), for Daniel only, made for the phone: driver
// issues first (urgent on top), then offers waiting for his OK (one tap approves and sends the offer
// to the customer's chat: driver's rate + margin), then the other calls. Big call-back and text
// buttons on every call. Full screen on a phone. Reads the call_leads table.
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { matchLaneToLoads, findOfferedLoad } from '../lib/callLeads.js';
import { offerChatKind, offerRate, buildOfferMessage, DEFAULT_OFFER_MARGIN, postedRate, offerDetails } from '../lib/offers.js';

const issueLabel = { breakdown: 'Breakdown', accident: 'Accident', late: 'Running late', shipper: 'Shipper problem', receiver: 'Receiver problem', charges: 'Charges', paperwork: 'Paperwork', pay: 'Pay question', other: 'Issue' };
const chatNames = { rxo: 'LANDJA18', para: 'the Para group' };

const when = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
};
const digitsOf = value => {
  const digits = String(value || '').replace(/\D/g, '');
  return digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
};
const pretty = value => digitsOf(value).replace(/^(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3');
const money = value => `$${Math.round(Number(value) || 0).toLocaleString('en-US')}`;

// Issues first (urgent on top), then calls with an offer not approved yet, then the newest.
export function callOrder(call) {
  if (call.issue?.kind) return call.urgent ? 0 : 1;
  if ((call.offers || []).some(offer => offer.loadId && !offer.sentAt)) return 2;
  return 3;
}

// Daniel 2026-11-30: calls he already handled come off the list with "Done, remove". The removed
// call ids are kept in team_data 'dismissedCalls' so the phone and the computer agree.
export const DISMISSED_KEY = 'dismissedCalls';
// 📞 Calls (N new): only finished calls not looked at and not removed from the list (Daniel 2026-12-09:
// "9 new" were old calls that never finished or were already removed).
export function countNewCalls(calls, dismissed = new Set()) {
  return (calls || []).filter(call => !call.seen && call.status === 'done' && !dismissed.has(call.call_sid)).length;
}
export function readDismissed(value) {
  try {
    const list = JSON.parse(value || '[]');
    return Array.isArray(list) ? list.map(String) : [];
  } catch {
    return [];
  }
}

// Daniel 2026-11-30: "when a driver calls and I put an offer on a load, remove it from the call
// list; I usually put the offer by using the phone number". Calls from this number made before
// `before` are removed (a later call from the same driver still shows). Returns how many.
export async function dismissCallsFromPhone(supabase, phone, before = Date.now()) {
  const digits = digitsOf(phone);
  if (!supabase || digits.length !== 10) return 0;
  const { data: calls, error } = await supabase.from('call_leads').select('call_sid, from_number, callback_number, created_at')
    .order('created_at', { ascending: false }).limit(100);
  if (error) throw error;
  const matching = (calls || []).filter(call => Date.parse(call.created_at) <= before
    && [call.from_number, call.callback_number].some(number => digitsOf(number) === digits));
  if (!matching.length) return 0;
  const { data } = await supabase.from('team_data').select('value').eq('key', DISMISSED_KEY).maybeSingle();
  const saved = new Set(readDismissed(data?.value));
  const fresh = matching.filter(call => !saved.has(call.call_sid));
  if (!fresh.length) return 0;
  fresh.forEach(call => saved.add(call.call_sid));
  const { error: saveError } = await supabase.from('team_data').upsert({ key: DISMISSED_KEY, value: JSON.stringify([...saved].slice(-300)), updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (saveError) throw saveError;
  await supabase.from('call_leads').update({ seen: true }).in('call_sid', fresh.map(call => call.call_sid));
  return fresh.length;
}

const big = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 text-white font-semibold';

function CallsPanelBody({ supabase, customerOrdersMap, margin = DEFAULT_OFFER_MARGIN, onOpenLoad, onPrepareOffer, onApproveOffer, onClose, onCount }) {
  const [calls, setCalls] = useState(null);
  const [error, setError] = useState('');
  const [openTranscript, setOpenTranscript] = useState('');
  const [busy, setBusy] = useState('');
  const [dismissed, setDismissed] = useState(() => new Set());
  const [showRemoved, setShowRemoved] = useState(false);

  useEffect(() => {
    if (!supabase) return undefined;
    let cancelled = false;
    const load = async () => {
      const [{ data, error: loadError }, removed] = await Promise.all([
        supabase.from('call_leads').select('*').order('created_at', { ascending: false }).limit(100),
        supabase.from('team_data').select('value').eq('key', DISMISSED_KEY).maybeSingle()
      ]);
      if (cancelled) return;
      if (!removed?.error) setDismissed(new Set(readDismissed(removed?.data?.value)));
      if (loadError) { setError(/does not exist|schema cache/i.test(loadError.message) ? 'The calls table is not set up yet.' : loadError.message); return; }
      setError('');
      setCalls((data || []).slice().sort((a, b) => callOrder(a) - callOrder(b)));
      onCount?.(countNewCalls(data, removed?.error ? new Set() : new Set(readDismissed(removed?.data?.value))));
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

  // Done, remove (or Put back): saved for the phone and the computer; a removed call is also seen.
  const setRemoved = async (call, remove) => {
    const next = new Set(dismissed);
    if (remove) next.add(call.call_sid); else next.delete(call.call_sid);
    setDismissed(next);
    if (remove) await markSeen(call);
    const { data } = await supabase.from('team_data').select('value').eq('key', DISMISSED_KEY).maybeSingle();
    const saved = new Set(readDismissed(data?.value));
    if (remove) saved.add(call.call_sid); else saved.delete(call.call_sid);
    const value = JSON.stringify([...saved].slice(-300));
    const { error: saveError } = await supabase.from('team_data').upsert({ key: DISMISSED_KEY, value, updated_at: new Date().toISOString() }, { onConflict: 'key' });
    if (saveError) setError(`Could not save the removed call: ${saveError.message}`);
  };

  // One tap: the offer goes to the customer's chat (the same path as the offer box), and the call
  // remembers it was sent so it is not approved twice.
  const approve = async (call, offer, found) => {
    const key = `${call.call_sid}|${offer.loadId}`;
    if (busy) return;
    setBusy(key);
    try {
      await onApproveOffer(found.customer, found.load, offer.rate || postedRate(found.load), call, offer);
      const offers = (call.offers || []).map(item => (item.loadId === offer.loadId ? { ...item, sentAt: new Date().toISOString() } : item));
      await supabase.from('call_leads').update({ offers, seen: true }).eq('call_sid', call.call_sid);
      setCalls(current => (current || []).map(item => (item.call_sid === call.call_sid ? { ...item, offers, seen: true } : item)));
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black/60 flex items-start justify-center sm:p-3 normal-case tracking-normal text-left" role="dialog" aria-label="Calls">
      <div className="bg-[#121829] sm:border border-cyan-600 sm:rounded-lg shadow-2xl w-full h-full sm:w-[44rem] sm:h-auto sm:max-h-[90vh] overflow-y-auto p-4 text-base sm:text-sm text-gray-200">
        <div className="flex items-center gap-2 mb-3 sticky top-0 bg-[#121829] py-1 z-10">
          <h2 className="text-lg sm:text-base font-bold text-cyan-200">📞 Calls and offers</h2>
          <button type="button" onClick={onClose} className={`${big} ml-auto bg-slate-700 hover:bg-slate-600`} style={{ minHeight: 44 }}>Close</button>
        </div>
        {error && <p className="text-amber-300">{error}</p>}
        {!error && calls === null && <p className="text-gray-400">Loading…</p>}
        {!error && calls?.length === 0 && <p className="text-gray-400">No calls yet. Calls you miss show here after the AI talks to the driver.</p>}
        {(() => {
          const removedCount = (calls || []).filter(call => dismissed.has(call.call_sid)).length;
          const leftCount = (calls || []).length - removedCount;
          return (
            <>
              {!error && calls?.length > 0 && leftCount === 0 && !showRemoved && <p className="text-gray-400">All calls are done.</p>}
              {removedCount > 0 && (
                <button type="button" onClick={() => setShowRemoved(value => !value)} className="mb-2 text-sm text-gray-400 hover:text-white underline" style={{ minHeight: 36 }}>
                  {showRemoved ? 'Hide removed calls' : `Show removed calls (${removedCount})`}
                </button>
              )}
            </>
          );
        })()}
        <ul className="space-y-3">
          {(calls || []).filter(call => showRemoved || !dismissed.has(call.call_sid)).map(call => {
            const isRemoved = dismissed.has(call.call_sid);
            const callBack = digitsOf(call.callback_number || call.from_number);
            return (
              <li key={call.call_sid} className={`border rounded-lg p-3 ${call.issue?.kind ? 'border-red-500 bg-red-950/30' : call.seen ? 'border-[#1c2541]' : 'border-cyan-500'}`} onMouseEnter={() => markSeen(call)} onFocus={() => markSeen(call)}>
                {call.issue?.kind && (() => {
                  const issue = call.issue;
                  const found = findOfferedLoad(issue.loadId || call.known_load?.loadId, customerOrdersMap);
                  return (
                    <div className="mb-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-red-700 text-white font-bold">⚠ {call.urgent ? 'URGENT · ' : ''}{issueLabel[issue.kind] || 'Issue'}</span>
                        {issue.loadId && <span className="text-red-100">load #{issue.loadId}</span>}
                      </div>
                      <p className="mt-1 text-red-100">{issue.details}</p>
                      <p className="text-sm text-red-200">{[issue.location && `Where: ${issue.location}`, issue.safe && `Safe: ${issue.safe}`, issue.canMove && `Truck moves: ${issue.canMove}`, issue.newEta && `New ETA: ${issue.newEta}`, issue.charges && `Charges: ${issue.charges}`].filter(Boolean).join(' · ')}</p>
                      {found && (
                        <button type="button" onClick={() => { markSeen(call); onOpenLoad(found.customer, found.load); }} className={`${big} mt-2 bg-red-800 hover:bg-red-700`} style={{ minHeight: 44 }}>
                          Open load ({found.customer})
                        </button>
                      )}
                    </div>
                  );
                })()}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <button type="button" onClick={() => setRemoved(call, !isRemoved)}
                    className={`order-last sm:order-none px-3 rounded text-sm font-semibold ${isRemoved ? 'bg-slate-600 hover:bg-slate-500 text-white' : 'bg-slate-700 hover:bg-slate-600 text-gray-100'}`} style={{ minHeight: 38 }}
                    title={isRemoved ? 'Put this call back on the list' : 'Take this call off the list (you handled it)'}>
                    {isRemoved ? '↩ Put back' : '✓ Done, remove'}
                  </button>
                  <span className="font-bold text-white">{call.driver_name || 'Caller'}{call.company ? ` · ${call.company}` : ''}</span>
                  {call.truck && <span>Truck {call.truck}</span>}
                  {call.mc && <span>MC {call.mc}</span>}
                  <span className="ml-auto text-sm text-gray-400">{when(call.created_at)}{call.call_type === 'text' ? ' · text' : ''}{call.status !== 'done' ? ' · cut off' : ''}</span>
                </div>
                {call.summary && <p className="mt-1 text-gray-300">{call.summary}</p>}
                {callBack.length === 10 && (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <a href={`tel:+1${callBack}`} className={`${big} bg-emerald-700 hover:bg-emerald-600`} style={{ minHeight: 48 }}>📞 Call back</a>
                    <a href={`sms:+1${callBack}`} className={`${big} bg-sky-700 hover:bg-sky-600`} style={{ minHeight: 48 }}>💬 Text {pretty(callBack)}</a>
                  </div>
                )}
                {(call.offers || []).filter(offer => offer.loadId).map(offer => {
                  const found = findOfferedLoad(offer.loadId, customerOrdersMap);
                  const kind = found ? offerChatKind(found.customer) : '';
                  // No rate from the driver: the rate posted on Landstar (Daniel 2026-11-30).
                  const driverRate = offer.rate || (found ? postedRate(found.load) : 0);
                  const rate = offerRate(driverRate, margin);
                  const key = `${call.call_sid}|${offer.loadId}`;
                  return (
                    <div key={offer.loadId} className="mt-3 rounded-lg border border-violet-500/60 p-3 bg-violet-950/20">
                      <p className="text-violet-100 font-semibold">Offer on #{offer.loadId}{offer.rate ? `: driver wants ${money(offer.rate)}` : ''}</p>
                      {offer.emptyLocation && <p className="text-sm text-gray-300">Empty: <span className="text-white">{offer.emptyLocation}</span></p>}
                      {!found && <p className="text-sm text-amber-300">This load is not in the TMS.</p>}
                      {found && offer.sentAt && <p className="mt-1 text-emerald-300">✓ Sent to {chatNames[kind] || 'the chat'} ({when(offer.sentAt)})</p>}
                      {found && !offer.sentAt && (
                        <>
                          {rate > 0 && kind ? (
                            <p className="mt-1 text-sm text-gray-300">{found.customer} sees in {chatNames[kind]}: <span className="text-white">{buildOfferMessage(found.load, { rate, eta: offerDetails(found.load).eta, empty: offerDetails(found.load).empty || offer.emptyLocation || '' })}</span> <span className="text-gray-400">({money(driverRate)}{offer.rate ? '' : ' posted on Landstar'} + {money(margin)} margin)</span></p>
                          ) : <p className="mt-1 text-sm text-gray-400">{kind ? 'No rate from the driver and none posted: tap Change before sending to type one.' : `${found.customer} has no chat the bot posts in.`}</p>}
                          <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {rate > 0 && kind && (
                              <button type="button" disabled={Boolean(busy)} onClick={() => approve(call, offer, found)} className={`${big} bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50`} style={{ minHeight: 52 }}>
                                {busy === key ? 'Sending…' : `✅ Approve and send ${money(rate)}`}
                              </button>
                            )}
                            <button type="button" onClick={() => { markSeen(call); onPrepareOffer(found.customer, found.load, offer.rate, call, offer); }} className={`${big} bg-violet-700 hover:bg-violet-600`} style={{ minHeight: 48 }}
                              title="Opens the load with the driver's rate in the offer box, to change the margin or add a pickup time first">
                              ✏️ Change before sending
                            </button>
                          </div>
                        </>
                      )}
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
                            className="px-3 rounded bg-slate-700 hover:bg-slate-600 text-white text-sm" style={{ minHeight: 40 }} title={customer}>
                            {load.landstarLoadId ? `LS #${load.landstarLoadId}` : `#${load.id}`} {load.origCity}, {load.origSt} → {load.destCity}, {load.destSt}
                          </button>
                        )) : <span className="text-sm text-gray-500">No open loads match yet.</span>}
                      </div>
                    </div>
                  );
                })}
                <button type="button" onClick={() => setOpenTranscript(current => (current === call.call_sid ? '' : call.call_sid))} className="mt-2 text-sm text-gray-400 hover:text-white underline" style={{ minHeight: 36 }}>
                  {openTranscript === call.call_sid ? 'Hide what was said' : 'Show what was said'}
                </button>
                {openTranscript === call.call_sid && (
                  <div className="mt-1 space-y-1 text-sm">
                    {(call.transcript || []).map((line, index) => (
                      <p key={index}><span className={line.who === 'caller' ? 'text-cyan-300' : line.who === 'text' ? 'text-emerald-300' : 'text-gray-400'}>{line.who === 'caller' ? 'Driver' : line.who === 'text' ? 'Text sent' : 'AI'}:</span> {line.text}</p>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

// Drawn on the page itself (Daniel 2026-11-29: "it is hard to see the missed calls on the app"):
// inside the button row a phone clipped it to a thin strip under the banner.
export default function CallsPanel(props) {
  return typeof document === 'undefined' ? <CallsPanelBody {...props} /> : createPortal(<CallsPanelBody {...props} />, document.body);
}
