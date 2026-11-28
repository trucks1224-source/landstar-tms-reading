// Phone menu bar (Daniel 2026-11-28: "make the app more phone friendly"): four big buttons fixed at
// the bottom of the screen on phones (hidden from 768px up, see .tms-phone-nav in global.css):
// the load list, the open load's details, billing and My Settings, so nothing needs long scrolling.
import React from 'react';

const scrollTo = selector => {
  if (typeof document === 'undefined') return;
  setTimeout(() => document.querySelector(selector)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
};

export default function PhoneNav({ view, onLoads, onBilling, onSettings, hasOpenLoad }) {
  const items = [
    { key: 'loads', icon: '📋', label: 'Loads', active: view === 'loads', run: () => { onLoads(); scrollTo('.tms-sidebar'); } },
    { key: 'details', icon: '📄', label: 'Details', active: false, disabled: !hasOpenLoad, run: () => { onLoads(); scrollTo('.tms-workspace'); } },
    { key: 'billing', icon: '💵', label: 'Billing', active: view === 'booked' || view === 'report', run: () => { onBilling(); scrollTo('.tms-workspace'); } },
    { key: 'settings', icon: '⚙', label: 'Settings', active: false, run: onSettings }
  ];
  return (
    <nav className="tms-phone-nav" aria-label="Phone menu">
      {items.map(item => (
        <button key={item.key} type="button" onClick={item.run} disabled={item.disabled}
          aria-current={item.active ? 'page' : undefined} className="tms-phone-nav-btn">
          <span aria-hidden="true" className="tms-phone-nav-icon">{item.icon}</span>
          <span>{item.label}</span>
        </button>
      ))}
    </nav>
  );
}
