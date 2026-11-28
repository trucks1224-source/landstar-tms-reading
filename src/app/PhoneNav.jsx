// Phone menu bar (Daniel 2026-11-28: "make the app more phone friendly"): four big buttons fixed at
// the bottom of the screen on phones (hidden from 768px up, see .tms-phone-nav in global.css):
// the load list, the open load's details, billing and My Settings, so nothing needs long scrolling.
import React from 'react';

const scrollTo = selector => {
  if (typeof document === 'undefined') return;
  setTimeout(() => document.querySelector(selector)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
};

// onCalls (Daniel only): 📞 Calls and offers, with a badge for new ones.
// onTalk (Daniel only): 🎤 talk to the TMS (src/app/AssistantPanel.jsx).
export default function PhoneNav({ view, onLoads, onBilling, onSettings, hasOpenLoad, onCalls = null, callCount = 0, onTalk = null }) {
  const items = [
    { key: 'loads', icon: '📋', label: 'Loads', active: view === 'loads', run: () => { onLoads(); scrollTo('.tms-sidebar'); } },
    { key: 'details', icon: '📄', label: 'Details', active: false, disabled: !hasOpenLoad, run: () => { onLoads(); scrollTo('.tms-workspace'); } },
    ...(onCalls ? [{ key: 'calls', icon: '📞', label: callCount ? `Calls (${callCount})` : 'Calls', active: false, badge: callCount > 0, run: onCalls }] : []),
    ...(onTalk ? [{ key: 'talk', icon: '🎤', label: 'Talk', active: false, run: onTalk }] : []),
    { key: 'billing', icon: '💵', label: 'Billing', active: view === 'booked' || view === 'report' || view === 'settlement', run: () => { onBilling(); scrollTo('.tms-workspace'); } },
    { key: 'settings', icon: '⚙', label: 'Settings', active: false, run: onSettings }
  ];
  return (
    <nav className="tms-phone-nav" aria-label="Phone menu" style={{ gridTemplateColumns: `repeat(${items.length}, 1fr)` }}>
      {items.map(item => (
        <button key={item.key} type="button" onClick={item.run} disabled={item.disabled}
          aria-current={item.active ? 'page' : undefined} className="tms-phone-nav-btn">
          <span aria-hidden="true" className="tms-phone-nav-icon" style={item.badge ? { filter: 'drop-shadow(0 0 6px #f87171)' } : undefined}>{item.icon}</span>
          <span>{item.label}</span>
        </button>
      ))}
    </nav>
  );
}
