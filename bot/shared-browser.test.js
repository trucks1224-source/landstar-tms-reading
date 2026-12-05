// Real Chrome, headless: two bots share one browser and never touch each other's tabs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'shared-chrome-'));
Object.assign(process.env, {
  SHARED_CHROME_PORT: String(47700 + Math.floor(Math.random() * 200)), SHARED_CHROME_HEADLESS: '1', SHARED_CHROME_KEEP: '1',
  SHARED_CHROME_PROFILE: path.join(scratch, 'profile'), SHARED_CHROME_LOCK: path.join(scratch, 'lock')
});
const { launchBotContext, sharedChromeOn } = require('./shared-browser');
let chromium;
try { ({ chromium } = require('playwright')); } catch { /* no Playwright here */ }

test('test mode is off unless bot/shared-chrome.txt exists', () => {
  assert.equal(sharedChromeOn(path.join(scratch, 'shared-chrome.txt')), false);
  fs.writeFileSync(path.join(scratch, 'shared-chrome.txt'), '');
  assert.equal(sharedChromeOn(path.join(scratch, 'shared-chrome.txt')), true);
});

test('two bots share one Chrome, each with only its own tabs', { skip: !chromium && 'Playwright is not installed', timeout: 120000 }, async () => {
  const quiet = () => {};
  const removal = await launchBotContext(chromium, 'unused', {}, { on: true, log: quiet });
  const rates = await launchBotContext(chromium, 'unused', {}, { on: true, log: quiet });
  let ratesSawClose = false;
  rates.on('close', () => { ratesSawClose = true; });

  const removalPage = await removal.newPage();
  await removalPage.setContent('<button onclick="window.open(\'about:blank\')">pop</button>');
  const ratesPage = await rates.newPage();
  assert.deepEqual(removal.pages(), [removalPage]);
  assert.deepEqual(rates.pages(), [ratesPage]);

  // A pop-up from the removal bot's tab belongs to the removal bot.
  const [popup] = await Promise.all([removalPage.waitForEvent('popup'), removalPage.click('button')]);
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(removal.pages().includes(popup), true);
  assert.equal(rates.pages().includes(popup), false);

  // What getWorkPage does (close every tab but the first) cannot reach another bot's tab.
  const [, ...extra] = removal.pages();
  for (const page of extra) await page.close();
  assert.equal(ratesPage.isClosed(), false);

  // One bot stopping closes only its tabs; the shared Chrome and the other bot keep going.
  await removal.close();
  assert.equal(removalPage.isClosed(), true);
  assert.equal(ratesPage.isClosed(), false);
  await ratesPage.goto('about:blank');
  assert.equal(ratesSawClose, false);

  // The shared Chrome closing tells the remaining bot, as its own window closing did.
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.SHARED_CHROME_PORT}`);
  await browser.newBrowserCDPSession().then(session => session.send('Browser.close')).catch(() => {});
  for (let i = 0; i < 50 && !ratesSawClose; i++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(ratesSawClose, true);
});
