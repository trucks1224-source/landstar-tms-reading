// One Chrome for the refresh bot, removal bot and rate worker: TEST MODE, off unless turned on
// (Daniel 2026-12-05: each bot's own Chrome costs memory; to be tried on his computer for a day).
//
// Turn on:  create an empty file bot/shared-chrome.txt, then restart the watchdog.
// Turn off: delete that file, then restart the watchdog (each bot opens its own Chrome again;
//           the shared Chrome closes by itself within a minute).
//
// With it on, the first of those bots to start opens a small helper program (this file, run with
// --host), which keeps one Chrome window open with its own Landstar sign-in (bot/browser-profile-
// shared; the bots sign in by themselves as usual). Each bot connects to it and works in its OWN
// tab: a bot only ever sees, uses and closes its own tabs (botView), never another bot's.
// Closing that Chrome window ends all three bots; the watchdog starts them again, as when a bot's
// own window is closed today. The posting bot, helper bot and Chat bot always keep their own Chrome.
// Tested in shared-browser.test.js.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ON_FILE = path.join(__dirname, 'shared-chrome.txt');
const PROFILE_DIR = process.env.SHARED_CHROME_PROFILE || path.join(__dirname, 'browser-profile-shared');
const LOCK_FILE = process.env.SHARED_CHROME_LOCK || path.join(__dirname, 'shared-chrome.lock');
const PORT = Number(process.env.SHARED_CHROME_PORT) || 47620;
const ENDPOINT = `http://127.0.0.1:${PORT}`;

const sharedChromeOn = (file = ON_FILE) => fs.existsSync(file);

async function hostAnswers(fetchImpl = fetch) {
  try {
    const response = await fetchImpl(`${ENDPOINT}/json/version`, { signal: AbortSignal.timeout(2000) });
    return response.ok;
  } catch {
    return false;
  }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Starts the shared Chrome unless it is already open (or another bot is opening it right now).
async function ensureHost(log = console.log) {
  if (await hostAnswers()) return ENDPOINT;
  let lockAge = Infinity;
  try { lockAge = Date.now() - fs.statSync(LOCK_FILE).mtimeMs; } catch { /* no lock */ }
  if (lockAge > 90 * 1000) {
    fs.writeFileSync(LOCK_FILE, String(process.pid));
    log('Opening the shared Chrome for the background bots (test mode, bot/shared-chrome.txt).');
    // On Windows through "start", so the shared Chrome is not this bot's child: ending this one bot
    // (the watchdog does that to a stuck bot, with its child processes) must not close it for all.
    const child = process.platform === 'win32'
      ? spawn('cmd.exe', ['/c', `start "Landstar shared Chrome" /min "${process.execPath}" "${__filename}" --host`], { cwd: __dirname, detached: true, stdio: 'ignore', windowsVerbatimArguments: true })
      : spawn(process.execPath, [__filename, '--host'], { cwd: __dirname, detached: true, stdio: 'ignore', env: process.env });
    child.on('error', () => {});
    child.unref();
  }
  for (let waited = 0; waited < 90 * 1000; waited += 1000) {
    if (await hostAnswers()) return ENDPOINT;
    await sleep(1000);
  }
  throw new Error('The shared Chrome did not open within 90 seconds');
}

// What one bot sees of the shared Chrome: only the tabs it opened itself (and pop-ups from them).
// pages(), newPage() and close() act on those tabs only; close() then just disconnects this bot.
// on('close') fires when the shared Chrome goes away, as a bot's own window closing did.
function botView(context, browser) {
  const own = new Set();
  const closeHandlers = [];
  const adopt = page => { own.add(page); page.once('close', () => own.delete(page)); return page; };
  context.on('page', async page => {
    try {
      const opener = await page.opener();
      if (opener && own.has(opener)) adopt(page);
    } catch { /* not ours */ }
  });
  let closed = false;
  const fireClose = () => { if (closed) return; closed = true; closeHandlers.splice(0).forEach(handler => { try { handler(); } catch { /* keep going */ } }); };
  browser.on('disconnected', fireClose);
  const view = new Proxy(context, {
    get(target, prop) {
      if (prop === 'pages') return () => [...own].filter(page => !page.isClosed());
      if (prop === 'newPage') return async () => adopt(await target.newPage());
      if (prop === 'close') {
        return async () => {
          for (const page of [...own]) await page.close().catch(() => {});
          fireClose();
          await browser.close().catch(() => {}); // connected, not launched: this only disconnects
        };
      }
      if (prop === 'on' || prop === 'once') {
        return (event, handler) => {
          if (event === 'close') { closeHandlers.push(handler); return view; }
          target[prop](event, handler);
          return view;
        };
      }
      const value = Reflect.get(target, prop);
      return typeof value === 'function' ? value.bind(target) : value;
    }
  });
  return view;
}

// Used by refresh-bot.js, removal.js and rates.js in place of chromium.launchPersistentContext.
async function launchBotContext(chromium, profileDir, options, { log = console.log, on = sharedChromeOn() } = {}) {
  if (!on) return chromium.launchPersistentContext(profileDir, options);
  const browser = await chromium.connectOverCDP(await ensureHost(log));
  const [context] = browser.contexts();
  if (!context) throw new Error('The shared Chrome has no window');
  return botView(context, browser);
}

// The helper program: keeps the shared Chrome open; closes it once test mode is turned off.
async function runHost() {
  const { chromium } = require('playwright');
  const { lightBrowserArgs } = require('./light-browser');
  const context = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: process.env.SHARED_CHROME_HEADLESS === '1',
    viewport: null,
    args: [`--remote-debugging-port=${PORT}`, '--start-maximized', ...lightBrowserArgs()]
  });
  try { fs.unlinkSync(LOCK_FILE); } catch { /* fine */ }
  const timer = setInterval(() => {
    if (!sharedChromeOn() && process.env.SHARED_CHROME_KEEP !== '1') void context.close().catch(() => {});
  }, 60 * 1000);
  await new Promise(resolve => context.on('close', resolve));
  clearInterval(timer);
  process.exit(0);
}

if (require.main === module && process.argv.includes('--host')) {
  runHost().catch(error => { console.error(`Shared Chrome failed: ${error.message}`); process.exit(1); });
}

module.exports = { sharedChromeOn, launchBotContext, botView, ensureHost, ON_FILE, PORT };
