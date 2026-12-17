// 🎤 Talk to the TMS (Daniel 2026-11-28): hold a conversation with the TMS by voice or typing,
// mostly from the phone. Answers come from the website (api/assistant.js). A suggested change
// shows as a card with Do it / Cancel and happens only on Do it; a text opens the phone's Messages
// app with the words filled in (Daniel presses Send). Opening a load needs no tap.
//
// ⚡ Faster and with fewer taps (Daniel 2026-12-11, "how can I make my assistant more efficient and
// faster" -> "Yes, build them"; an answer took about 6 seconds):
//   - a clear command or a plain search is understood right here, with no wait (instantCommand.js);
//   - the page sends the AI the few load lines it needs and runs the search on its own loads, so the
//     website no longer reads every load for every question (api/assistant.js clientSearch);
//   - 🔁 Hands-free: the microphone turns back on by itself after each answer (one tap per conversation);
//     F2 starts and stops listening;
//   - a small change on one load (rate, note, driver, post) goes through after a short countdown unless
//     he says "no" or taps Stop; deleting, booking, unposting, texting and bulk changes keep the card;
//   - every question is kept with how long it took (assistantLog.js).
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { describeAction, describeBulkAction, findActionLoad, accountForNewLoad, needsConfirm, relevantLoads, withSearchResults, APP_ACTIONS } from '../lib/assistantActions.js';
import { makeLocate } from '../lib/locatePlace.js';
import { smsLink } from './LoadQuickActions.jsx';
import { fixVoiceWords, spokenAnswer } from './voiceWords.js';
import { instantFind, isSmallTalk } from './instantFind.js';
import { instantCommand } from './instantCommand.js';
import { recordOutcome, recordQuestion, startAssistantLog } from './assistantLog.js';

const Recognition = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;

// The conversation stays while the TMS is open (Daniel 2026-11-30: the assistant is his main
// search; opening a result closes the panel, and coming back shows where he was).
let savedMessages = [];

