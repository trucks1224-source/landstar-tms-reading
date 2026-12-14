// The TMS times itself (Daniel 2026-12-10: "How can you make my TMS faster and more efficient").
// Nobody can watch his screen, so the TMS keeps a small record of what was slow and saves it to his
// own row in the database (app_data 'landstar_speedLog'), where it can be read later:
//   - how long the TMS took to open;
//   - every click or key press that took over SLOW_CLICK_MS to show its result, with the button;
//   - every freeze of the screen over FREEZE_MS, with what the TMS was doing then;
//   - how long the TMS's own steps take (saving, switching customers).
// Seven days are kept, with only the slowest items of each day. It records button names and times,
// never what is typed and nothing about the loads. Tested in speedLog.test.js.

export const SPEED_LOG_KEY = 'landstar_speedLog';
export const SLOW_CLICK_MS = 300;
export const FREEZE_MS = 300;
export const SLOW_STEP_MS = 200;
export const KEEP_DAYS = 7;
export const WORST_KEPT = 40;
const FLUSH_EVERY_MS = 5 * 60 * 1000;

const pad = value => String(value).padStart(2, '0');
// The local day of a time, "2026-12-10".
export function dayKey(ms) {
  const date = new Date(ms);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function emptyDay(day) {
  return { day, opens: [], steps: {}, slowClicks: { n: 0, worst: [] }, freezes: { n: 0, total: 0, max: 0, worst: [] }, info: {} };
}

const round = ms => Math.round(Number(ms) || 0);

// Keeps the `max` slowest items (by ms), slowest first.
export function addWorst(list, item, max = WORST_KEPT) {
  const next = [...(Array.isArray(list) ? list : []), item].sort((a, b) => b.ms - a.ms);
  return next.slice(0, max);
}

// One of the TMS's own steps (save, switch customer): how many, total time, the longest, how many slow.
export function addStep(day, name, ms) {
  const step = day.steps[name] || { n: 0, total: 0, max: 0, slow: 0 };
  const took = round(ms);
  day.steps[name] = { n: step.n + 1, total: step.total + took, max: Math.max(step.max, took), slow: step.slow + (took >= SLOW_STEP_MS ? 1 : 0) };
  return day;
}

// A click or key press that took `ms` to show its result. Faster ones are not recorded.
export function addSlowClick(day, { at, ms, what }) {
  const took = round(ms);
  if (took < SLOW_CLICK_MS) return day;
  day.slowClicks = { n: day.slowClicks.n + 1, worst: addWorst(day.slowClicks.worst, { at, ms: took, what: String(what || '').slice(0, 60) }) };
  return day;
}

// The screen did not respond for `ms`. Shorter ones are not recorded.
export function addFreeze(day, { at, ms, during = '' }) {
  const took = round(ms);
  if (took < FREEZE_MS) return day;
  const freezes = day.freezes;
  day.freezes = { n: freezes.n + 1, total: freezes.total + took, max: Math.max(freezes.max, took), worst: addWorst(freezes.worst, { at, ms: took, during: String(during || '').slice(0, 40) }, 20) };
  return day;
}

export function addOpen(day, { at, ms }) {
  day.opens = [...day.opens, { at, ms: round(ms) }].slice(-20);
  return day;
}

// Two records of the same day (what was saved before, and this visit) as one.
export function mergeDay(saved, mine) {
  if (!saved) return mine;
  if (!mine) return saved;
  const steps = { ...(saved.steps || {}) };
  for (const [name, step] of Object.entries(mine.steps || {})) {
    const old = steps[name] || { n: 0, total: 0, max: 0, slow: 0 };
    steps[name] = { n: old.n + step.n, total: old.total + step.total, max: Math.max(old.max, step.max), slow: old.slow + step.slow };
  }
  const worst = (a, b, max) => [...(a || []), ...(b || [])].sort((x, y) => y.ms - x.ms).slice(0, max);
  const savedFreezes = saved.freezes || { n: 0, total: 0, max: 0, worst: [] };
  const savedClicks = saved.slowClicks || { n: 0, worst: [] };
  return {
    day: mine.day,
    opens: [...(saved.opens || []), ...(mine.opens || [])].slice(-20),
    steps,
    slowClicks: { n: savedClicks.n + mine.slowClicks.n, worst: worst(savedClicks.worst, mine.slowClicks.worst, WORST_KEPT) },
    freezes: {
      n: savedFreezes.n + mine.freezes.n, total: savedFreezes.total + mine.freezes.total,
      max: Math.max(savedFreezes.max, mine.freezes.max), worst: worst(savedFreezes.worst, mine.freezes.worst, 20)
    },
    info: { ...(saved.info || {}), ...(mine.info || {}) }
  };
}

// The saved log with this visit's days added; only the last KEEP_DAYS days stay.
export function mergeLog(saved, sessionDays) {
  const days = new Map();
  for (const day of Array.isArray(saved?.days) ? saved.days : []) if (day?.day) days.set(day.day, day);
  for (const day of sessionDays || []) days.set(day.day, mergeDay(days.get(day.day), day));
  return { v: 1, days: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)).slice(-KEEP_DAYS) };
}

