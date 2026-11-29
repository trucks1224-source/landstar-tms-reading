// Quiet updates for the website (Daniel 2026-11-29): an old phone tab used to stop him with
// "The TMS was just updated..." and an OK button. Now the TMS checks for a new version every few
// minutes and reloads by itself when he isn't using it (or comes back to the tab); if an old tab
// still asks for a deleted file, it reloads without the popup and shows a short note after.

const CHECK_MS = 3 * 60 * 1000;
const IDLE_MS = 2 * 60 * 1000;
const NOTE_KEY = 'tms_updatedNote';
const RELOAD_KEY = 'tms_reloadedForUpdateAt';

// The built page's main code file, e.g. "/assets/index-AbC123.js" ('' when there is none).
export function entryScriptOf(html) {
  const found = String(html || '').match(/<script[^>]*type="module"[^>]*src="([^"]*\/assets\/[^"]+\.js)"/i)
    || String(html || '').match(/<script[^>]*src="([^"]*\/assets\/[^"]+\.js)"[^>]*type="module"/i);
  return found ? found[1] : '';
}

// Reload only when nothing would be lost: not typing, no recent taps, no big window open.
export function safeToReload({ idleFor, typing, visible }) {
  return !typing && (!visible || idleFor >= IDLE_MS);
}

const storage = {
  get: key => { try { return sessionStorage.getItem(key); } catch { return null; } },
  set: (key, value) => { try { sessionStorage.setItem(key, value); } catch { /* storage blocked */ } },
  remove: key => { try { sessionStorage.removeItem(key); } catch { /* storage blocked */ } }
};

function reloadForUpdate(note) {
  storage.set(NOTE_KEY, note);
  window.location.reload();
}

function showNote(text) {
  const note = document.createElement('div');
  note.textContent = text;
  note.setAttribute('role', 'status');
  note.style.cssText = 'position:fixed;left:50%;bottom:96px;transform:translateX(-50%);z-index:9999;'
    + 'background:#0f766e;color:#fff;font:600 15px Inter,system-ui,sans-serif;padding:10px 16px;'
    + 'border-radius:10px;box-shadow:0 6px 20px rgba(0,0,0,.4);max-width:calc(100vw - 32px);text-align:center';
  document.body.appendChild(note);
  setTimeout(() => note.remove(), 6000);
}

function isTyping() {
  const el = document.activeElement;
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (!/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return false;
  return el.tagName === 'SELECT' || String(el.value || '').trim() !== '';
}

export function startQuietUpdates() {
  if (typeof window === 'undefined') return;
  const note = storage.get(NOTE_KEY);
  if (note) {
    storage.remove(NOTE_KEY);
    window.addEventListener('load', () => showNote(note), { once: true });
    if (document.readyState === 'complete') showNote(note);
  }

  // An old tab asking for a deleted code file: reload once, no popup.
  window.addEventListener('vite:preloadError', event => {
    const last = Number(storage.get(RELOAD_KEY)) || 0;
    if (Date.now() - last < 60 * 1000) return; // already reloaded just now: let the error show
    event.preventDefault?.();
    storage.set(RELOAD_KEY, String(Date.now()));
    reloadForUpdate('The TMS updated. Tap that again.');
  });

  // The PC's own TMS (127.0.0.1) updates itself live; only the website checks.
  if (['127.0.0.1', 'localhost'].includes(window.location.hostname)) return;
  const current = entryScriptOf(document.documentElement.outerHTML);
  if (!current) return;

  let lastUse = Date.now();
  ['pointerdown', 'keydown', 'touchstart', 'wheel'].forEach(name => window.addEventListener(name, () => { lastUse = Date.now(); }, { passive: true, capture: true }));
  let newVersion = false;

  const check = async () => {
    if (!newVersion) {
      try {
        const res = await fetch(`/?v=${Date.now()}`, { cache: 'no-store' });
        const latest = res.ok ? entryScriptOf(await res.text()) : '';
        newVersion = Boolean(latest && latest !== current);
      } catch { return; }
    }
    if (newVersion && safeToReload({ idleFor: Date.now() - lastUse, typing: isTyping(), visible: document.visibilityState === 'visible' })) {
      reloadForUpdate('The TMS updated to the newest version.');
    }
  };
  setInterval(check, CHECK_MS);
  // Coming back to the tab (phone unlocked, app reopened) is the best moment to update.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { lastUse = 0; check().finally(() => { lastUse = Date.now(); }); }
  });
}
