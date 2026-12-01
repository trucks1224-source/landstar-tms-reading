// A Landstar login of its own for read-only board checks (Daniel 2026-11-30: checks borrowed the
// bots' logins, which signed the bots out). Opens bot/browser-profile-checks on Landstar's board;
// Daniel signs in once in that window and the login is kept there. Closes by itself once signed in.
//   node checks-login.js
const path = require('path');
const { chromium } = require('playwright');

const PROFILE = path.join(__dirname, 'browser-profile-checks');
const BOARD_URL = 'https://www.landstaronline.com/Loads/Load/SearchResults';

(async () => {
  const context = await chromium.launchPersistentContext(PROFILE, { headless: false, viewport: null, args: ['--window-size=1200,800'] });
  const page = context.pages()[0] || await context.newPage();
  await page.goto(BOARD_URL, { waitUntil: 'domcontentloaded' }).catch(() => {});
  console.log('Sign in to Landstar in the window that opened (only this once). It closes by itself when done.');
  const deadline = Date.now() + 20 * 60 * 1000;
  let callbackSince = 0;
  let lastBoardTry = 0;
  while (Date.now() < deadline) {
    if (context.pages().length === 0) { console.log('The window was closed before signing in.'); process.exit(1); }
    const url = page.url();
    // The same sign-in hiccups the bots handle (rate-check.js openBoard): "not authorized" or a
    // "Logging you in" page that never finishes -> open the portal home again.
    const onCallback = /portal\.landstaronline\.com\/signin-callback/i.test(url);
    callbackSince = onCallback ? (callbackSince || Date.now()) : 0;
    if (/portal\.landstaronline\.com\/unauthorized/i.test(url) || (onCallback && Date.now() - callbackSince > 20000)) {
      callbackSince = 0;
      await page.goto('https://portal.landstaronline.com/agent', { waitUntil: 'domcontentloaded' }).catch(() => {});
    } else if (/portal\.landstaronline\.com\/agent/i.test(url) || (!/login|signin|oauth|authorize/i.test(url) && Date.now() - lastBoardTry > 30000)) {
      lastBoardTry = Date.now();
      await page.goto(BOARD_URL, { waitUntil: 'domcontentloaded' }).catch(() => {});
    }
    console.log(`  at ${page.url().slice(0, 90)}`);
    if (/www\.landstaronline\.com\/Loads/i.test(page.url())) {
      // On the load board site and not sent back to a sign-in page = signed in (the results page
      // itself only fills in after a search).
      const ok = !/login|signin|oauth|authorize/i.test(page.url());
      if (ok) {
        console.log('Signed in. The board-check login is saved.');
        await page.waitForTimeout(3000);
        await context.close();
        process.exit(0);
      }
    }
    await page.waitForTimeout(3000);
  }
  console.log('Not signed in within 20 minutes.');
  await context.close();
  process.exit(1);
})().catch(error => { console.error(error.message); process.exit(1); });
