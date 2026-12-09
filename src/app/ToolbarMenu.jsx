// A toolbar menu (Daniel 2026-12-09: "how can we organize this, there's so much stuff there"): one
// button that opens a column of the buttons it holds. The count (or a red dot) on the button says
// when something inside needs Daniel, so nothing that needs attention is hidden. What is inside stays
// loaded while the menu is closed (only hidden), so its own checks keep running. Big targets
// (~38px, Daniel's rule). Closes on a click outside or Esc.
import React, { useEffect, useRef, useState } from 'react';

export default function ToolbarMenu({ label, badge = '', alert = false, children, title = '', closeOnClick = false }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = event => { if (box.current && !box.current.contains(event.target)) setOpen(false); };
    const onKey = event => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const hasBadge = badge !== '' && badge !== 0 && badge !== null && badge !== undefined;
  return (
    <div ref={box} className="relative inline-flex normal-case tracking-normal" data-kind="toolbar-menu">
      <button
        type="button"
        onClick={() => setOpen(value => !value)}
        aria-expanded={open}
        aria-haspopup="true"
        title={title}
        className={`text-white text-sm px-3 rounded font-semibold cursor-pointer inline-flex items-center gap-1.5 ${hasBadge || alert ? 'bg-amber-600 hover:bg-amber-500' : 'bg-slate-700 hover:bg-slate-600'}`}
        style={{ minHeight: 38 }}
      >
        <span>{label}</span>
        {hasBadge && <span className="bg-white text-black text-xs font-extrabold rounded-full px-1.5 leading-5">{badge}</span>}
        {alert && !hasBadge && <span className="inline-block w-2.5 h-2.5 rounded-full bg-red-500" aria-label="needs attention" />}
        <span aria-hidden="true" className="text-xs">{open ? '▴' : '▾'}</span>
      </button>
      <div
        role="menu"
        hidden={!open}
        onClick={closeOnClick ? event => { if (event.target.closest('button')) setOpen(false); } : undefined}
        className="absolute left-0 top-full mt-1 z-50 min-w-[15rem] bg-[#121829] border border-slate-500 rounded-lg shadow-2xl p-2 flex flex-col items-stretch gap-2 text-left [&>*]:w-full [&_button]:min-h-[38px]"
      >
        {children}
      </div>
    </div>
  );
}
