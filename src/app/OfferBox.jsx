// 💬 Driver offer box on a load (Daniel 2026-11-28): type the driver's rate from a call or text,
// tap Send. The load moves to OFFER and the chat bot posts the offer in the customer's Google Chat
// by itself (src/lib/offers.js, bot/chat-outbox.js): RXO -> LANDJA18, Para -> the Para group. The
// customer sees the driver's rate plus the margin; the driver's own number stays in the TMS.
import React, { useState } from 'react';
import { DEFAULT_OFFER_MARGIN, offerChatKind, offerRate, buildOfferMessage } from '../lib/offers.js';

const chatNames = { rxo: 'LANDJA18 (RXO)', para: 'the Para group' };
const stateText = { queued: 'waiting for the chat bot', sent: 'sent', check: 'sent, check the chat', failed: 'not sent' };

// prefillRate: from 📞 Calls -> Prepare offer (the driver's rate from the call); the box opens with
// it filled in, and nothing is sent until Daniel taps Send.
export default function OfferBox({ load, customer, defaultMargin = DEFAULT_OFFER_MARGIN, onSend, prefillRate = '', startOpen = false }) {
  const [open, setOpen] = useState(Boolean(prefillRate) || startOpen);
  const [driverRate, setDriverRate] = useState(String(prefillRate || ''));
  const [margin, setMargin] = useState(String(defaultMargin));
  const [eta, setEta] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const kind = offerChatKind(customer);
  const rate = offerRate(driverRate, margin);
  const preview = rate ? buildOfferMessage(load, { rate, eta }) : '';
  const last = load?.offer;
  const field = 'mt-1 w-full bg-[#0b132b] border border-[#1c2541] rounded p-2 text-sm text-white';

  const send = async () => {
    if (!rate || busy) return;
    setBusy(true);
    try {
      await onSend({ driverRate: Number(String(driverRate).replace(/[$,]/g, '')), margin: Number(String(margin).replace(/[$,]/g, '')) || 0, rate, eta, notes, text: preview, kind });
      setOpen(false);
      setDriverRate('');
      setEta('');
      setNotes('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="tms-detail-card" data-kind="offer">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="tms-detail-title"><span aria-hidden="true" />Driver offer</h3>
        {last && (
          <span className="text-xs text-gray-300">
            Last: driver ${last.driverRate} → sent ${last.rate} · {stateText[last.sendState] || last.sendState || ''}
          </span>
        )}
        <button type="button" onClick={() => setOpen(value => !value)} className="ml-auto px-3 rounded bg-violet-700 hover:bg-violet-600 text-white text-sm font-semibold" style={{ minHeight: 38 }}>
          {open ? 'Close' : '💬 New offer'}
        </button>
      </div>
      {open && (
        <div className="mt-2 grid gap-2 sm:grid-cols-2 text-xs text-gray-400">
          <label>Driver's rate ($)
            <input type="text" inputMode="decimal" value={driverRate} onChange={e => setDriverRate(e.target.value)} placeholder="3000" className={field} autoFocus />
          </label>
          <label>Your margin ($)
            <input type="text" inputMode="decimal" value={margin} onChange={e => setMargin(e.target.value)} className={field} />
          </label>
          <label>Pickup time (optional)
            <input type="text" value={eta} onChange={e => setEta(e.target.value)} placeholder="11/30 8 AM" className={field} />
          </label>
          <label>Notes for you (driver, truck, MC; not sent)
            <input type="text" value={notes} onChange={e => setNotes(e.target.value)} className={field} />
          </label>
          <div className="sm:col-span-2">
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
