// Big buttons at the top of a load's details (Daniel 2026-11-28: "a better phone view of a load"):
// call the driver, text the driver, copy the Landstar # drivers see on the board, and open the offer
// box. About 48px tall so they are easy to tap on a phone. On a phone the text button opens the
// phone's own Messages app (Daniel's number is his cell); on a computer it uses Google Voice as before.
import React, { useState } from 'react';

const digitsOf = phone => {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
};
const isPhone = () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(max-width: 767px)').matches);

export function smsLink(phone, body) {
  const digits = digitsOf(phone);
  if (digits.length !== 10) return '';
  return `sms:+1${digits}${body ? `?&body=${encodeURIComponent(body)}` : ''}`;
}

export default function LoadQuickActions({ load, onTextOnComputer, onOpenOffer, textBody = '' }) {
  const [copied, setCopied] = useState('');
  const phone = digitsOf(load?.driverPhone);
  const landstarNumber = load?.landstarLoadId && !load?.landstarOffBoardAt ? String(load.landstarLoadId) : '';
  const button = 'flex-1 min-w-[8.5rem] inline-flex items-center justify-center gap-1.5 rounded-lg px-3 text-white text-sm font-semibold';

  const copyNumber = async () => {
    const value = landstarNumber || String(load?.id || '');
    try { await navigator.clipboard.writeText(value); setCopied(value); } catch { window.prompt('Copy this number:', value); }
    setTimeout(() => setCopied(''), 2500);
  };

  return (
    <div className="tms-quick-actions flex flex-wrap gap-2 mb-3" role="group" aria-label="Load quick actions">
      {phone.length === 10 ? (
        <a href={`tel:+1${phone}`} className={`${button} bg-emerald-700 hover:bg-emerald-600`} style={{ minHeight: 48 }}>📞 Call {load.driver || 'driver'}</a>
      ) : (
        <span className={`${button} bg-slate-800 text-gray-400`} style={{ minHeight: 48 }} title="Add the driver's phone in the driver section below">📞 No driver phone</span>
      )}
      {phone.length === 10 && (isPhone() ? (
        <a href={smsLink(phone, textBody)} className={`${button} bg-sky-700 hover:bg-sky-600`} style={{ minHeight: 48 }}>💬 Text driver</a>
      ) : (
        <button type="button" onClick={onTextOnComputer} className={`${button} bg-sky-700 hover:bg-sky-600`} style={{ minHeight: 48 }}>💬 Text driver</button>
      ))}
      <button type="button" onClick={copyNumber} className={`${button} bg-slate-700 hover:bg-slate-600`} style={{ minHeight: 48 }}
        title={landstarNumber ? 'Copy the Landstar load number drivers see on the board' : 'Not on Landstar right now: copies the customer order number'}>
        📋 {copied ? `Copied ${copied}` : landstarNumber ? `Landstar #${landstarNumber}` : `Order #${load?.id}`}
      </button>
      <button type="button" onClick={onOpenOffer} className={`${button} bg-violet-700 hover:bg-violet-600`} style={{ minHeight: 48 }}>💲 Send offer</button>
    </div>
  );
}
