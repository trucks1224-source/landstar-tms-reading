// 🗺 State picker for the load filters (Daniel 2026-12-11: "The state to state search, can you make it
// more user friendly, I take too long looking for states"). Type a code or part of the name ("tx",
// "tex", "carolina") and pick from a short list; the states that have loads in this list come first,
// with how many. Enter picks the first one, ✕ clears. Buttons are 38px tall (large click targets).
import React, { useMemo, useRef, useState } from 'react';

import { STATE_NAMES, matchStates } from './stateNames.js';

export default function StatePicker({ label, value, onChange, counts = {}, codes }) {
  const [typed, setTyped] = useState('');
  const [open, setOpen] = useState(false);
  const boxRef = useRef(null);
  const list = useMemo(() => matchStates(typed, counts, codes).slice(0, typed ? 8 : 12), [typed, counts, codes]);
  const pick = code => { onChange(code); setTyped(''); setOpen(false); };
  return (
    <div className="relative flex-1 min-w-[7rem]" ref={boxRef}
      onBlur={event => { if (!boxRef.current?.contains(event.relatedTarget)) setOpen(false); }}>
      {value && !open ? (
        <button type="button" onClick={() => { setOpen(true); setTyped(''); }} className="tms-slim-input w-full text-left" style={{ minHeight: 38 }}
          title={`${label}: ${STATE_NAMES[value] || value}. Click to change.`}>
          {label}: <b>{value}</b> <span className="opacity-70">{STATE_NAMES[value] || ''}</span>
        </button>
      ) : (
        <input
          type="text"
          value={typed}
          autoFocus={open && Boolean(value)}
          onChange={event => { setTyped(event.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={event => {
            if (event.key === 'Enter' && list[0]) { event.preventDefault(); pick(list[0].code); }
            if (event.key === 'Escape') setOpen(false);
          }}
          placeholder={`${label}: any (type TX or Texas)`}
          aria-label={`Filter by ${label.toLowerCase()} state`}
          className="tms-slim-input w-full"
          style={{ minHeight: 38 }}
        />
      )}
      {value && (
        <button type="button" onClick={() => pick('')} title={`Any ${label.toLowerCase()} state`} aria-label={`Clear ${label.toLowerCase()} state`}
          className="absolute right-1 top-1/2 -translate-y-1/2 px-2 text-gray-300 hover:text-white cursor-pointer" style={{ minHeight: 30 }}>✕</button>
      )}
      {open && list.length > 0 && (
        <div className="absolute z-40 mt-1 w-full max-h-80 overflow-y-auto rounded-lg border border-slate-500 bg-[#121829] shadow-2xl" role="listbox">
          {list.map(item => (
            <button key={item.code} type="button" role="option" aria-selected={item.code === value} onClick={() => pick(item.code)}
              className={`w-full flex items-center justify-between px-3 text-left text-sm cursor-pointer hover:bg-slate-700 ${item.code === value ? 'bg-slate-700' : ''}`}
              style={{ minHeight: 38 }}>
              <span><b>{item.code}</b> <span className="text-gray-300">{item.name}</span></span>
              {item.count > 0 && <span className="text-xs text-emerald-300">{item.count} load{item.count === 1 ? '' : 's'}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
