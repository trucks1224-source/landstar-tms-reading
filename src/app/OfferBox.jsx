// 💬 Driver offer on a load (Daniel 2026-11-28): type the driver's rate from a call or text, tap
// Send. The load moves to OFFER and the chat bot posts the offer in the customer's Google Chat by
// itself (src/lib/offers.js, bot/chat-outbox.js): RXO -> LANDJA18, Para -> the Para group. The
// customer sees the driver's rate plus the margin; the driver's own number stays in the TMS.
// Daniel 2026-11-30: it sits inside Driver and equipment (one place for the driver and the offer),
// the driver's rate starts at the rate posted on Landstar, and the driver's name, cell and truck
// come from the boxes above instead of a separate notes box.
import React, { useState } from 'react';
import { DEFAULT_OFFER_MARGIN, offerChatKind, offerRate, buildOfferMessage, postedRate, offerDetails } from '../lib/offers.js';

const chatNames = { rxo: 'LANDJA18 (RXO)', para: 'the Para group', ch: "Josh's Hangout (CH)" };
const stateText = { relay: "waiting for Daniel's computer", queued: 'waiting for the chat bot', sent: 'sent', check: 'sent, check the chat', failed: 'not sent', manual: 'made by hand in the chat' };

// prefillRate: from 📞 Calls -> Change before sending (the driver's rate from the call); the offer
// opens with it filled in, and nothing is sent until Daniel taps Send.
export default function OfferBox({ load, customer, defaultMargin = DEFAULT_OFFER_MARGIN, onSend, prefillRate = '', startOpen = false, replies = [], counter = null }) {
  const posted = postedRate(load);
  const startRate = () => String(prefillRate || posted || '');
  const [open, setOpen] = useState(Boolean(prefillRate) || startOpen);
  const [driverRate, setDriverRate] = useState(startRate);
  const [margin, setMargin] = useState(String(defaultMargin));
  // Pickup ETA and previous empty come from the boxes above when they are filled (Daniel 2026-11-30).
  const [eta, setEta] = useState(() => offerDetails(load).eta);
  const [empty, setEmpty] = useState(() => offerDetails(load).empty);
  const [busy, setBusy] = useState(false);
  const kind = offerChatKind(customer);
  const rate = offerRate(driverRate, margin);
  const preview = rate ? buildOfferMessage(load, { rate, eta, empty }) : '';
  const last = load?.offer;
  const field = 'mt-1 w-full tms-slim-input';
  const driverNote = [load?.driver, load?.driverPhone, load?.truck && `Truck ${load.truck}`].filter(Boolean).join(' · ');

  // One click (Daniel 2026-12-11: "I'm never changing that $200 ... just automatically send the offer
  // with the $200"): New offer sends the posted rate + the margin at once. ✏️ opens the box to send
  // another rate.
  const quick = (() => {
    const start = startRate();
    const quickRate = offerRate(start, defaultMargin);
    if (!quickRate) return null;
    const details = offerDetails(load);
    return { driverRate: start, rate: quickRate, eta: details.eta, text: buildOfferMessage(load, { rate: quickRate, eta: details.eta, empty: details.empty }) };
  })();
  const sendQuick = async () => {
    if (!quick || busy) return;
    setBusy(true);
    try {
      await onSend({ driverRate: Number(String(quick.driverRate).replace(/[$,]/g, '')), margin: Number(String(defaultMargin).replace(/[$,]/g, '')) || 0, rate: quick.rate, eta: quick.eta, notes: driverNote, text: quick.text, kind });
    } finally {
      setBusy(false);
    }
  };
  // ✅ Accept the customer's counter from the chat (Daniel 2026-12-15): one tap sends the offer at their rate,
  // through the same Send; the driver's rate is their rate less the usual margin.
  const acceptCounter = async () => {
    if (!counter?.amount || busy) return;
    setBusy(true);
    try {
      const marginValue = Number(String(defaultMargin).replace(/[$,]/g, '')) || 0;
      const details = offerDetails(load);
      await onSend({ driverRate: Math.max(0, counter.amount - marginValue), margin: marginValue, rate: counter.amount, eta: details.eta, notes: driverNote, text: buildOfferMessage(load, { rate: counter.amount, eta: details.eta, empty: details.empty }), kind });
    } finally {
      setBusy(false);
    }
  };
  const send = async () => {
    if (!rate || busy) return;
    setBusy(true);
    try {
      await onSend({ driverRate: Number(String(driverRate).replace(/[$,]/g, '')), margin: Number(String(margin).replace(/[$,]/g, '')) || 0, rate, eta, notes: driverNote, text: preview, kind });
      setOpen(false);
      setDriverRate(String(posted || ''));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 pt-3 border-t border-[#1c2541]" data-kind="offer">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-bold tracking-wide text-violet-200">💬 OFFER</span>
        {last && (
          <span className="text-xs text-gray-300">
            Last: driver ${last.driverRate} → sent ${last.rate} · {stateText[last.sendState] || last.sendState || ''}
          </span>
        )}
        {last?.counter && (
          <span className="w-full text-sm font-semibold text-amber-300" data-kind="rxo-counter">
            RXO countered ${Number(last.counter.amount || 0).toLocaleString('en-US')} (you sent ${Number(last.rate || 0).toLocaleString('en-US')})
            {last.counter.salesRep ? ` · sales rep ${last.counter.salesRep}` : ''}
            {last.counter.at ? ` · ${new Date(last.counter.at).toLocaleString('en-US', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : ''}
          </span>
        )}
        {/* What the chat answered under this offer (bot/chat-bot.js checkOfferReplies; Daniel 2026-12-14). */}
        {replies.length > 0 && (
          <ul className="w-full border-l-2 border-amber-400 pl-2 space-y-1" data-kind="chat-replies">
            {replies.map(reply => (
              <li key={reply.key} className="text-sm text-gray-100">
                <span className="text-amber-200 font-semibold">{reply.from || 'Chat reply'}</span>
                <span className="text-xs text-gray-400"> · {new Date(reply.at).toLocaleString('en-US', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
                <span className="block whitespace-pre-wrap">{reply.text}</span>
              </li>
            ))}
          </ul>
        )}
        {counter?.amount > 0 && (
          <span className="w-full flex flex-wrap items-center gap-2" data-kind="chat-counter">
            <span className="text-sm font-semibold text-amber-300">Counter in the chat: ${counter.amount.toLocaleString('en-US')}{counter.reply?.from ? ` (${counter.reply.from})` : ''}</span>
            <button type="button" onClick={acceptCounter} disabled={busy}
              title={`Sends the offer at ${counter.amount.toLocaleString('en-US')} to the chat (driver ${Math.max(0, counter.amount - (Number(defaultMargin) || 0)).toLocaleString('en-US')} + your margin).`}
              className="px-3 rounded bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white text-sm font-semibold" style={{ minHeight: 38 }}>
              {busy ? 'Sending…' : `✅ Accept ${counter.amount.toLocaleString('en-US')}`}
            </button>
          </span>
        )}
        {quick && !open ? (
          <button type="button" onClick={sendQuick} disabled={busy}
            title={`Sends $${Number(quick.driverRate).toLocaleString('en-US')} + your $${defaultMargin} margin${kind ? ` to ${chatNames[kind]}` : ''} right away. ✏️ sends another rate.`}
            className="ml-auto px-3 rounded bg-violet-700 hover:bg-violet-600 disabled:opacity-50 text-white text-sm font-semibold" style={{ minHeight: 38 }}>
            {busy ? 'Sending…' : `💬 New offer $${quick.rate.toLocaleString('en-US')}`}
          </button>
        ) : null}
        <button type="button" onClick={() => {
          if (!open) { setDriverRate(startRate()); setEta(offerDetails(load).eta); setEmpty(offerDetails(load).empty); }
          setOpen(value => !value);
        }} title={quick ? 'Another rate or margin' : undefined}
          className={`${quick && !open ? '' : 'ml-auto '}px-3 rounded bg-violet-700 hover:bg-violet-600 text-white text-sm font-semibold`} style={{ minHeight: 38 }}>
          {open ? 'Close offer' : quick ? '✏️' : '💬 New offer'}
        </button>
      </div>
      {open && (
        <div className="mt-2 grid gap-2 sm:grid-cols-4 text-xs text-gray-400">
          <label>Driver's rate ($){posted ? ` · posted $${posted.toLocaleString('en-US')}` : ''}
            <input type="text" inputMode="decimal" value={driverRate} onChange={e => setDriverRate(e.target.value)} onFocus={e => e.target.select()} placeholder="3000" className={field} autoFocus />
          </label>
          <label>Your margin ($)
            <input type="text" inputMode="decimal" value={margin} onChange={e => setMargin(e.target.value)} className={field} />
          </label>
          <label>Pickup ETA (optional)
            <input type="text" value={eta} onChange={e => setEta(e.target.value)} placeholder="11/30 8 AM" className={field} />
          </label>
          <label>Empty in (optional)
            <input type="text" value={empty} onChange={e => setEmpty(e.target.value)} placeholder="City, ST" className={field} />
          </label>
          <div className="sm:col-span-4">
            <p>Driver: <span className={driverNote ? 'text-white' : 'text-amber-300'}>{driverNote || 'type the name and cell above'}</span></p>
            {preview ? (
              <p className="text-sm text-gray-200">To {chatNames[kind] || 'no chat'}: <span className="text-white">{preview}</span></p>
            ) : <p>Type the driver's rate to see the message.</p>}
            {!kind && <p className="text-amber-300">This customer has no Google Chat the bot watches; the offer is saved on the load only.</p>}
            <button type="button" onClick={send} disabled={!rate || busy}
              className="mt-2 px-4 rounded bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white text-sm font-semibold" style={{ minHeight: 38 }}>
              {busy ? 'Sending…' : kind ? `Save and send $${rate.toLocaleString('en-US')}` : 'Save offer'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
