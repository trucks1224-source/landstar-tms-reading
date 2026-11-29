// 🎤 Talk to the TMS (Daniel 2026-11-28): hold a conversation with the TMS by voice or typing,
// mostly from the phone. Answers come from the website (api/assistant.js). A suggested change
// shows as a card with Do it / Cancel and happens only on Do it; a text opens the phone's Messages
// app with the words filled in (Daniel presses Send). Opening a load needs no tap.
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { describeAction, findActionLoad, needsConfirm } from '../lib/assistantActions.js';
import { smsLink } from './LoadQuickActions.jsx';

const Recognition = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;

function AssistantPanelBody({ supabase, siteUrl, customerOrdersMap, onClose, onOpenLoad, onApply }) {
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [pending, setPending] = useState(null);
  const [speak, setSpeak] = useState(() => { try { return localStorage.getItem('assistant_speak') === '1'; } catch { return false; } });
  const recognitionRef = useRef(null);
  const endRef = useRef(null);

  useEffect(() => { endRef.current?.scrollIntoView?.({ block: 'end' }); }, [messages, pending]);
  useEffect(() => () => recognitionRef.current?.abort?.(), []);

  const say = text => {
    if (!speak || typeof window === 'undefined' || !window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
  };

  const ask = async question => {
    const text = String(question || '').trim();
    if (!text || busy) return;
    const history = messages.map(item => ({ who: item.who, text: item.text }));
    setMessages(current => [...current, { who: 'me', text }]);
    setDraft('');
    setPending(null);
    setBusy(true);
    try {
      const token = (await supabase?.auth?.getSession?.())?.data?.session?.access_token;
      if (!token) throw new Error('Sign in to the TMS first.');
      const response = await fetch(`${siteUrl}/api/assistant`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ question: text, history })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || `The assistant answered HTTP ${response.status}.`);
      setMessages(current => [...current, { who: 'tms', text: result.reply }]);
      say(result.reply);
      const action = result.action || { type: 'none' };
      if (action.type && action.type !== 'none') {
        const found = findActionLoad(customerOrdersMap, action);
        if (!found) {
          setMessages(current => [...current, { who: 'tms', text: `I could not find load ${action.loadId || ''} in the TMS.` }]);
        } else if (!needsConfirm(action.type)) {
          onOpenLoad(found.customer, found.load);
        } else {
          setPending({ action, found, label: describeAction(action, found) });
        }
      }
    } catch (error) {
      setMessages(current => [...current, { who: 'tms', text: `⚠️ ${error.message || 'The assistant could not answer.'}` }]);
    } finally {
      setBusy(false);
    }
  };

  const listen = () => {
    if (!Recognition) return;
    if (listening) { recognitionRef.current?.stop?.(); return; }
    const recognition = new Recognition();
    recognition.lang = 'en-US';
    recognition.interimResults = true;
    recognition.onresult = event => {
      const text = [...event.results].map(result => result[0].transcript).join(' ');
      setDraft(text);
      if (event.results[event.results.length - 1].isFinal) ask(text);
    };
    recognition.onend = () => setListening(false);
    recognition.onerror = () => setListening(false);
    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  };

  const doIt = () => {
    if (!pending) return;
    const { action, found } = pending;
    setPending(null);
    if (action.type === 'text_driver') {
      const link = smsLink(found.load.driverPhone, action.note);
      if (!link) { setMessages(current => [...current, { who: 'tms', text: 'That load has no driver phone.' }]); return; }
      window.location.href = link;
      return;
    }
    const error = onApply(action);
    setMessages(current => [...current, { who: 'tms', text: error ? `⚠️ ${error}` : `✅ Done: ${pending.label}.` }]);
    if (!error) onOpenLoad(found.customer, found.load);
  };

  const toggleSpeak = () => {
    const next = !speak;
    setSpeak(next);
    try { localStorage.setItem('assistant_speak', next ? '1' : '0'); } catch { /* fine */ }
  };

  const big = { minHeight: 44 };
  return (
    <div className="fixed inset-0 z-[60] bg-black/60 flex items-end md:items-center justify-center" role="dialog" aria-label="Talk to the TMS">
      <div className="bg-[#0b132b] border border-[#1c2541] w-full md:max-w-xl md:rounded-xl rounded-t-xl flex flex-col" style={{ maxHeight: '90vh' }}>
        <div className="flex items-center gap-2 px-3 py-2 border-b border-[#1c2541]">
          <h2 className="text-white font-bold flex-1">🎤 Talk to the TMS</h2>
          <button type="button" onClick={toggleSpeak} className="rounded-lg px-3 bg-slate-700 text-white text-sm" style={{ minHeight: 38 }}
            aria-pressed={speak} title="Read answers out loud">{speak ? '🔊 Voice on' : '🔈 Voice off'}</button>
          <button type="button" onClick={onClose} className="rounded-lg px-3 bg-slate-700 text-white text-sm" style={{ minHeight: 38 }}>✕ Close</button>
        </div>
        <div className="flex-1 overflow-y-auto px-3 py-2 space-y-2 text-sm">
          {!messages.length && (
            <p className="text-gray-400">Ask things like “What’s open going to Texas?”, “Who has load 2274611?”, or “Mark 2274611 booked with Mike, truck 42, at 2900.” Changes wait for your tap.</p>
          )}
          {messages.map((item, index) => (
            <div key={index} className={`rounded-lg px-3 py-2 whitespace-pre-wrap ${item.who === 'me' ? 'bg-sky-900 text-white ml-8' : 'bg-[#1c2541] text-gray-100 mr-8'}`}>{item.text}</div>
          ))}
          {busy && <div className="text-gray-400">Thinking…</div>}
          {pending && (
            <div className="rounded-lg border border-amber-500 bg-amber-950/40 px-3 py-2 text-amber-100">
              <div className="font-semibold mb-2">{pending.label}?</div>
              <div className="flex gap-2">
                <button type="button" onClick={doIt} className="flex-1 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-semibold" style={big}>✅ Do it</button>
                <button type="button" onClick={() => setPending(null)} className="flex-1 rounded-lg bg-slate-700 hover:bg-slate-600 text-white" style={big}>Cancel</button>
              </div>
            </div>
          )}
          <div ref={endRef} />
        </div>
        <form className="flex gap-2 p-3 border-t border-[#1c2541]" onSubmit={event => { event.preventDefault(); ask(draft); }}>
          {Recognition && (
            <button type="button" onClick={listen} className={`rounded-lg px-4 text-white font-semibold ${listening ? 'bg-red-700' : 'bg-violet-700 hover:bg-violet-600'}`} style={big}
              aria-pressed={listening}>{listening ? '⏹ Stop' : '🎤 Talk'}</button>
          )}
          <input value={draft} onChange={event => setDraft(event.target.value)} placeholder="Ask the TMS…" aria-label="Ask the TMS"
            className="flex-1 min-w-0 bg-[#0b132b] border border-[#1c2541] rounded-lg px-3 text-white" style={big} />
          <button type="submit" disabled={busy || !draft.trim()} className="rounded-lg px-4 bg-sky-700 hover:bg-sky-600 disabled:opacity-50 text-white font-semibold" style={big}>Ask</button>
        </form>
      </div>
    </div>
  );
}

// Drawn on the page itself (Daniel 2026-11-29: "it is hard to see the missed calls on the app"):
// inside the button row a phone clipped it to a thin strip under the banner.
export default function AssistantPanel(props) {
  return typeof document === 'undefined' ? <AssistantPanelBody {...props} /> : createPortal(<AssistantPanelBody {...props} />, document.body);
}
