// A toolbar menu (Daniel 2026-12-09: "how can we organize this, there's so much stuff there"; then
// "hide some of them the way you were trying earlier"): one button that opens a column of the buttons
// it holds. The count (or a red dot) on the button says when something inside needs Daniel, so nothing
// that needs attention is hidden. Only ONE menu is open at a time (the first try let all three open
// over each other and cut off their buttons). What is inside stays loaded while closed (only hidden),
// so its own checks keep running. Big targets (38px, Daniel's rule). Closes on a click outside or Esc.
import React, { useEffect, useRef, useState } from 'react';

const OPEN_EVENT = 'tms-toolbar-menu-open';
let nextId = 1;

export default function ToolbarMenu({ label, badge = '', alert = false, children, title = '', closeOnClick = false, tone = 'cyan' }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const id = useRef(0);
  if (!id.current) id.current = nextId++;
  // Another menu opened: this one closes.
  useEffect(() => {
    const onOther = event => { if (event.detail !== id.current) setOpen(false); };
    window.addEventListener(OPEN_EVENT, onOther);
    return () => window.removeEventListener(OPEN_EVENT, onOther);
  }, []);
  useEffect(() => {
    if (!open) return undefined;
    window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: id.current }));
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
    <div ref={box} className="tms-toolbar-menu relative inline-flex normal-case tracking-normal" data-kind="toolbar-menu" data-open={open ? 'true' : 'false'}>
      <button
        type="button"
        onClick={() => setOpen(value => !value)}
        aria-expanded={open}
        aria-haspopup="true"
        title={title}
        className={hasBadge || alert ? 'bg-amber-400' : `tms-menu-tone-${tone}`}
      >
        <span>{label}</span>
        {hasBadge && <span className="tms-menu-badge">{badge}</span>}
        {alert && !hasBadge && <span className="tms-menu-dot" aria-label="needs attention" />}
        <span aria-hidden="true" className="tms-menu-caret">{open ? '▴' : '▾'}</span>
      </button>
      <div
        role="menu"
        hidden={!open}
        onClick={closeOnClick ? event => { if (event.target.closest('button')) setOpen(false); } : undefined}
        className="tms-menu-panel"
      >
        {children}
      </div>
    </div>
  );
}