// A short name for what was clicked: the button's own label, never what is typed in a box.
export function describeTarget(target) {
  try {
    const element = target?.closest?.('button, a, [role="button"], input, select, textarea, label, summary') || target;
    if (!element || !element.tagName) return '';
    const tag = String(element.tagName).toLowerCase();
    const attribute = name => String(element.getAttribute?.(name) || '').trim();
    const typed = ['input', 'textarea', 'select'].includes(tag);
    const label = attribute('aria-label') || attribute('title') || (typed ? attribute('placeholder') || attribute('name') || attribute('id') : String(element.innerText || element.textContent || '').trim());
    return `${tag}: ${label.replace(/\s+/g, ' ').slice(0, 44)}`.trim();
  } catch {
    return '';
  }
}

// ---------- this visit ----------
const session = { days: new Map(), dirty: false, lastStep: { name: '', at: 0 } };
const clock = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());
function today(now = Date.now()) {
  const key = dayKey(now);
  if (!session.days.has(key)) session.days.set(key, emptyDay(key));
  return session.days.get(key);
}

// A finished step of the TMS's own (name, how long it took).
export function speedStep(name, ms) {
  try {
    addStep(today(), name, ms);
    session.lastStep = { name, at: clock() };
    session.dirty = true;
  } catch { /* the speed log never gets in the way */ }
}

// const done = speedTimer('save'); ... done();
export function speedTimer(name) {
  const startedAt = clock();
  session.lastStep = { name, at: startedAt };
  return () => speedStep(name, clock() - startedAt);
}

// From now until the screen has drawn the result (switching customers, opening a page).
// Not timed while the TMS tab is in the background: the browser draws nothing there, so the wait until the
// tab came back was counted as the step (12/14: a customer switch made by an import "took" 261 seconds,
// and the day's average said 15 seconds, while a switch really takes about a tenth of a second).
const tabHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
export function speedUntilDrawn(name) {
  const startedAt = clock();
  session.lastStep = { name, at: startedAt };
  if (typeof requestAnimationFrame !== 'function' || tabHidden()) return;
  let wasHidden = false;
  const onHide = () => { if (tabHidden()) wasHidden = true; };
  if (typeof document !== 'undefined') document.addEventListener?.('visibilitychange', onHide);
  requestAnimationFrame(() => setTimeout(() => {
    if (typeof document !== 'undefined') document.removeEventListener?.('visibilitychange', onHide);
    if (!wasHidden && !tabHidden()) speedStep(name, clock() - startedAt);
  }, 0));
}

// The TMS has its loads on screen: `ms` since the page started loading.
export function speedOpened(ms) {
  try {
    addOpen(today(), { at: Date.now(), ms });
    session.dirty = true;
  } catch { /* never in the way */ }
}

// Facts that help read the log (how many loads, memory in use).
export function speedInfo(patch) {
  try {
    const day = today();
    const next = { ...day.info, ...patch };
    if (JSON.stringify(next) === JSON.stringify(day.info)) return;
    day.info = next;
    session.dirty = true;
  } catch { /* never in the way */ }
}

export function sessionDays() {
  return [...session.days.values()];
}

