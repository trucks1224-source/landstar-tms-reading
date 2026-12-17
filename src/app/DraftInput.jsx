// A text box that keeps what is being typed to itself and hands it on after a short pause, on Enter, or on
// leaving the box (Daniel 2026-12-15, "1 through 5": typing in Search and in the driver boxes froze 1-2
// seconds per key - every key redrew the whole TMS, re-sorted the load list and scanned all 14,600 loads).
// Typing now redraws only this box; the TMS gets the text once, a moment after the last key.
//   value     what the TMS has; it shows here unless typing is under way
//   onChange  as on an input, but called once typing pauses (not per key), with { target: { value } }
//   onBlur    as on an input; when leaving the box hands text on, it runs right after the TMS has taken
//             it in, with { target: { value } }, so it sees the load as typed
//   scope     what the box is about (the customer and load). If that changes while text still waits to be
//             handed on, the text is dropped: it must never land on another load.
import React, { useEffect, useRef, useState } from 'react';

export const DRAFT_DELAY_MS = 250;

export default function DraftInput({ value, onChange, onBlur, onKeyDown, delay = DRAFT_DELAY_MS, scope = '', ...rest }) {
  const shown = value ?? '';
  const [text, setText] = useState(shown);
  const textRef = useRef(shown);
  const pending = useRef(false);
  const timer = useRef(null);
  const scopeRef = useRef(scope);
  const latest = useRef({ onChange, onBlur });
  latest.current = { onChange, onBlur };

  const stopTimer = () => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } };
  // Hands the typed text to the TMS. -> true when there was something waiting.
  const commit = () => {
    stopTimer();
    if (!pending.current) return false;
    pending.current = false;
    latest.current.onChange?.({ target: { value: textRef.current } });
    return true;
  };

  // Another load or customer: text still waiting belonged to the one before and is dropped.
  if (scopeRef.current !== scope) {
    scopeRef.current = scope;
    pending.current = false;
    stopTimer();
  }
  // What the TMS has (another load picked, a value filled in or cleaned up) shows unless typing is under way.
  useEffect(() => {
    if (!pending.current && textRef.current !== shown) {
      textRef.current = shown;
      setText(shown);
    }
  }, [shown, scope]);
  // The box goes away with text still waiting (the page changed): it is handed on first.
  useEffect(() => () => { commit(); }, []);

  return (
    <input
      {...rest}
      value={text}
      onChange={event => {
        textRef.current = event.target.value;
        setText(event.target.value);
        pending.current = true;
        stopTimer();
        timer.current = setTimeout(commit, delay);
      }}
      onKeyDown={event => {
        if (event.key === 'Enter') commit();
        onKeyDown?.(event);
      }}
      onBlur={event => {
        const typed = textRef.current;
        // Text handed on just now: the TMS redraws first, then its own onBlur runs and sees the load as typed.
        if (commit()) setTimeout(() => latest.current.onBlur?.({ target: { value: typed } }), 0);
        else onBlur?.(event);
      }}
    />
  );
}
