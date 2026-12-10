// 🎤 Talk to the TMS (Daniel 2026-11-28): hold a conversation with the TMS by voice or typing,
// mostly from the phone. Answers come from the website (api/assistant.js). A suggested change
// shows as a card with Do it / Cancel and happens only on Do it; a text opens the phone's Messages
// app with the words filled in (Daniel presses Send). Opening a load needs no tap.
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { describeAction, describeBulkAction, findActionLoad, needsConfirm, APP_ACTIONS } from '../lib/assistantActions.js';
import { smsLink } from './LoadQuickActions.jsx';
import { fixVoiceWords, spokenAnswer } from './voiceWords.js';
import { instantFind } from './instantFind.js';

const Recognition = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;

// The conversation stays while the TMS is open (Daniel 2026-11-30: the assistant is his main
// search; opening a result closes the panel, and coming back shows where he was).
let savedMessages = [];

function AssistantPanelBody({ supabase, siteUrl, customerOrdersMap, onClose, onOpenLoad, onApply, onAction, name = '' }) {
  const [messages, setMessagesState] = useState(() => savedMessages);
  const setMessages = update => setMessagesState(current => {
    const next = typeof update === 'function' ? update(current) : update;
    savedMessages = next.slice(-40);
    return savedMessages;
  });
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
    // Daniel's words fixed (VAT -> DAT, SMB -> SNB, landslide -> Landstar...; src/app/voiceWords.js).
    const text = fixVoiceWords(String(question || '')).trim();
    if (!text || busy) return;
    // Daniel 2026-12-10 ("I wanted to just talk and for it to do whatever I needed"): with an action
    // waiting, "yes" / "do it" does it and "no" / "cancel" drops it, the same as the two buttons.
    const answer = pending ? spokenAnswer(text) : '';
    if (answer === 'yes') {
      setMessages(current => [...current, { who: 'me', text }]);
      setDraft('');
      await doItRef.current();
      return;
    }
    if (answer === 'no') {
      setMessages(current => [...current, { who: 'me', text }, { who: 'tms', text: 'OK, nothing was changed.' }]);
      setDraft('');
      setPending(null);
      say('OK, nothing was changed.');
      return;
    }
    const history = messages.map(item => ({ who: item.who, text: item.text }));
    // ⚡ A load number, lane, truck, driver or phone: found here at once, no wait for the AI (12/10).
    let quick = null;
    try { quick = pending ? null : instantFind(customerOrdersMap, text); } catch { quick = null; }
    if (quick) {
      setDraft('');
      if (quick.open) {
        const { customer, load } = quick.open;
        const line = `Opened #${load.id} ${load.origCity || ''} → ${load.destCity || ''} (${customer}).`;
        setMessages(current => [...current, { who: 'me', text }, { who: 'tms', text: line }]);
        say(line);
        onOpenLoad(customer, load);
      } else {
        const line = `${quick.count} loads match${quick.count > quick.list.length ? `; the first ${quick.list.length}` : ''}. Tap one to open it.`;
        setMessages(current => [...current, { who: 'me', text }, { who: 'tms', text: line }, { who: 'tms', text: '', loads: quick.list }]);
        say(line);
      }
      return;
    }
    setMessages(current => [...current, { who: 'me', text }]);
    setDraft('');
    setPending(null);
    setBusy(true);
    try {
      const token = (await supabase?.auth?.getSession?.())?.data?.session?.access_token;
      if (!token) throw new Error('Sign in to the TMS first.');
      const response = await fetch(`${siteUrl}/api/assistant`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ question: text, history, name })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || `The assistant answered HTTP ${response.status}.`);
      setMessages(current => [...current, { who: 'tms', text: result.reply }]);
      say(result.reply);
      const action = result.action || { type: 'none' };
      if (action.type === 'show_loads') {
        // Search results: every load the assistant named that is in the TMS, as buttons.
        const picks = Array.isArray(action.results) ? action.results : (action.loadIds || []).map(loadId => ({ loadId, customer: action.customer }));
        const found = picks.map(pick => findActionLoad(customerOrdersMap, pick))
          .filter(Boolean).filter((item, index, list) => list.findIndex(other => other.customer === item.customer && other.load.id === item.load.id) === index);
        if (found.length) setMessages(current => [...current, { who: 'tms', text: '', loads: found }]);
      } else if (action.type === 'change_loads') {
        // The same change on every load of the search (12/09): the loads show, then Do it.
        const picks = Array.isArray(action.results) ? action.results : [];
        const found = picks.map(pick => findActionLoad(customerOrdersMap, pick))
          .filter(Boolean).filter((item, index, list) => list.findIndex(other => other.customer === item.customer && other.load.id === item.load.id) === index);
        if (!found.length) {
          setMessages(current => [...current, { who: 'tms', text: 'No loads in the TMS matched, so nothing will change.' }]);
        } else {
          setMessages(current => [...current, { who: 'tms', text: '', loads: found }]);
          setPending({ action, found, label: describeBulkAction(action, found) });
        }
      } else if (action.type === 'create_load') {
        // A new load (12/10): nothing to find, the card says what will be made.
        setPending({ action, found: null, label: describeAction(action, null) });
      } else if (action.type && action.type !== 'none') {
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

  // Daniel 2026-11-29: "when I click the microphone for my assistant it is not working". On the
  // iPhone the words often never come back as "final", and errors were silent: now whatever was
  // heard is sent when listening stops, and a problem says what to do.
  const askRef = useRef(ask);
  askRef.current = ask;
  const micProblems = {
    'not-allowed': 'The microphone is blocked for this site. iPhone: Settings > Apps > Safari > Microphone > Allow (or tap "aA" in the address bar > Website Settings > Microphone > Allow), then reload.',
    'service-not-allowed': 'The phone is not letting the site listen. iPhone: Settings > Siri > turn on Siri (and Settings > General > Keyboard > Enable Dictation), then reload. You can also type, or tap the 🎤 on your keyboard.',
    'audio-capture': 'No microphone was found.',
    network: 'Listening needs internet. Check the connection and try again.'
  };
  const listen = () => {
    if (!Recognition) {
      setMessages(current => [...current, { who: 'tms', text: '⚠️ This browser cannot listen. Tap the box and use the 🎤 on your keyboard instead, then press Ask.' }]);
      return;
    }
    if (listening) { recognitionRef.current?.stop?.(); return; }
    let heard = '';
    let sent = false;
    const send = () => {
      if (sent || !heard.trim()) return;
      sent = true;
      askRef.current(heard);
    };
    const recognition = new Recognition();
    recognition.lang = 'en-US';
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.onresult = event => {
      heard = fixVoiceWords([...event.results].map(result => result[0].transcript).join(' '));
      setDraft(heard);
      if (event.results[event.results.length - 1].isFinal) send();
    };
    recognition.onend = () => { setListening(false); send(); };
    recognition.onerror = event => {
      setListening(false);
      const problem = micProblems[event?.error];
      if (problem) setMessages(current => [...current, { who: 'tms', text: `⚠️ ${problem}` }]);
      else if (event?.error === 'no-speech') setMessages(current => [...current, { who: 'tms', text: 'I did not hear anything. Tap 🎤 Talk and speak right away.' }]);
    };
    recognitionRef.current = recognition;
    try {
      recognition.start();
      setListening(true);
    } catch (error) {
      setListening(false);
      setMessages(current => [...current, { who: 'tms', text: `⚠️ The microphone could not start (${error?.message || error}). Tap the box and use the 🎤 on your keyboard instead.` }]);
    }
  };

  const doIt = async () => {
    if (!pending) return;
    const { action, found } = pending;
    setPending(null);
    // Post, unpost, cancel and book run through the TMS's own buttons' code (App.jsx).
    if (APP_ACTIONS.has(action.type)) {
      setBusy(true);
      let error = '';
      try { error = await onAction(action, found); } catch (caught) { error = caught?.message || 'It did not work.'; }
      setBusy(false);
      setMessages(current => [...current, { who: 'tms', text: error ? `⚠️ ${error}` : `✅ Done: ${pending.label}.` }]);
      return;
    }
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

  const doItRef = useRef(doIt);
  doItRef.current = doIt;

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
            <p className="text-gray-400">Search or tell it what to do: “What’s open going to Texas?”, “Post 2274611”, “Take 2274611 off Landstar”, “2274611 was booked by another company, cancel it”, “Book 2274611 with Mike, truck 42, at 2900.” Changes wait for your ✅ tap.</p>
          )}
          {messages.map((item, index) => (item.loads ? (
            <div key={index} className="flex flex-col gap-1.5 mr-8">
              {item.loads.map(({ customer, load }) => (
                <button key={`${customer}|${load.id}`} type="button" onClick={() => onOpenLoad(customer, load)} title={customer}
                  className="text-left rounded-lg px-3 bg-slate-700 hover:bg-slate-600 text-white text-sm" style={{ minHeight: 40 }}>
                  <span className="font-semibold">{load.landstarLoadId ? `LS #${load.landstarLoadId}` : `#${load.id}`}</span>{' '}
                  {load.origCity}, {load.origSt} → {load.destCity}, {load.destSt}
                  <span className="text-gray-300"> · {String(load.status || 'OPEN').toUpperCase()}{load.rateInput ? ` · $${load.rateInput}` : ''}{load.driver ? ` · ${load.driver}` : ''}</span>
                </button>
              ))}
            </div>
          ) : (
            <div key={index} className={`rounded-lg px-3 py-2 whitespace-pre-wrap ${item.who === 'me' ? 'bg-sky-900 text-white ml-8' : 'bg-[#1c2541] text-gray-100 mr-8'}`}>{item.text}</div>
          )))}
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
          {(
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