// Starts watching for slow clicks and freezes and saves the log every few minutes. Returns stop().
export function startSpeedLog({ supabase, userId, key = SPEED_LOG_KEY } = {}) {
  if (typeof window === 'undefined' || typeof PerformanceObserver !== 'function') return () => {};
  const observers = [];
  const supported = PerformanceObserver.supportedEntryTypes || [];
  const seen = new Set();
  if (supported.includes('event')) {
    try {
      const observer = new PerformanceObserver(list => {
        // One click is several events (pointer down, up, click): one record, with the longest.
        const byInteraction = new Map();
        for (const entry of list.getEntries()) {
          if (!entry.interactionId || seen.has(entry.interactionId)) continue;
          const best = byInteraction.get(entry.interactionId);
          if (!best || entry.duration > best.duration) byInteraction.set(entry.interactionId, entry);
        }
        for (const [id, entry] of byInteraction) {
          seen.add(id);
          if (seen.size > 400) seen.delete(seen.values().next().value);
          if (entry.duration < SLOW_CLICK_MS) continue;
          const kind = /^key/.test(entry.name) ? 'key' : 'click';
          addSlowClick(today(), { at: Date.now(), ms: entry.duration, what: `${kind} ${describeTarget(entry.target)}`.trim() });
          session.dirty = true;
        }
      });
      observer.observe({ type: 'event', buffered: true, durationThreshold: 200 });
      observers.push(observer);
    } catch { /* this browser does not time clicks */ }
  }
  if (supported.includes('longtask')) {
    try {
      const observer = new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          if (entry.duration < FREEZE_MS) continue;
          // What the TMS was doing: its last own step, when that started just before or during the freeze.
          const { name, at } = session.lastStep;
          const during = name && at >= entry.startTime - 500 && at <= entry.startTime + entry.duration + 500 ? name : '';
          addFreeze(today(), { at: Date.now(), ms: entry.duration, during });
          session.dirty = true;
        }
      });
      observer.observe({ type: 'longtask', buffered: true });
      observers.push(observer);
    } catch { /* this browser does not report freezes */ }
  }

  // What was saved before this visit; this visit's days are added to it at every save.
  let saved = null;
  let loaded = false;
  let saving = false;
  const canSave = Boolean(supabase?.from && userId);
  const load = async () => {
    if (!canSave) return;
    try {
      const { data } = await supabase.from('app_data').select('value').eq('user_id', userId).eq('key', key).maybeSingle();
      saved = typeof data?.value === 'string' ? JSON.parse(data.value) : data?.value || null;
    } catch { saved = null; }
    loaded = true;
  };
  const flush = async () => {
    if (!canSave || !loaded || saving || !session.dirty) return;
    saving = true;
    session.dirty = false;
    try {
      const memory = typeof performance !== 'undefined' && performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : 0;
      // Saved values the browser could not keep (its storage is full): they live in memory only.
      const inMemory = window.__landstarStorageOverlay ? [...window.__landstarStorageOverlay.keys()] : [];
      speedInfo({ ...(memory ? { heapMb: memory } : {}), storageInMemory: inMemory, cores: navigator.hardwareConcurrency || 0, page: window.location.hostname });
      session.dirty = false;
      const log = mergeLog(saved, sessionDays());
      const { error } = await supabase.from('app_data').upsert([{ user_id: userId, key, value: JSON.stringify(log), updated_at: new Date().toISOString() }], { onConflict: 'user_id,key' });
      if (error) session.dirty = true;
    } catch {
      session.dirty = true;
    } finally {
      saving = false;
    }
  };
  void load();
  const timer = setInterval(() => { void flush(); }, FLUSH_EVERY_MS);
  const first = setTimeout(() => { void flush(); }, 60 * 1000);
  const onHide = () => { if (document.visibilityState === 'hidden') void flush(); };
  document.addEventListener('visibilitychange', onHide);
  return () => {
    observers.forEach(observer => { try { observer.disconnect(); } catch { /* gone */ } });
    clearInterval(timer);
    clearTimeout(first);
    document.removeEventListener('visibilitychange', onHide);
  };
}