// One-load changes that are easy to put back: they go through after the countdown.
export const AUTO_TYPES = new Set(['set_rate', 'add_note', 'set_driver', 'post_load']);
export const AUTO_SECONDS = 3;
// Said to end hands-free listening.
export const isStopListening = text => /^(?:stop(?: listening)?|that'?s all|that is all|i'?m done|done|good ?bye|bye|never ?mind|thank you|thanks)[.!]?$/i.test(String(text || '').trim());
// Said while a card is counting down: stop it.
const isHoldOn = text => /^(?:stop|wait|hold on|cancel|don'?t)\b/i.test(String(text || '').trim());

const clock = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

// Where a city is, for "near" searches: the ZIP data (1.7 MB) is fetched the first time a search names a city.
let locateLoading = null;
const loadLocate = () => {
  if (!locateLoading) {
    locateLoading = import('../lib/zipcodesLite.js').then(module => makeLocate(module.default || module))
      .catch(() => { locateLoading = null; return null; });
  }
  return locateLoading;
};

function AssistantPanelBody({ supabase, siteUrl, customerOrdersMap, onClose, onOpenLoad, onApply, onAction, name = '', autoListen = false }) {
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
  // Seconds left before a small change goes through by itself; null = no countdown running.
  const [countdown, setCountdown] = useState(null);
  const [speak, setSpeak] = useState(() => { try { return localStorage.getItem('assistant_speak') === '1'; } catch { return false; } });
  const [handsFree, setHandsFree] = useState(() => { try { return localStorage.getItem('assistant_handsfree') === '1'; } catch { return false; } });
  const recognitionRef = useRef(null);
  const endRef = useRef(null);
  // Hands-free: true while the conversation goes on (a tap on Stop, "stop listening" or silence ends it).
  const keepListeningRef = useRef(false);
  const handsFreeRef = useRef(handsFree);
  handsFreeRef.current = handsFree;
  const pendingRef = useRef(pending);
  pendingRef.current = pending;

  // False once the panel is closed: the microphone must never come back on by itself after that.
  const mountedRef = useRef(true);

  useEffect(() => { endRef.current?.scrollIntoView?.({ block: 'end' }); }, [messages, pending]);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; recognitionRef.current?.abort?.(); };
  }, []);
  // 📒 The record of questions is kept in this person's own row (assistantLog.js).
  useEffect(() => {
    let live = true;
    Promise.resolve(supabase?.auth?.getSession?.()).then(result => {
      if (live) startAssistantLog({ supabase, userId: result?.data?.session?.user?.id });
    }).catch(() => {});
    return () => { live = false; };
  }, [supabase]);

  // Reads the answer out loud when 🔊 is on; then (or at once) runs `then`.
  const say = (text, then) => {
    if (!speak || !String(text || '').trim() || typeof window === 'undefined' || !window.speechSynthesis || typeof SpeechSynthesisUtterance === 'undefined') { then?.(); return; }
    // The microphone is off while the TMS talks, or it would hear itself ("Done." ends hands-free).
    recognitionRef.current?.abort?.();
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    if (then) {
      let ran = false;
      const once = () => { if (!ran) { ran = true; then(); } };
      utterance.onend = once;
      utterance.onerror = once;
    }
    window.speechSynthesis.speak(utterance);
  };

  // 🔁 Hands-free: after an answer the microphone comes back on by itself.
  const listenRef = useRef(() => {});
  const listenAgain = () => {
    if (!handsFreeRef.current || !keepListeningRef.current || !Recognition) return;
    setTimeout(() => { if (mountedRef.current && keepListeningRef.current) listenRef.current({ again: true }); }, 250);
  };
  const answered = line => say(line, listenAgain);

  // A change waiting for Do it. Small ones on one load count down and go through by themselves:
  // the countdown starts once the card has been read out (when 🔊 is on), so he hears it first.
  const waitFor = (next, spoken = '') => {
    const card = { ...next, auto: AUTO_TYPES.has(next.action?.type) };
    pendingRef.current = card;
    setPending(card);
    setCountdown(null);
    if (card.auto) say(`${card.label}. Say no to stop.`, () => { if (pendingRef.current === card) setCountdown(AUTO_SECONDS); listenAgain(); });
    else answered(spoken || `${card.label}? Say yes or no.`);
  };

  // What an answer (from the AI, or understood here) puts on the screen. logId: its line in the record.
  const showAnswer = (result, logId) => {
    const action = result.action || { type: 'none' };
    if (result.reply) setMessages(current => [...current, { who: 'tms', text: result.reply }]);
    if (action.type === 'show_loads') {
      // Search results: every load the assistant named that is in the TMS, as buttons.
      const picks = Array.isArray(action.results) ? action.results : (action.loadIds || []).map(loadId => ({ loadId, customer: action.customer }));
      const found = picks.map(pick => findActionLoad(customerOrdersMap, pick))
        .filter(Boolean).filter((item, index, list) => list.findIndex(other => other.customer === item.customer && other.load.id === item.load.id) === index);
      if (found.length) setMessages(current => [...current, { who: 'tms', text: '', loads: found }]);
      answered(result.reply);
    } else if (action.type === 'change_loads') {
      // The same change on every load of the search (12/09): the loads show, then Do it.
      const picks = Array.isArray(action.results) ? action.results : [];
      const found = picks.map(pick => findActionLoad(customerOrdersMap, pick))
        .filter(Boolean).filter((item, index, list) => list.findIndex(other => other.customer === item.customer && other.load.id === item.load.id) === index);
      if (!found.length) {
        setMessages(current => [...current, { who: 'tms', text: 'No loads in the TMS matched, so nothing will change.' }]);
        answered(result.reply);
      } else {
        setMessages(current => [...current, { who: 'tms', text: '', loads: found }]);
        waitFor({ action, found, label: describeBulkAction(action, found), logId }, result.reply);
      }
    } else if (action.type === 'create_load') {
      // A new load (12/10): nothing to find, the card says what will be made. The card names the real
      // account ("COOLM" + a van load -> "COOLM 2698845 - VAN"), so a wrong pick is seen before Do it.
      const picked = accountForNewLoad(action.customer, Object.keys(customerOrdersMap || {}), action.newLoad?.equipment);
      const named = picked.account ? { ...action, customer: picked.account } : action;
      waitFor({ action: named, found: null, label: describeAction(named, null), logId }, result.reply);
    } else if (action.type && action.type !== 'none') {
      const found = findActionLoad(customerOrdersMap, action);
      if (!found) {
        const line = `I could not find load ${action.loadId || ''} in the TMS.`;
        setMessages(current => [...current, { who: 'tms', text: line }]);
        answered(line);
      } else if (!needsConfirm(action.type)) {
        say(result.reply);
        onOpenLoad(found.customer, found.load);
      } else {
        waitFor({ action, found, label: describeAction(action, found), logId }, result.reply);
      }
    } else {
      answered(result.reply);
    }
  };

  const cancelPending = (line = 'OK, nothing was changed.') => {
    recordOutcome(pendingRef.current?.logId, 'cancelled');
    setPending(null);
    setCountdown(null);
    setMessages(current => [...current, { who: 'tms', text: line }]);
    answered(line);
  };

  const ask = async question => {
    // Daniel's words fixed (VAT -> DAT, SMB -> SNB, landslide -> Landstar...; src/app/voiceWords.js).
    const text = fixVoiceWords(String(question || '')).trim();
    if (!text || busy) return;
    const startedAt = clock();
    // Daniel 2026-12-10 ("I wanted to just talk and for it to do whatever I needed"): with an action
    // waiting, "yes" / "do it" does it and "no" / "cancel" drops it, the same as the two buttons.
    const answer = pending ? spokenAnswer(text) : '';
    if (answer === 'yes') {
      setMessages(current => [...current, { who: 'me', text }]);
      setDraft('');
      await doItRef.current();
      return;
    }
    if (answer === 'no' || (pending && isHoldOn(text))) {
      setMessages(current => [...current, { who: 'me', text }]);
      setDraft('');
      cancelPending();
      return;
    }
    // "Stop listening" / "that's all": hands-free ends until the next tap on Talk.
    if (handsFreeRef.current && keepListeningRef.current && isStopListening(text)) {
      keepListeningRef.current = false;
      setDraft('');
      setMessages(current => [...current, { who: 'me', text }, { who: 'tms', text: 'OK. Tap 🎤 Talk (or press F2) when you need me.' }]);
      return;
    }
    // Background talk ("yeah", "huh", "sorry", "hola"): nothing is looked up or opened (12/14).
    if (isSmallTalk(text)) {
      setDraft('');
      listenAgain();
      return;
    }
    const history = messages.map(item => ({ who: item.who, text: item.text }));
    // A question asked while a card waits drops the card (nothing is changed).
    if (pending) { recordOutcome(pending.logId, 'cancelled'); setPending(null); setCountdown(null); }
    // ⚡ One clear command or a plain search: understood here at once (instantCommand.js).
    let command = null;
    try { command = instantCommand(customerOrdersMap, text, new Date()); } catch { command = null; }
    if (command) {
      setDraft('');
      setMessages(current => [...current, { who: 'me', text }]);
      if (command.kind === 'action') {
        const label = describeAction(command.action, command.found);
        const logId = recordQuestion({ q: text, how: 'instant', action: command.action.type, ms: clock() - startedAt });
        waitFor({ action: command.action, found: command.found, label, logId });
      } else {
        // A lane names cities: the place finder gives "near" answers, like the AI's searches.
        const search = command.answer.search || {};
        let locate = null;
        if ([...(search.originCities || []), ...(search.destCities || [])].some(Boolean)) {
          try { locate = await loadLocate(); } catch { locate = null; }
        }
        const result = withSearchResults(command.answer, customerOrdersMap, new Date(), { locate });
        recordQuestion({ q: text, how: 'instant', action: 'show_loads', ms: clock() - startedAt });
        showAnswer(result, '');
      }
      return;
    }
    // ⚡ A load number, lane, truck, driver or phone: found here at once, no wait for the AI (12/10).
    let quick = null;
    try { quick = instantFind(customerOrdersMap, text); } catch { quick = null; }
    if (quick) {
      setDraft('');
      recordQuestion({ q: text, how: 'instant', action: quick.open ? 'open_load' : 'show_loads', ms: clock() - startedAt });
      if (quick.open) {
        const { customer, load } = quick.open;
        const line = `Opened #${load.id} ${load.origCity || ''} → ${load.destCity || ''} (${customer}).`;
        setMessages(current => [...current, { who: 'me', text }, { who: 'tms', text: line }]);
        say(line);
        onOpenLoad(customer, load);
      } else {
        const line = `${quick.count} loads match${quick.count > quick.list.length ? `; the first ${quick.list.length}` : ''}. Tap one to open it.`;
        setMessages(current => [...current, { who: 'me', text }, { who: 'tms', text: line }, { who: 'tms', text: '', loads: quick.list }]);
        answered(line);
      }
      return;
    }
    setMessages(current => [...current, { who: 'me', text }]);
    setDraft('');
    setBusy(true);
    try {
      const token = (await supabase?.auth?.getSession?.())?.data?.session?.access_token;
      if (!token) throw new Error('Sign in to the TMS first.');
      // The few load lines this question needs, picked here: the website does not read the loads again.
      let context = null;
      try {
        const recent = history.slice(-4).map(item => String(item?.text || '')).join(' ');
        const { lines, totals, places } = relevantLoads(customerOrdersMap, text, new Date(), 80, recent);
        context = { lines, totals, places };
      } catch { context = null; }
      const response = await fetch(`${siteUrl}/api/assistant`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ question: text, history, name, ...(context ? { context } : {}) })
      });
      let result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || `The assistant answered HTTP ${response.status}.`);
      const { timing = null, clientSearch = false, ...rest } = result;
      result = rest;
      if (clientSearch) {
        // The search runs on this page's own loads; a city in it needs the place finder.
        const search = result.search || {};
        const namesCity = [...(search.originCities || []), ...(search.destCities || [])].some(city => String(city || '').trim());
        const locate = namesCity && ['show_loads', 'change_loads'].includes(result.action?.type) ? await loadLocate() : null;
        result = withSearchResults(result, customerOrdersMap, new Date(), { locate });
      }
      const logId = recordQuestion({ q: text, how: 'ai', action: result.action?.type || 'none', ms: clock() - startedAt, server: timing || {} });
      setBusy(false);
      showAnswer(result, logId);
    } catch (error) {
      const line = `⚠️ ${error.message || 'The assistant could not answer.'}`;
      recordQuestion({ q: text, how: 'ai', action: 'none', ms: clock() - startedAt, outcome: 'failed', error: error.message });
      setMessages(current => [...current, { who: 'tms', text: line }]);
      setBusy(false);
      listenAgain();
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
  // again: the microphone coming back on by itself (hands-free); a problem then ends it quietly.
  const listen = ({ again = false } = {}) => {
    if (!Recognition) {
      if (!again) setMessages(current => [...current, { who: 'tms', text: '⚠️ This browser cannot listen. Tap the box and use the 🎤 on your keyboard instead, then press Ask.' }]);
      return;
    }
    if (listening) {
      if (again) return;
      keepListeningRef.current = false;
      recognitionRef.current?.stop?.();
      return;
    }
    if (!again) keepListeningRef.current = true;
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
      if (problem) {
        keepListeningRef.current = false;
        setMessages(current => [...current, { who: 'tms', text: `⚠️ ${problem}` }]);
      } else if (event?.error === 'no-speech') {
        // Hands-free: silence ends the conversation (the microphone does not stay open all day).
        // While a card waits for his tap the conversation is not over: it goes on after the card.
        if (again) {
          if (!pendingRef.current) {
            keepListeningRef.current = false;
            setMessages(current => [...current, { who: 'tms', text: 'I stopped listening. Tap 🎤 Talk (or press F2) when you need me.' }]);
          }
        } else {
          setMessages(current => [...current, { who: 'tms', text: 'I did not hear anything. Tap 🎤 Talk and speak right away.' }]);
        }
      }
    };
    recognitionRef.current = recognition;
    try {
      recognition.start();
      setListening(true);
    } catch (error) {
      setListening(false);
      keepListeningRef.current = false;
      if (!again) setMessages(current => [...current, { who: 'tms', text: `⚠️ The microphone could not start (${error?.message || error}). Tap the box and use the 🎤 on your keyboard instead.` }]);
    }
  };
  listenRef.current = listen;

  // outcome: 'done' (he tapped or said yes) or 'auto' (the countdown ran out).
  const doIt = async (outcome = 'done') => {
    if (!pending) return;
    const { action, found, logId } = pending;
    setPending(null);
    setCountdown(null);
    const finish = error => {
      const line = error ? `⚠️ ${error}` : `✅ Done: ${pending.label}.`;
      recordOutcome(logId, error ? 'failed' : outcome, error || '');
      setMessages(current => [...current, { who: 'tms', text: line }]);
      answered(error ? `That did not work. ${error}` : 'Done.');
    };
    // Post, unpost, cancel and book run through the TMS's own buttons' code (App.jsx).
    if (APP_ACTIONS.has(action.type)) {
      setBusy(true);
      let error = '';
      try { error = await onAction(action, found); } catch (caught) { error = caught?.message || 'It did not work.'; }
      setBusy(false);
      finish(error);
      return;
    }
    if (action.type === 'text_driver') {
      const link = smsLink(found.load.driverPhone, action.note);
      if (!link) { setMessages(current => [...current, { who: 'tms', text: 'That load has no driver phone.' }]); return; }
      recordOutcome(logId, outcome);
      window.location.href = link;
      return;
    }
    const error = onApply(action);
    finish(error);
    // The changed load opens (the panel closes), except in a hands-free conversation, which goes on.
    if (!error && !(handsFreeRef.current && keepListeningRef.current)) onOpenLoad(found.customer, found.load);
  };

  const doItRef = useRef(doIt);
  doItRef.current = doIt;

  // ⏳ The countdown of a small change: at zero it goes through by itself.
  useEffect(() => {
    if (countdown === null || !pending?.auto) return undefined;
    if (countdown <= 0) { void doItRef.current('auto'); return undefined; }
    const timer = setTimeout(() => setCountdown(current => (current === null ? null : current - 1)), 1000);
    return () => clearTimeout(timer);
  }, [countdown, pending]);

  // F2 starts and stops listening while the panel is open (App.jsx opens the panel on F2).
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onKey = event => {
      if (event.key !== 'F2') return;
      event.preventDefault();
      listenRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // Opened with F2, or hands-free is on: listening starts by itself.
  useEffect(() => {
    if (!(autoListen || handsFreeRef.current) || !Recognition) return undefined;
    // A moment later, so a page that draws twice while starting (development) listens only once.
    const timer = setTimeout(() => { if (mountedRef.current) listenRef.current(); }, 200);
    return () => clearTimeout(timer);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleSpeak = () => {
    const next = !speak;
    setSpeak(next);
    try { localStorage.setItem('assistant_speak', next ? '1' : '0'); } catch { /* fine */ }
  };
  const toggleHandsFree = () => {
    const next = !handsFree;
    setHandsFree(next);
    if (!next) keepListeningRef.current = false;
    try { localStorage.setItem('assistant_handsfree', next ? '1' : '0'); } catch { /* fine */ }
  };

  const big = { minHeight: 44 };
  return (
    <div className="fixed inset-0 z-[60] bg-black/60 flex items-end md:items-center justify-center" role="dialog" aria-label="Talk to the TMS">
      <div className="bg-[#0b132b] border border-[#1c2541] w-full md:max-w-xl md:rounded-xl rounded-t-xl flex flex-col" style={{ maxHeight: '90vh' }}>
        <div className="flex items-center gap-2 px-3 py-2 border-b border-[#1c2541]">
          <h2 className="text-white font-bold flex-1">🎤 Talk to the TMS</h2>
          <button type="button" onClick={toggleHandsFree} className={`rounded-lg px-3 text-white text-sm ${handsFree ? 'bg-emerald-700' : 'bg-slate-700'}`} style={{ minHeight: 38 }}
            aria-pressed={handsFree} title="The microphone turns back on by itself after each answer. Say “stop listening” to end.">{handsFree ? '🔁 Hands-free on' : '🔁 Hands-free off'}</button>
          <button type="button" onClick={toggleSpeak} className="rounded-lg px-3 bg-slate-700 text-white text-sm" style={{ minHeight: 38 }}
            aria-pressed={speak} title="Read answers out loud">{speak ? '🔊 Voice on' : '🔈 Voice off'}</button>
          <button type="button" onClick={onClose} className="rounded-lg px-3 bg-slate-700 text-white text-sm" style={{ minHeight: 38 }}>✕ Close</button>
        </div>
        <div className="flex-1 overflow-y-auto px-3 py-2 space-y-2 text-sm">
          {!messages.length && (
            <p className="text-gray-400">Search or tell it what to do: “What’s open going to Texas?”, “Post 2274611”, “Take 2274611 off Landstar”, “Set 2274611 to 2500”, “2274611 was booked by another company, cancel it”, “Book 2274611 with Mike, truck 42, at 2900.” Big changes wait for your ✅ tap; a rate, a note or posting one load goes through after {AUTO_SECONDS} seconds unless you say “no”. Press F2 to talk.</p>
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
              <div className="font-semibold mb-2">{pending.label}?{pending.auto && countdown !== null ? ` Doing it in ${Math.max(0, countdown)}…` : ''}</div>
              <div className="flex gap-2">
                <button type="button" onClick={() => doIt('done')} className="flex-1 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-semibold" style={big}>{pending.auto ? '✅ Do it now' : '✅ Do it'}</button>
                <button type="button" onClick={() => cancelPending()} className="flex-1 rounded-lg bg-slate-700 hover:bg-slate-600 text-white" style={big}>{pending.auto ? '✋ Stop' : 'Cancel'}</button>
              </div>
            </div>
          )}
          <div ref={endRef} />
        </div>
        <form className="flex gap-2 p-3 border-t border-[#1c2541]" onSubmit={event => { event.preventDefault(); ask(draft); }}>
          {(
            <button type="button" onClick={() => listen()} className={`rounded-lg px-4 text-white font-semibold ${listening ? 'bg-red-700' : 'bg-violet-700 hover:bg-violet-600'}`} style={big}
              aria-pressed={listening} title="Start or stop listening (F2)">{listening ? '⏹ Stop' : '🎤 Talk'}</button>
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
