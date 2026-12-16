// Only the running bot writes bot/logs (tests load this file too).
if (require.main === module) require('./file-log')('chatbot');
// Google Chat bot: watches Daniel's Google Chat groups in its own browser window (one tab
// per chat) and saves every new list screenshot into bot/chat-inbox:
//   - the Para group (Heather, Olga, Ashley, Edgar)   kind "para"
//   - the RXO chat called LANDJA.18                     kind "rxo"
// The TMS picks each one up and asks which account it is for, like a Ctrl+V paste (RXO
// pictures offer the RXO accounts, Para pictures the Para accounts and NTG cards).
//
// Google's Chat API does not work for a personal Gmail account, so this reads the Chat web
// page. It only READS: it never types, posts or reacts in a chat.
//
// OFF until bot/chat-bot-config.json has "enabled": true and each chat's address (open the
// chat in Chrome and copy the address bar, e.g. https://chat.google.com/room/XXXXXXXX).
// Daniel 2026-11-27: built now, turned on once the new laptop arrives (this PC is short on memory).
//
// The first time it opens a chat it only remembers the pictures already there (old lists
// are never imported); after that every new picture goes to the TMS.
//
//   node chat-bot.js        (or "Start Chat Bot.bat"; the watchdog keeps it running once enabled)
const path = require('path');
const {
  readChatConfig, writeChatStatus, readSeen, writeSeen, addToInbox, spreadsheetExtension, INBOX_DIR, SEND_ONLY_KINDS
} = require('./chat-inbox');

const PROFILE_DIR = path.join(__dirname, 'browser-profile-chat');
const CHECK_MS = 20 * 1000;
const RELOAD_MS = 10 * 60 * 1000;
// List screenshots are big; avatars, emoji and link previews are small.
const MIN_WIDTH = 300;
const MIN_HEIGHT = 150;

const log = message => console.log(`[${new Date().toLocaleTimeString()}] ${message}`);

// 🧯 Stuck guard (Daniel 2026-12-14, "Fix the chat bot stall": at 6:03 PM the bot froze in one step of a check
// and stayed frozen 11 minutes; the watchdog saw it but never starts a second copy of a running bot, so
// nothing happened until an update restarted it). Every step of a check says where it is (step). When no step
// has been reached for STUCK_MS the bot writes where it froze and closes, and the watchdog starts it again
// within a minute. Nothing is lost: offers wait in their files, and lists are read again on the next check.
const STUCK_MS = 5 * 60 * 1000;
const progress = { at: Date.now(), stage: 'starting' };
function step(stage, now = Date.now()) { progress.at = now; progress.stage = String(stage || ''); }
// '' while things move; the step it froze in once STUCK_MS passed.
function stuckAt(now = Date.now(), state = progress, limit = STUCK_MS) { return now - state.at > limit ? state.stage || 'an unknown step' : ''; }
function startStuckGuard({ exit = code => process.exit(code), every = 15000 } = {}) {
  step('starting the checks');
  return setInterval(() => {
    const stage = stuckAt();
    if (!stage) return;
    const minutes = Math.round((Date.now() - progress.at) / 60000);
    log(`Stuck for ${minutes} minutes at: ${stage}. Closing so the watchdog starts the Chat bot again.`);
    try { writeChatStatus('blocked', `Stuck at: ${stage}. Restarting.`); } catch { /* closing anyway */ }
    exit(1);
  }, every);
}

// Which of the pictures on the page are list screenshots, and the key that identifies each.
// candidates = [{ src, width, height, sender, postedAt }] from the page.
function pickListImages(candidates) {
  const picked = new Map();
  for (const item of candidates || []) {
    const src = String(item?.src || '');
    if (!/^https:\/\//.test(src)) continue;
    if (!(item.width >= MIN_WIDTH && item.height >= MIN_HEIGHT)) continue;
    const key = imageKey(src);
    if (!picked.has(key)) picked.set(key, { ...item, key });
  }
  return [...picked.values()];
}

// The same attachment is shown at different sizes: strip the size part of its address.
function imageKey(src) {
  return String(src)
    .replace(/=[swh]\d+[^/?#&]*$/i, '')
    .replace(/([?&])(sz|w|h)=[^&]*/gi, '$1')
    .replace(/[?&]+$/, '');
}

// The full-size picture's address (Google image addresses take a size at the end).
function fullSizeUrl(src) {
  const text = String(src);
  if (/googleusercontent\.com\//i.test(text)) return `${text.replace(/=[swh]\d+[^/?#&]*$/i, '')}=s0`;
  return text.replace(/([?&]sz=)[^&]*/i, '$1s0');
}

// Spreadsheet attachments on the page: [{ fileName, href, sender, postedAt }] -> the ones to
// save, each with a key (the same file posted again later is a new attachment, a new key).
function pickSpreadsheets(candidates) {
  const picked = new Map();
  for (const item of candidates || []) {
    const fileName = String(item?.fileName || '').trim();
    const href = String(item?.href || '');
    // Gmail's Chat shows a file as a button with no link (opened by clicking): usable too.
    const clickable = Number.isInteger(item?.chipIndex);
    if (!spreadsheetExtension(fileName) || (!/^https:\/\//.test(href) && !clickable)) continue;
    const key = href ? `file|${fileName}|${attachmentId(href)}` : `file|${fileName}|${item.postedAt || ''}`;
    if (!picked.has(key)) picked.set(key, { ...item, fileName, href, key });
  }
  return [...picked.values()];
}

// What identifies one attachment in its link (Drive file id, or the link without its
// sign-in and size parts).
function attachmentId(href) {
  const drive = String(href).match(/\/(?:spreadsheets\/)?d\/([A-Za-z0-9_-]{20,})/) || String(href).match(/[?&]id=([A-Za-z0-9_-]{20,})/);
  if (drive) return drive[1];
  return String(href).replace(/([?&])(auth\w*|sz|authuser|token)=[^&]*/gi, '$1').replace(/[?&]+$/, '');
}

// Where to download a spreadsheet: a Google Sheet as Excel, a Drive file as the file itself,
// any other attachment link as it is.
function spreadsheetDownloadUrl(href) {
  const text = String(href);
  const sheet = text.match(/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]+)/);
  if (sheet) return `https://docs.google.com/spreadsheets/d/${sheet[1]}/export?format=xlsx`;
  const file = text.match(/drive\.google\.com\/(?:file\/d\/|open\?id=)([A-Za-z0-9_-]+)/);
  if (file) return `https://drive.google.com/uc?export=download&id=${file[1]}`;
  return text;
}

// The list's label: the short message posted just before the file ("big list", "fbs",
// "reefer"). RXO's files are all named "allLoadsSearch_Export - <date>.xlsx", so the label
// is what tells the lists apart (Daniel 2026-11-27). texts = the chat's text pieces from the
// top down to the file. Skips times, file names and Chat's own words.
function pickListLabel(texts) {
  const skip = /^(\d{1,2}:\d{2}\s*(am|pm)?|now|yesterday|today|edited|\d+\s*(min|mins|hr|hrs)|reply|thread|view|download|open|history is on|only visible to you|you|sent|sending|failed to send)$/i;
  for (let index = (texts || []).length - 1; index >= 0; index -= 1) {
    const text = String(texts[index] || '').replace(/\s+/g, ' ').trim();
    // Only punctuation (a lone "," between messages) is not a name; "$$" is.
    if (!/[A-Za-z0-9$]/.test(text)) continue;
    if (!text || text.length > 60 || skip.test(text) || /\.(xlsx|xls|csv)\b|…$/i.test(text)) continue;
    return text;
  }
  return '';
}

// Reads every spreadsheet attachment in the chat (file name from the chip's label or text),
// with the chat text that came before it (for its list label).
async function readPageFiles(page) {
  const found = [];
  for (const frame of page.frames()) {
    const files = await frame.evaluate(() => {
      const nameOf = element => [element.getAttribute('aria-label'), element.getAttribute('title'), element.getAttribute('download'), element.innerText]
        .map(text => String(text || '').match(/[^\s"'\\/:*?<>|]+(?:[ ._-][^\s"'\\/:*?<>|]+)*\.(xlsx|xls|csv)\b/i)?.[0])
        .find(Boolean) || '';
      // Walk the page top to bottom: text pieces since the last file, then each file. A file is
      // a link, or (Gmail's Chat, 2026-11-27) a button titled with the file name:
      //   <div role="button" title="allLoadsSearch_Export - 2026-11-27T103054.245.xlsx">
      const results = [];
      let texts = [];
      let chipIndex = 0;
      const isFileButton = node => node.getAttribute('role') === 'button' && /\.(xlsx|xls|csv)$/i.test(node.getAttribute('title') || '');
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.nodeType === Node.TEXT_NODE) {
          const parent = node.parentElement;
          // Skip links, file buttons and the sender's name (a person card), so "Tyler Cook" is
          // never taken for a list name.
          if (!parent || parent.closest('a[href], script, style, [aria-hidden="true"], [role="button"][title], [data-hovercard-id], [data-member-id], [data-name], [data-sender-id]')) continue;
          const text = node.textContent.replace(/\s+/g, ' ').trim();
          if (text) texts.push(text);
          continue;
        }
        const button = isFileButton(node);
        if (!button && (node.tagName !== 'A' || !node.href)) continue;
        const chip = node.closest('[data-message-id], [role="listitem"], [jsmodel]') || node;
        const fileName = button ? node.getAttribute('title').trim() : nameOf(node) || nameOf(chip);
        if (!fileName) continue;
        const message = node.closest('[data-message-id], [role="listitem"]');
        let index = null;
        if (button) {
          index = chipIndex;
          chipIndex += 1;
          node.dataset.chatBotFile = String(index);
        }
        results.push({
          fileName, href: button ? '' : node.href, chipIndex: index, texts: texts.slice(-12),
          sender: (message?.querySelector('[data-name]')?.getAttribute('data-name') || '').trim(),
          postedAt: message?.querySelector('[data-absolute-timestamp]')?.getAttribute('data-absolute-timestamp') || ''
        });
        texts = [];
      }
      return results;
    }).catch(() => []);
    found.push(...files.map(({ texts, ...file }) => ({ ...file, frame, label: pickListLabel(texts) })));
  }
  return found;
}

// Single-load messages (Tyler's "Load Number: ... Pickup: ... Delivery: ... $1500" posts in
// LANDJA18): the smallest element holding the whole message, one per load number. The TMS
// reads the text (src/lib/chatLoads.js). [{ loadNumber, text, key }]
async function readLoadMessages(page) {
  const found = new Map();
  for (const frame of page.frames()) {
    const texts = await frame.evaluate(() => {
      const isLoad = text => /Load Number\s*:\s*\d{5,12}[\s\S]*Delivery\s*:/i.test(text || '');
      return Array.from(document.querySelectorAll('div, span, p'))
        .filter(element => isLoad(element.innerText) && !Array.from(element.children).some(child => isLoad(child.innerText)))
        .map(element => element.innerText);
    }).catch(() => []);
    for (const text of texts) {
      const loadNumber = text.match(/Load Number\s*:\s*(\d{5,12})/i)?.[1];
      if (loadNumber && !found.has(loadNumber)) found.set(loadNumber, { loadNumber, text, key: `load|${loadNumber}` });
    }
  }
  return [...found.values()];
}

// When a chat shows files but none is read as a spreadsheet, saves what the page has around
// "xlsx" (tags, roles, labels, links) to bot/chat-debug.json, to fix the reader (no message text
// beyond 200 characters per element).
async function writeFileDebug(page, chat) {
  const fs = require('fs');
  const found = [];
  for (const frame of page.frames()) {
    const items = await frame.evaluate(() => {
      const out = [];
      const all = Array.from(document.querySelectorAll('*'));
      for (const element of all) {
        const own = Array.from(element.childNodes).filter(node => node.nodeType === 3).map(node => node.textContent).join(' ');
        const attrs = ['aria-label', 'title', 'data-tooltip', 'download', 'href', 'data-url', 'data-id'].map(name => element.getAttribute(name) || '').join(' ');
        if (!/\.(xlsx|xls|csv)\b|allLoadsSearch/i.test(`${own} ${attrs}`)) continue;
        const path = [];
        for (let node = element; node && node !== document.body && path.length < 8; node = node.parentElement) {
          path.push(`${node.tagName.toLowerCase()}${node.getAttribute('role') ? `[role=${node.getAttribute('role')}]` : ''}${node.getAttribute('jsname') ? `[jsname=${node.getAttribute('jsname')}]` : ''}${node.getAttribute('data-message-id') ? '[data-message-id]' : ''}${node.tagName === 'A' ? `[href=${String(node.href).slice(0, 80)}]` : ''}`);
        }
        out.push({
          text: own.trim().slice(0, 200),
          attrs: Object.fromEntries(Array.from(element.attributes).filter(a => !/^(class|style|jsaction|jscontroller|jslog)$/.test(a.name)).map(a => [a.name, String(a.value).slice(0, 200)])),
          path
        });
        if (out.length >= 30) break;
      }
      return out;
    }).catch(error => [{ error: error.message }]);
    if (items.length) found.push({ frame: frame.url().slice(0, 120), items });
  }
  try {
    fs.writeFileSync(path.join(__dirname, 'chat-debug.json'), JSON.stringify({ chat: chat.name, at: new Date().toISOString(), found }, null, 2));
  } catch { /* debug only */ }
}

// A file button (no link): open its preview like Daniel would and click Download there.
// Only opens and downloads; never sends or changes anything in the chat.
async function downloadByClick(page, file) {
  const chip = await file.frame.$(`[data-chat-bot-file="${file.chipIndex}"]`);
  if (!chip) throw new Error('the file left the page before it could be saved');
  // A file preview still open from the last download covers the chat (2026-11-27 4:35 PM:
  // "spareFrame1 intercepts pointer events", 8 RXO lists missed): close it first, and if the
  // click is still blocked, close again and click through.
  await page.keyboard.press('Escape').catch(() => {});
  await chip.scrollIntoViewIfNeeded().catch(() => {});
  const downloaded = page.waitForEvent('download', { timeout: 30000 });
  downloaded.catch(() => {});
  try {
    await chip.click({ timeout: 8000 });
  } catch {
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(600);
    await page.keyboard.press('Escape').catch(() => {});
    await chip.click({ timeout: 8000, force: true });
  }
  // The preview's Download button (in whichever frame Gmail draws it).
  let clicked = false;
  for (let tries = 0; tries < 20 && !clicked; tries += 1) {
    await page.waitForTimeout(500);
    for (const frame of page.frames()) {
      const button = await frame.$('[role="button"][aria-label^="Download" i], button[aria-label^="Download" i], [data-tooltip^="Download" i]').catch(() => null);
      if (button && await button.isVisible().catch(() => false)) {
        await button.click().catch(() => {});
        clicked = true;
        break;
      }
    }
  }
  if (!clicked) {
    await page.screenshot({ path: path.join(__dirname, 'logs', 'chat-download-fail.png') }).catch(() => {});
    await page.keyboard.press('Escape').catch(() => {});
    throw new Error('the file preview showed no Download button');
  }
  let download;
  try {
    download = await downloaded;
  } catch (error) {
    // What the window showed when no file came (logs/chat-download-fail.png).
    await page.screenshot({ path: path.join(__dirname, 'logs', 'chat-download-fail.png') }).catch(() => {});
    await page.keyboard.press('Escape').catch(() => {});
    await page.keyboard.press('Escape').catch(() => {});
    throw error;
  }
  const fs = require('fs');
  const bytes = fs.readFileSync(await download.path());
  // Close the preview so the chat shows again.
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(800);
  return bytes;
}

async function downloadSpreadsheet(context, file, page) {
  if (!file.href && Number.isInteger(file.chipIndex)) return downloadByClick(page, file);
  for (const url of [spreadsheetDownloadUrl(file.href), file.href]) {
    try {
      const response = await context.request.get(url, { timeout: 60000 });
      const type = response.headers()['content-type'] || '';
      if (response.ok() && !type.startsWith('text/html')) return await response.body();
    } catch { /* try the next way */ }
  }
  throw new Error('Google did not hand over the file (open it once in the Chat bot window to check access)');
}

// New posts always appear at the bottom of a chat, while Gmail keeps loading older history
// above (2026-11-27: Wednesday's pictures came in as "new"). So only items BELOW the last one
// already seen are new; with nothing seen on the page, nothing is (better to miss than to
// import an old list). items are in page order, top to bottom.
function newAfterLastSeen(items, isSeen) {
  let last = -1;
  items.forEach((item, index) => { if (isSeen(item)) last = index; });
  return last < 0 ? [] : items.slice(last + 1).filter(item => !isSeen(item));
}

const contentKeyByAddress = new Map();

// Recently saved spreadsheets by content: hash -> { fileName, at } (catches a repeated download).
const recentSheetBytes = new Map();
const sheetHash = bytes => require('crypto').createHash('sha1').update(bytes).digest('hex');
function sameAsEarlierSheet(bytes, fileName, now = Date.now()) {
  const seen = recentSheetBytes.get(sheetHash(bytes));
  return seen && seen.fileName !== fileName && now - seen.at < 60 * 60 * 1000 ? seen.fileName : '';
}
function rememberSheetBytes(bytes, fileName, now = Date.now()) {
  recentSheetBytes.set(sheetHash(bytes), { fileName, at: now });
}

// Spreadsheets that could not be saved yet: key -> tries so far.
const sheetFailures = new Map();
const SHEET_TRIES = 5;
// The newest file in a chat waits one check (its second part may still be coming).
const sheetHeldOnce = new Set();

// New spreadsheets in posting order, grouped into lists: a file with no name right below
// another file is that file's next part. sheets = every file on the page, top to bottom.
function groupSheetParts(sheets, newSheets) {
  const groups = [];
  for (const sheet of newSheets) {
    const previous = sheets[sheets.indexOf(sheet) - 1];
    const last = groups[groups.length - 1];
    if (!sheet.label && last && previous && last.sheets.includes(previous)) {
      last.sheets.push(sheet);
      continue;
    }
    groups.push({ label: sheet.label || '', sheets: [sheet] });
  }
  return groups;
}

// Parts of one list -> one workbook: the first part's header row, then every part's rows.
function mergeSheetParts(parts) {
  const XLSX = require('xlsx');
  const rowsOf = bytes => {
    const workbook = XLSX.read(bytes, { type: 'buffer' });
    return XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { header: 1, raw: true, defval: '' });
  };
  const all = parts.map(rowsOf);
  const header = all[0][0] || [];
  const rows = [header];
  all.forEach(part => part.slice(1).forEach(row => { if (row.some(cell => String(cell).trim())) rows.push(row); }));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), 'Sheet1');
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
}

// A picture's identity by what it shows (its bytes), not its address.
function pictureContentKey(bytes) {
  return `picture|${require('crypto').createHash('sha1').update(bytes).digest('hex')}`;
}

// Pictures already saved for the TMS (waiting or done) count as seen, by content.
function rememberSavedPictures(seen) {
  const fs = require('fs');
  for (const folder of [INBOX_DIR, path.join(INBOX_DIR, 'done')]) {
    let names = [];
    try { names = fs.readdirSync(folder); } catch { continue; }
    for (const name of names.filter(item => /\.(png|jpg|webp|gif)$/i.test(item))) {
      try { seen.keys.add(pictureContentKey(fs.readFileSync(path.join(folder, name)))); } catch { /* skip */ }
    }
  }
}

// Reads every big picture in the chat (Chat draws messages in frames).
async function readPageImages(page) {
  const found = [];
  for (const frame of page.frames()) {
    const images = await frame.evaluate(() => Array.from(document.querySelectorAll('img')).map((img, index) => {
      img.dataset.chatBotIndex = String(index);
      const message = img.closest('[data-message-id], [role="listitem"], [jsmodel]');
      const sender = message?.querySelector('[data-name]')?.getAttribute('data-name')
        || message?.querySelector('[data-hovercard-id]')?.textContent || '';
      const postedAt = message?.querySelector('[data-absolute-timestamp]')?.getAttribute('data-absolute-timestamp') || '';
      return { index, src: img.currentSrc || img.src, width: img.naturalWidth, height: img.naturalHeight, sender: sender.trim(), postedAt };
    })).catch(() => []);
    images.forEach(image => found.push({ ...image, frame }));
  }
  return found;
}

// Gets a picture's bytes: the full-size file with the bot's Google sign-in; then the same file
// fetched from inside the chat page (Gmail's own session; Daniel 2026-12-01: the first way was
// refused and only the small preview was saved); last, a screenshot of the picture as shown,
// marked preview: true so the TMS asks for the full picture instead of a partial import.
const PICTURE_TRIES = 3;

// Clicks the picture so Chat shows it large, screenshots the biggest picture on screen when it is
// clearly bigger than the thumbnail (at least 900 pixels wide), then closes the viewer.
async function screenshotOpenedPicture(element, image) {
  const page = image.frame.page();
  const thumb = await element.boundingBox();
  await element.click({ timeout: 5000 });
  let best = null;
  for (let i = 0; i < 12 && !best; i++) {
    await page.waitForTimeout(700);
    for (const frame of page.frames()) {
      const handles = await frame.$$('img').catch(() => []);
      for (const handle of handles) {
        const box = await handle.boundingBox().catch(() => null);
        if (!box || box.width < 900 || (thumb && box.width < thumb.width * 1.5)) continue;
        const loaded = await handle.evaluate(img => img.complete && img.naturalWidth > 0).catch(() => false);
        if (loaded && (!best || box.width > best.box.width)) best = { handle, box };
      }
    }
  }
  try {
    if (!best) return null;
    await page.waitForTimeout(800);
    return { bytes: await best.handle.screenshot({ type: 'png' }), type: 'image/png' };
  } finally {
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(500).catch(() => {});
  }
}
const pictureTries = new Map();

// The lists above only need recent entries; capped once per check so they do not grow for as
// long as the bot runs (2026-12-05). Older pictures are already in the seen list; a picture
// still being retried is the newest entry, so it is never the one dropped.
const CHAT_MEMORY_LIMIT = 2000;
function trimChatMemory(now = Date.now()) {
  const { capSize, dropOlderThan } = require('./bounded');
  dropOlderThan(recentSheetBytes, 60 * 60 * 1000, entry => entry.at, now); // only read for an hour
  [contentKeyByAddress, sheetFailures, sheetHeldOnce, pictureTries, loggedThreadButtons]
    .forEach(list => capSize(list, CHAT_MEMORY_LIMIT));
}

async function downloadImage(context, image) {
  const urls = [fullSizeUrl(image.src), image.src];
  for (const url of urls) {
    try {
      const response = await context.request.get(url, { timeout: 30000 });
      const type = response.headers()['content-type'] || '';
      if (response.ok() && type.startsWith('image/')) return { bytes: await response.body(), type };
    } catch { /* try the next way */ }
  }
  for (const url of urls) {
    try {
      const got = await image.frame.evaluate(async address => {
        const response = await fetch(address, { credentials: 'include' });
        const type = response.headers.get('content-type') || '';
        if (!response.ok || !type.startsWith('image/')) return null;
        const bytes = new Uint8Array(await response.arrayBuffer());
        let text = '';
        for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        return { data: btoa(text), type };
      }, url);
      if (got?.data) return { bytes: Buffer.from(got.data, 'base64'), type: got.type };
    } catch { /* try the next way */ }
  }
  // Opened as its own page with the bot's Google sign-in, like clicking the picture (Daniel
  // 2026-12-02: from 10:33 both ways above were refused).
  for (const url of urls) {
    const tab = await context.newPage().catch(() => null);
    if (!tab) break;
    try {
      const response = await tab.goto(url, { waitUntil: 'load', timeout: 30000 });
      const type = response?.headers()['content-type'] || '';
      if (response?.ok() && type.startsWith('image/')) return { bytes: await response.body(), type };
    } catch { /* try the next way */ } finally { await tab.close().catch(() => {}); }
  }
  const element = await image.frame.$(`img[data-chat-bot-index="${image.index}"]`);
  if (!element) throw new Error('the picture left the page before it could be saved');
  await element.scrollIntoViewIfNeeded().catch(() => {});
  // Opened in Chat's own picture viewer, like clicking it, and the large view saved (Daniel
  // 2026-12-03: the 9:37 AM Para list came only as a 508-pixel preview, too small to read).
  const large = await screenshotOpenedPicture(element, image).catch(() => null);
  if (large) return large;
  // A screenshot only when the picture itself is on screen and big enough to read: the 3:12 and
  // 3:17 PM "previews" were pictures of the chat's own buttons, which the TMS then imported.
  const box = await element.boundingBox().catch(() => null);
  const covered = await element.evaluate(img => {
    const r = img.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !(top === img || img.contains(top));
  }).catch(() => true);
  if (!box || box.width < 250 || box.height < 120 || covered) {
    throw new Error('the picture could not be downloaded and is not fully on screen; copy it from Google Chat instead');
  }
  return { bytes: await element.screenshot({ type: 'png' }), type: 'image/png', preview: true };
}

// Signed in = Google left the page on Gmail / Chat (not the sign-in or "about Gmail" pages).
function isSignedInUrl(url) {
  return /^https:\/\/(chat|mail)\.google\.com\/(mail|chat|u\/|room|app)/.test(String(url || '')) && !/accounts\.google\.com/.test(String(url || ''));
}

// Google refuses sign-in in a browser a program controls ("Couldn't sign you in: this browser
// or app may not be secure", 2026-11-27), so Daniel signs in in a plain Chrome window on the
// bot's own profile, with no program attached. The sign-in is saved in that profile; the bot
// then opens it again and finds Google already signed in.
function findChrome() {
  const fs = require('fs');
  return [
    path.join(process.env['PROGRAMFILES'] || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe')
  ].find(file => fs.existsSync(file)) || '';
}

async function signInWithPlainChrome(chatUrl) {
  const chrome = findChrome();
  if (!chrome) throw new Error('Google Chrome is not installed: the Chat bot needs it for the Google sign-in');
  const { spawn } = require('child_process');
  log('>>> ACTION NEEDED: a normal Chrome window opened for the Google sign-in. Sign in with the account that is in LANDJA18,');
  log('>>> wait until Gmail opens, then CLOSE that Chrome window. The bot continues by itself.');
  const child = spawn(chrome, [
    `--user-data-dir=${PROFILE_DIR}`, '--no-first-run', '--no-default-browser-check', '--new-window',
    `https://accounts.google.com/ServiceLogin?continue=${encodeURIComponent(chatUrl)}`
  ], { stdio: 'ignore' });
  const exited = new Promise(resolve => child.on('exit', resolve));
  const timer = setInterval(() => writeChatStatus('signing-in', 'Waiting for Google sign-in: sign in in the Chrome window, then close it'), 5000);
  writeChatStatus('signing-in', 'Waiting for Google sign-in: sign in in the Chrome window, then close it');
  await exited;
  clearInterval(timer);
  log('Sign-in window closed. Opening Google Chat...');
}

// Opens the bot's browser on the chat, signing in first when Google asks for it.
async function openChatBrowser(chromium, chatUrl) {
  for (let attempt = 1; ; attempt += 1) {
    const context = await chromium.launchPersistentContext(PROFILE_DIR, {
      headless: false, viewport: null, channel: 'chrome', ignoreDefaultArgs: ['--enable-automation']
    });
    const page = context.pages()[0] || await context.newPage();
    await page.goto(chatUrl, { waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForTimeout(6000);
    if (isSignedInUrl(page.url())) return { context, page };
    await context.close().catch(() => {});
    if (attempt > 3) throw new Error('Google still asks for a sign-in after 3 tries');
    await signInWithPlainChrome(chatUrl);
  }
}

// Later on (a reload every 10 minutes): if Google signed the bot out, stop; the watchdog starts
// the bot again and it asks for the sign-in at start-up.
async function waitForSignIn(page) {
  if (isSignedInUrl(page.url())) return;
  await page.waitForTimeout(5000);
  if (!isSignedInUrl(page.url())) throw new Error('Google signed the Chat bot out');
}

// Downloads one list (all its parts) and puts it in the TMS inbox; returns the inbox file name.
async function saveSheetGroup(context, page, chat, group) {
  const first = group.sheets[0];
  const parts = [];
  for (const sheet of group.sheets) {
    step(`${chat.name}: downloading ${sheet.fileName}`);
    const bytes = await downloadSpreadsheet(context, sheet, page);
    // 2026-11-27 6:18 PM: the "fbs" download came back as the big list again (same bytes), so
    // the flatbed list was never imported. A file identical to a different list saved in the
    // last hour is the wrong download: tried again on the next check.
    const repeat = sameAsEarlierSheet(bytes, sheet.fileName);
    if (repeat) throw new Error(`the download gave the earlier list again (${repeat}), not ${sheet.fileName}`);
    parts.push(bytes);
  }
  group.sheets.forEach((sheet, index) => rememberSheetBytes(parts[index], sheet.fileName));
  const bytes = parts.length > 1 ? mergeSheetParts(parts) : parts[0];
  const meta = parts.length > 1
    ? { ...first, label: group.label, fileName: `${first.fileName.replace(/\.xlsx?$/i, '')} (${parts.length} parts).xlsx` }
    : first;
  return addToInbox(bytes, '', { ...meta, chat: chat.name, kind: chat.kind });
}

// Reply threads (Daniel 2026-11-27: lists posted as a reply were never seen, the bot only read
// the main chat). A "N replies" button whose count is new is opened, and RXO export files in it
// from the last 12 hours (the time is in the file name, allLoadsSearch_Export - 2026-11-27T181729)
// go to the TMS, so older history Gmail loads never sends an old list.
const REPLY_COUNT = /\b(\d+)\s+(?:more\s+|new\s+|unread\s+)?repl(?:y|ies)\b/i;
function replyCountOf(label) {
  return Number(String(label || '').match(REPLY_COUNT)?.[1]) || 0;
}
const THREAD_FILE_HOURS = 12;
function isRecentExportName(fileName, now = Date.now(), hours = THREAD_FILE_HOURS) {
  const match = String(fileName || '').match(/(\d{4})-(\d{2})-(\d{2})T(\d{2})(\d{2})(\d{2})/);
  if (!match) return false;
  const at = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6])).getTime();
  return at <= now + 10 * 60 * 1000 && now - at <= hours * 60 * 60 * 1000;
}
// A file nobody had seen, with no seen file on the page above it: new when its name is this recent.
const NEW_FILE_HOURS = 3;
// How far back the RXO chat is scrolled to find the last list read (each step loads older messages).
const SCROLL_UP_STEPS = 12;
// The chat's message list scrolled to the top (older messages load) or the bottom. -> whether it moved.
async function scrollChat(page, where) {
  let moved = false;
  for (const frame of page.frames()) {
    const done = await frame.evaluate(to => {
      const boxes = Array.from(document.querySelectorAll('div, c-wiz, main, section'))
        .filter(element => element.scrollHeight > element.clientHeight + 50 && element.querySelector('[data-message-id], [data-topic-id]'))
        .filter(element => /(auto|scroll)/.test(getComputedStyle(element).overflowY));
      if (!boxes.length) return false;
      // The innermost scrolling box that holds the messages.
      const box = boxes.find(element => !boxes.some(other => other !== element && element.contains(other))) || boxes[0];
      const before = box.scrollTop;
      box.scrollTop = to === 'top' ? 0 : box.scrollHeight;
      return to === 'top' ? before > 0 : true;
    }, where).catch(() => false);
    if (done) moved = true;
  }
  return moved;
}
const lastPageNote = new Map();
// Files read once more (once each): the 12/14 12:56 PM "reefr/fb" list went whole into Flat before the TMS
// could split it (src/lib/mixedLists.js); read again, it splits into Reefer and Flat.
const REREAD_FILES = ['allLoadsSearch_Export - 2026-12-14T125638.442.xlsx'];
// Not before the TMS page has reloaded with the split (F5 after the update).
const REREAD_AFTER_MS = 10 * 60 * 1000;
const botStartedAt = Date.now();
// One time (12/14): the RXO files posted 12:00-1:59 PM on 12/14 were marked seen without being saved (the
// bug above); they are forgotten so they are read now.
const FORGET_MISSED_FILES = /^file\|allLoadsSearch_Export - 2026-12-14T1[23]\d{4}/;
function forgetMissedFiles(seen) {
  const marker = 'fix|missed-files-20261214';
  if (seen.started.has(marker)) return 0;
  let count = 0;
  for (const key of [...seen.keys]) if (FORGET_MISSED_FILES.test(key)) { seen.keys.delete(key); count++; }
  seen.started.add(marker);
  writeSeen(seen);
  return count;
}
const threadKey = (chatUrl, thread) => `thread|${chatUrl}|${thread.anchor}|${thread.count}`;

// The reply buttons on the page: [{ frame, index, label, count, anchor }]. anchor names the
// message the thread hangs on (Google's topic/message id), so a new reply changes only its key.
async function readReplyButtons(page) {
  const found = [];
  for (const frame of page.frames()) {
    const items = await frame.evaluate(pattern => {
      const re = new RegExp(pattern, 'i');
      const labelOf = element => `${element.getAttribute('aria-label') || ''} ${element.innerText || ''}`.replace(/\s+/g, ' ').trim();
      const out = [];
      const all = Array.from(document.querySelectorAll('[role="button"], button, [jsaction*="click"]'));
      for (const element of all) {
        const label = labelOf(element);
        if (!re.test(label) || label.length > 120) continue;
        if (Array.from(element.querySelectorAll('[role="button"], button')).some(child => re.test(labelOf(child)))) continue;
        let anchor = '';
        for (let node = element; node && !anchor; node = node.parentElement) {
          anchor = node.getAttribute?.('data-topic-id') || node.getAttribute?.('data-message-id') || node.getAttribute?.('data-id') || '';
        }
        if (!anchor) continue;
        element.dataset.chatBotThread = String(out.length);
        out.push({ index: out.length, label: label.slice(0, 80), anchor });
      }
      return out;
    }, REPLY_COUNT.source).catch(() => []);
    found.push(...items.map(item => ({ ...item, frame, count: replyCountOf(item.label) })));
  }
  return found;
}

const loggedThreadButtons = new Set();
async function checkReplyThreads(context, tab, seen) {
  const { chat, page } = tab;
  const threads = (await readReplyButtons(page)).filter(thread => thread.count > 0);
  const startKey = `${chat.url}|threads`;
  if (!seen.started.has(startKey)) {
    threads.forEach(thread => seen.keys.add(threadKey(chat.url, thread)));
    seen.started.add(startKey);
    writeSeen(seen);
    log(`${chat.name}: first look at reply threads, ${threads.length} already there are skipped. New replies go to the TMS.`);
    return;
  }
  for (const thread of threads) {
    const key = threadKey(chat.url, thread);
    if (seen.keys.has(key)) continue;
    if (!loggedThreadButtons.has(key)) {
      loggedThreadButtons.add(key);
      log(`${chat.name}: reply thread "${thread.label}" has new replies; opening it.`);
    }
    const opened = await thread.frame.evaluate(index => {
      const element = document.querySelector(`[data-chat-bot-thread="${index}"]`);
      if (!element) return false;
      element.click();
      return true;
    }, thread.index).catch(() => false);
    if (!opened) continue;
    await page.waitForTimeout(3000);
    const sheets = pickSpreadsheets(await readPageFiles(page));
    // Files not seen yet: recent RXO exports go to the TMS; anything older is only marked seen.
    const unseen = sheets.filter(sheet => !seen.keys.has(sheet.key));
    const fresh = unseen.filter(sheet => isRecentExportName(sheet.fileName));
    unseen.filter(sheet => !fresh.includes(sheet)).forEach(sheet => seen.keys.add(sheet.key));
    let failed = false;
    for (const group of groupSheetParts(sheets, fresh)) {
      const names = group.sheets.map(sheet => sheet.fileName).join(' + ');
      try {
        const name = await saveSheetGroup(context, page, chat, group);
        log(`${chat.name}: new spreadsheet in a reply thread ${group.label ? `"${group.label}" ` : ''}(${names}), saved for the TMS (${name}).`);
        group.sheets.forEach(sheet => seen.keys.add(sheet.key));
      } catch (error) {
        failed = true;
        log(`${chat.name}: could not save spreadsheet ${names} from a reply thread: ${error.message}. Trying again on the next check.`);
      }
    }
    if (!failed) seen.keys.add(key);
    writeSeen(seen);
    // Close the thread (Escape closes Gmail's thread panel; an inline thread just stays open).
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(800);
    if (failed) break;
  }
}

// ---------- Sending (Daniel 2026-11-28: driver offers go to the customer's chat by themselves) ----------
// The message box at the bottom of the chat (Gmail's Chat runs in a frame).
async function findComposeBox(page) {
  for (const frame of page.frames()) {
    const box = frame.locator('div[contenteditable="true"][role="textbox"]').last();
    if (await box.count().catch(() => 0) && await box.isVisible().catch(() => false)) return box;
  }
  return null;
}

// How many times the text shows in the chat (to confirm a message went out).
async function countInChat(page, text) {
  const needle = String(text).slice(0, 60);
  let count = 0;
  for (const frame of page.frames()) {
    const body = await frame.evaluate(() => document.body ? document.body.innerText : '').catch(() => '');
    count += body.split(needle).length - 1;
  }
  return count;
}

// Types the message; send=true presses Enter. Returns 'sent', or 'check' when it cannot be confirmed.
async function typeInChat(page, text, { send }) {
  const box = await findComposeBox(page);
  if (!box) throw new Error('the message box was not found');
  const before = await countInChat(page, text);
  await box.click();
  await box.fill(text);
  if (!send) return 'typed';
  await box.press('Enter');
  for (let i = 0; i < 12; i++) {
    await page.waitForTimeout(500);
    if ((await countInChat(page, text)) > before) return 'sent';
  }
  return 'check';
}

// 💬 Replies to offers (Daniel 2026-12-14: "read the replies that we get back from the chat with the offers and
// put it somewhere in my TMS"). A message is an offer's reply when it QUOTES the offer (how RXO answers:
// "covered", "no go"), names the offered load number anywhere, or sits in the offer's thread. Offers themselves
// ("Offer on load #", a teammate's "SNB (Ivan Lopez): Offer on load #") and load posts ("Load Number:") are
// not replies.
//
// Google Chat's page as it really is (looked at on 12/15, after Daniel: "I got this response on the chat but I
// never see the response on my TMS" - until then not one reply had ever been found):
//   - a message is a [role="group"][data-id] row inside its [data-topic-id] container;
//   - [data-message-id] is NOT the message: it is the span holding the sender's NAME. The reader used to take
//     that span's text ("You", a person's name) for the message, so nothing in it ever named a load;
//   - the words are in [jsname="bgckF"]. A quote-reply keeps the quoted message in a [data-message-part] block
//     at the top of it ("Quoted / Sent by / You / <the offer> / End Quote press L to link back to original
//     quote"); the answer is what follows that block;
//   - the sender: [data-name] of that name span; when it was sent: [data-absolute-timestamp] (milliseconds).
// extractChatMessages runs in the page and only collects; judgeChatMessages (plain data, tested) decides.
const OFFER_LINE_SOURCE = String.raw`^(?:[A-Z]{2,4}(?:\s*\([^)]{1,40}\))?:\s*)?Offer on load #\d+.*$`;
// Never words of an answer: reaction counts ("🙁 1") and Chat's own labels on and around a quoted message.
const NOT_REPLY_LINE_SOURCE = String.raw`^(?:you|edited|quoted(?: message)?|sent by|end quote.*|press l to link back.*|add reaction|[^\p{L}\p{N}$]*\d{0,3})$`;
// A message's text that holds an offer -> { offerText, rest }, or null (no offer in it). rest '' = the offer
// itself. (12/15: Tyler answered "cov" by quoting the offer on 32332720.)
function splitQuotedOffer(text) {
  const offerLine = new RegExp(OFFER_LINE_SOURCE, 'i');
  const notReply = new RegExp(NOT_REPLY_LINE_SOURCE, 'iu');
  const lines = String(text || '').split('\n').map(line => line.trim()).filter(Boolean);
  const offers = lines.filter(line => offerLine.test(line));
  if (!offers.length) return null;
  return { offerText: offers.join('\n'), rest: lines.filter(line => !offerLine.test(line) && !notReply.test(line)).join('\n') };
}

// Runs in the page (it uses nothing from outside itself): every chat message on it, as plain data.
// -> [{ key, topic, index, from, sentAt, text, quoted, raw, threadLabel }]
//   text: the message's own words; quoted: the message it quotes, with Chat's labels around it;
//   raw: the words' holder was not found, so text is everything the row shows (name, time, quote and all);
//   threadLabel: its "N replies" button, which is marked so checkOfferReplies can open it.
function extractChatMessages(replyPattern) {
  const clean = value => String(value || '').replace(/[ \t ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{2,}/g, '\n').trim();
  const shown = node => { const style = getComputedStyle(node); return style.display !== 'none' && style.visibility !== 'hidden'; };
  // What root shows, without the skip element (the quoted message). Block elements start a new line;
  // an emoji is a picture with its character as the description.
  const wordsOf = (root, skip) => {
    let out = '';
    const walk = node => {
      if (node === skip) return;
      if (node.nodeType === 3) { out += node.textContent; return; }
      if (node.nodeType !== 1 || !shown(node)) return;
      if (node.tagName === 'IMG') { out += node.getAttribute('alt') || ''; return; }
      const block = node.tagName === 'BR' || !/^(inline|contents)/.test(getComputedStyle(node).display);
      if (block) out += '\n';
      node.childNodes.forEach(walk);
      if (block) out += '\n';
    };
    root.childNodes.forEach(walk);
    return clean(out);
  };
  const replyRe = new RegExp(replyPattern, 'i');
  let rows = Array.from(document.querySelectorAll('[role="group"][data-id]'))
    .filter(row => row.closest('[data-topic-id]') || row.querySelector('[data-message-id]'));
  if (!rows.length) {
    // A layout without those rows: one per topic (its outermost element).
    const topics = Array.from(document.querySelectorAll('[data-topic-id]'));
    rows = topics.filter(element => !topics.some(other => other !== element && other.contains(element)));
  }
  return rows.map((row, index) => {
    const holder = row.closest('[data-topic-id]');
    const topic = holder ? holder.getAttribute('data-topic-id') || '' : '';
    const nameEl = row.querySelector('[data-message-id][data-name]') || row.querySelector('[role="heading"] [data-name]');
    const key = row.getAttribute('data-id') || (nameEl ? nameEl.getAttribute('data-message-id') : '') || topic;
    const body = row.querySelector('[jsname="bgckF"]');
    const quote = body ? body.querySelector('[data-can-navigate-to-original-message], [data-is-same-group-quote], [data-inside-message-stream]') : null;
    const part = quote ? quote.closest('[data-message-part]') : null;
    const quotePart = part && part !== body && body.contains(part) ? part : quote;
    const stamp = row.querySelector('[data-absolute-timestamp]');
    const sentAt = Number(stamp ? stamp.getAttribute('data-absolute-timestamp') : 0)
      || Number(holder ? holder.getAttribute('data-local-sort-time-msec') : 0) || 0;
    const button = holder ? Array.from(holder.querySelectorAll('[role="button"], button'))
      .find(item => replyRe.test(`${item.getAttribute('aria-label') || ''} ${item.innerText || ''}`) && String(item.innerText || '').length < 80) : null;
    if (button) button.dataset.chatBotOfferThread = `${index}`;
    return {
      key: key || '', topic, index,
      from: nameEl ? nameEl.getAttribute('data-name') || '' : '',
      sentAt,
      text: (body ? wordsOf(body, quotePart) : clean(row.innerText)).slice(0, 1200),
      quoted: quotePart ? clean(quotePart.innerText).slice(0, 800) : '',
      raw: !body,
      threadLabel: button ? `${button.getAttribute('aria-label') || ''} ${button.innerText || ''}`.trim().slice(0, 80) : ''
    };
  }).filter(record => record.key);
}

// In a row read whole (raw): a lone time or comma between its parts.
const RAW_NOISE_LINE = /^(?:,|now|\d{1,2}\s*(?:min|mins|hr|hrs|hours?)|\d{1,2}:\d{2}\s*(?:[ap]m)?|yesterday.*)$/i;

// What the messages mean. records: extractChatMessages() of one page; loadIds: the offered loads.
// -> { messages: [key], replies: [{ loadId, key, text, from, sentAt }],
//      threads: [{ loadId, topic, index, label }]   an offer's "N replies" button,
//      texts: [{ key, text, from, sentAt }]         every message that is not an offer or a load post }
function judgeChatMessages(records, loadIds) {
  const ids = [...new Set((loadIds || []).map(String).filter(Boolean))];
  const named = text => ids.filter(id => new RegExp(`(^|\\D)${id}(\\D|$)`).test(String(text || '')));
  const isLoadPost = text => /Load Number\s*:\s*\d{5,12}/i.test(text);
  const notReply = new RegExp(NOT_REPLY_LINE_SOURCE, 'iu');
  const out = { messages: [], replies: [], threads: [], texts: [] };
  const offerInTopic = new Map();
  for (const record of records || []) {
    if (!record || !record.key) continue;
    const key = String(record.key);
    out.messages.push(key);
    let text = String(record.text || '').trim();
    let quoted = String(record.quoted || '').trim();
    if (record.raw) {
      // Read whole: its sender's name, the times and Chat's labels are not words of the message.
      text = text.split('\n').map(line => line.trim())
        .filter(line => line && line !== record.from && !RAW_NOISE_LINE.test(line) && !notReply.test(line)).join('\n');
    }
    // An offer in the message's own words: the offer itself, or one pasted in (or quoted, in a row read whole).
    const own = splitQuotedOffer(text);
    if (own && !own.rest) {
      for (const id of named(text)) {
        if (record.topic) offerInTopic.set(record.topic, id);
        if (record.threadLabel) out.threads.push({ loadId: id, topic: record.topic || '', index: record.index, label: record.threadLabel });
      }
      continue;
    }
    if (own) { quoted = `${quoted}\n${own.offerText}`.trim(); text = own.rest; }
    if (!text || isLoadPost(text)) continue;
    const message = { key, text: text.slice(0, 800), from: String(record.from || ''), sentAt: Number(record.sentAt) || 0 };
    out.texts.push(message);
    const about = new Set([...named(quoted), ...named(text)]);
    if (record.topic && offerInTopic.has(record.topic)) about.add(offerInTopic.get(record.topic));
    for (const loadId of about) out.replies.push({ loadId, ...message });
  }
  return out;
}

// Every frame of the tab. rows: messages found; unread: those whose words' holder was not found.
async function readChatMessages(page, loadIds) {
  const all = { messages: [], replies: [], threads: [], texts: [], rows: 0, unread: 0 };
  for (const frame of page.frames()) {
    const records = await frame.evaluate(extractChatMessages, REPLY_COUNT.source).catch(() => null);
    if (!records || !records.length) continue;
    const found = judgeChatMessages(records, loadIds);
    all.rows += records.length;
    all.unread += records.filter(record => record.raw).length;
    all.messages.push(...found.messages);
    all.replies.push(...found.replies);
    all.texts.push(...found.texts);
    all.threads.push(...found.threads.map(thread => ({ ...thread, frame })));
  }
  return all;
}

// The offers of the last day in this chat get their replies saved on them (bot/chat-outbox.js addReplies).
// A thread under an offer whose reply count grew is opened; the messages that show up then are its replies.
// The tab goes back to the main conversation afterwards, so the next offer is not typed into a thread.
const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;
// Only what was said after the offer went out is its reply (the load number is also in RXO's own earlier
// talk about the load); the chat's clock and this computer's may differ a little.
const REPLY_CLOCK_SLACK_MS = 5 * 60 * 1000;
const repliesAfterOffer = (replies, offer) => replies.filter(reply => reply.loadId === offer.loadId && reply.key
  && (offer.state === 'manual' || !reply.sentAt || reply.sentAt >= Number(offer.at) - REPLY_CLOCK_SLACK_MS));
const offerThreadCounts = new Map();
let noMessagesLogged = false;
let readingLogged = false;
let layoutWarned = false;
async function checkOfferReplies(tab, now = Date.now()) {
  const { listOutbox, addReplies } = require('./chat-outbox');
  const offers = listOutbox().filter(item => item.kind === tab.chat.kind && item.loadId
    && ['sent', 'check', 'manual'].includes(item.state) && now - Number(item.at) < REPLY_WINDOW_MS);
  if (!offers.length) return;
  const ids = [...new Set(offers.map(item => item.loadId))];
  const save = replies => {
    for (const offer of offers) {
      const mine = repliesAfterOffer(replies, offer);
      const added = mine.length ? addReplies(offer.name, mine) : 0;
      if (added) log(`${tab.chat.name}: ${added} repl${added === 1 ? 'y' : 'ies'} to the offer on load #${offer.loadId}.`);
    }
  };
  const first = await readChatMessages(tab.page, ids);
  if (!first.messages.length) {
    if (!noMessagesLogged) log(`${tab.chat.name}: no chat messages found on the page (Google Chat layout?); offer replies are not read.`);
    noMessagesLogged = true;
    return;
  }
  // Said once per run, so the log shows the reader really sees the messages (12/15: for a day it read only
  // the senders' names and nothing said so).
  if (!readingLogged) {
    readingLogged = true;
    log(`${tab.chat.name}: reading offer replies from ${first.rows} chat message(s) on the page (${first.texts.length} with words, ${first.replies.length} about an offered load).`);
  }
  // A picture or sticker has no words to find (seen live 12/15: 1 of 29); most of the page without them
  // means Chat moved them.
  if (first.rows >= 4 && first.unread > first.rows / 2 && !layoutWarned) {
    layoutWarned = true;
    log(`${tab.chat.name}: the words of ${first.unread} of ${first.rows} chat message(s) are not where they used to be (Google Chat layout changed?); they are read from the whole row.`);
  }
  save(first.replies);
  let opened = false;
  for (const thread of first.threads) {
    const count = replyCountOf(thread.label);
    const threadKey = `${tab.chat.url}|${thread.topic}`;
    if (!count || count <= (offerThreadCounts.get(threadKey) || 0)) continue;
    const clicked = await thread.frame.evaluate(index => {
      const button = document.querySelector(`[data-chat-bot-offer-thread="${index}"]`);
      if (!button) return false;
      button.click();
      return true;
    }, thread.index).catch(() => false);
    if (!clicked) continue;
    opened = true;
    await tab.page.waitForTimeout(2500);
    const before = new Set(first.messages);
    const after = await readChatMessages(tab.page, ids);
    // In the open thread: every message that was not on the page before, except offers and load posts,
    // answers this offer.
    save(after.texts.filter(message => !before.has(message.key)).map(message => ({ ...message, loadId: thread.loadId })));
    offerThreadCounts.set(threadKey, count);
    await tab.page.keyboard.press('Escape').catch(() => {});
  }
  if (opened) {
    await tab.page.goto(tab.chat.url, { waitUntil: 'domcontentloaded' }).catch(() => {});
    for (let i = 0; i < 30 && !(await findComposeBox(tab.page)); i++) await tab.page.waitForTimeout(1000);
  }
}

// Offers go out on their own (Daniel 2026-12-14, twice: "Why are my offers taking so long to go into the
// chat"): they waited for the bot to finish reading every chat and reply thread (20-60 seconds), and each
// one reloaded the chat first. Now every chat that takes offers has a second tab used only for sending,
// always on the main conversation, and this loop looks at the outbox every second, whatever the reading
// loop is doing. One offer at a time; an offer is still never sent twice.
const REPLY_CHECK_MS = 30 * 1000;
function startOfferSender(context, tabs) {
  const sendTabs = [];
  let busy = false;
  let lastReplyCheck = 0;
  const tick = async () => {
    if (busy) return;
    const { listOutbox } = require('./chat-outbox');
    let items = [];
    try { items = listOutbox(); } catch { return; }
    const queued = items.filter(entry => entry.state === 'queued');
    const now = Date.now();
    const replyKinds = now - lastReplyCheck >= REPLY_CHECK_MS
      ? new Set(items.filter(entry => entry.loadId && ['sent', 'check', 'manual'].includes(entry.state) && now - Number(entry.at) < REPLY_WINDOW_MS).map(entry => entry.kind))
      : new Set();
    if (!queued.length && !replyKinds.size) return;
    busy = true;
    try {
      for (const kind of new Set([...queued.map(item => item.kind), ...replyKinds])) {
        const watched = tabs.find(entry => entry.chat.kind === kind);
        let tab = sendTabs.find(entry => entry.chat.kind === kind);
        if (watched && (!tab || tab.page.isClosed())) {
          const page = await context.newPage();
          await page.goto(watched.chat.url, { waitUntil: 'domcontentloaded' }).catch(() => {});
          for (let i = 0; i < 30 && !(await findComposeBox(page)); i++) await page.waitForTimeout(1000);
          if (tab) tab.page = page; else sendTabs.push(tab = { chat: watched.chat, page });
          log(`${watched.chat.name}: opened its sending tab (offers go out from here).`);
        }
      }
      if (queued.length) {
        for (const tab of sendTabs) await tab.page.bringToFront().catch(() => {});
        await sendQueuedMessages(sendTabs);
      }
      if (replyKinds.size) {
        lastReplyCheck = Date.now();
        for (const tab of sendTabs.filter(entry => replyKinds.has(entry.chat.kind) && !entry.page.isClosed())) {
          await tab.page.bringToFront().catch(() => {});
          try {
            await checkOfferReplies(tab);
          } catch (error) {
            log(`${tab.chat.name}: reading offer replies: ${error.message}`);
          }
        }
      }
    } catch (error) {
      log(`Outbox: ${error.message}`);
    } finally {
      busy = false;
    }
  };
  return setInterval(() => { void tick(); }, 1000);
}

// The pause between checks, cut short as soon as an offer is queued (12/14): it goes out within a second
// or two instead of after the rest of the pause.
async function waitOrOffer(ms) {
  const { listOutbox } = require('./chat-outbox');
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (listOutbox().some(entry => entry.state === 'queued')) return;
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
}

// Queued messages (bot/chat-outbox.js) go out, one at a time, in the chat of their kind. A message
// is never sent twice: if it cannot be confirmed it is marked "check the chat" for Daniel.
async function sendQueuedMessages(tabs) {
  const { listOutbox, markOutbox } = require('./chat-outbox');
  for (const item of listOutbox().filter(entry => entry.state === 'queued')) {
    const tab = tabs.find(entry => entry.chat.kind === item.kind);
    if (!tab) {
      markOutbox(item.name, 'failed', 'No watched chat for this customer');
      log(`Outbox: no ${item.kind} chat is watched; not sent: ${item.text}`);
      continue;
    }
    // Marked before Enter: if the bot stops mid-send, the message is never sent a second time.
    markOutbox(item.name, 'check', 'Sending...');
    try {
      // Always from the main conversation (Daniel 2026-12-14: "It's also not sending offers from my TMS
      // into the chats" - RXO). The bot opens the reply threads the lists come in to save the
      // spreadsheets, and an inline thread stays open: its reply box was the last message box on the
      // page, so offers went into the list's reply thread, and the check (the text anywhere on the
      // page) still said "sent". Nothing is typed yet, so the chat is opened fresh before each message.
      // Sent from the chat's own sending tab (startOfferSender): it only ever shows the main
      // conversation, so nothing has to be reloaded first. Reloaded only when its message box is gone.
      if (!(await findComposeBox(tab.page))) {
        await tab.page.keyboard.press('Escape').catch(() => {});
        await tab.page.goto(tab.chat.url, { waitUntil: 'domcontentloaded' }).catch(() => {});
        for (let i = 0; i < 30 && !(await findComposeBox(tab.page)); i++) await tab.page.waitForTimeout(1000);
      }
      const result = await typeInChat(tab.page, item.text, { send: true });
      markOutbox(item.name, result, result === 'sent' ? '' : 'Sent, but it did not show in the chat; check the chat before sending again.');
      log(`${tab.chat.name}: ${result === 'sent' ? 'sent' : 'sent (not confirmed)'}: ${item.text}`);
    } catch (error) {
      markOutbox(item.name, 'failed', error.message);
      log(`${tab.chat.name}: could not send "${item.text}": ${error.message}`);
    }
  }
}

// One look at one chat: remembers its pictures and spreadsheets the first time, saves new
// ones after that.
// 📄 RXO's rate confirmations from the chat (Daniel 2026-12-15: "the delivery address rate confirmation comes in
// the chats"). In LANDJA18 COVERED FREIGHT, RXO posts "Order # 24995117 Roanoke, TX → Ponca City, OK" with the
// load's "RateConPreview - <time>.pdf": the full rate confirmation, receiver's street address included. Each is
// saved as bot/ratecons/rxo/<order>.pdf, where the MercuryGate delivery step reads it (bot/rxo-ratecon.js).
const RXO_RATECON_DIR = path.join(__dirname, 'ratecons', 'rxo');
// The load number a message is about: "Order # 24995117", "load#24995117", "Load Number: 24995117".
function rateConOrder(text) {
  return String(text || '').match(/(?:order\s*#|load\s*#|load number\s*:?)\s*(\d{7,9})\b/i)?.[1] || '';
}
// Every message on the page with a PDF and a load number. -> [{ key, order, fileName, chipIndex, frame }]
async function readRateConFiles(page) {
  const found = [];
  for (const frame of page.frames()) {
    const items = await frame.evaluate(() => Array.from(document.querySelectorAll('[role="group"][data-id]')).map((row, index) => {
      const chip = Array.from(row.querySelectorAll('[role="button"][title]')).find(node => /\.pdf$/i.test(node.getAttribute('title') || ''));
      if (!chip) return null;
      chip.dataset.chatBotFile = `rc${index}`;
      return { key: row.getAttribute('data-id') || '', text: String(row.innerText || '').slice(0, 2000), fileName: chip.getAttribute('title').trim(), chipIndex: `rc${index}` };
    }).filter(Boolean)).catch(() => []);
    for (const item of items) found.push({ ...item, frame });
  }
  return found.map(item => ({ ...item, order: rateConOrder(item.text) })).filter(item => item.key && item.order);
}
const rateConDeepLook = new Set();
async function saveRateCons(tab, seen) {
  const fs = require('fs');
  const { chat, page } = tab;
  await scrollChat(page, 'bottom');
  let files = await readRateConFiles(page);
  // The chat moves fast (offers, questions): a rate confirmation from an hour ago is above what Chat loads.
  // Scrolled up until a rate confirmation saved before shows (or a few steps), so none in between is missed
  // (12/15: the bot's first look saw only the newest one, and 24995117's from 3:31 PM was above it).
  // The first check of each run looks further back (today's earlier ones, older than the last one saved).
  const deep = !rateConDeepLook.has(chat.url);
  rateConDeepLook.add(chat.url);
  for (let step = 0; step < SCROLL_UP_STEPS && (deep || !files.some(item => seen.keys.has(`ratecon|${item.key}`))); step += 1) {
    if (!(await scrollChat(page, 'top'))) break;
    await page.waitForTimeout(1500);
    const more = await readRateConFiles(page);
    files = [...more.filter(item => !files.some(known => known.key === item.key)), ...files];
  }
  // Read again for the clicks: the file markers are numbered by place on the page, which scrolling changed.
  files = await readRateConFiles(page);
  for (const file of files) {
    const key = `ratecon|${file.key}`;
    if (seen.keys.has(key)) continue;
    try {
      const bytes = await downloadByClick(page, file);
      if (!bytes.subarray(0, 5).toString('latin1').startsWith('%PDF')) throw new Error('the download is not a PDF');
      fs.mkdirSync(RXO_RATECON_DIR, { recursive: true });
      fs.writeFileSync(path.join(RXO_RATECON_DIR, `${file.order}.pdf`), bytes);
      log(`${chat.name}: rate confirmation for load ${file.order} saved (${file.fileName}).`);
    } catch (error) {
      const tries = (pictureTries.get(key) || 0) + 1;
      pictureTries.set(key, tries);
      if (tries < PICTURE_TRIES) { log(`${chat.name}: could not save the rate confirmation for load ${file.order} (try ${tries}): ${error.message}.`); continue; }
      log(`${chat.name}: could not save the rate confirmation for load ${file.order}: ${error.message}. It is skipped.`);
    }
    seen.keys.add(key);
    writeSeen(seen);
  }
}

async function checkChat(context, tab, seen) {
  const { chat, page } = tab;
  // LANDJA18 COVERED FREIGHT: only RXO's rate confirmation PDFs are taken from it.
  if (chat.kind === 'ratecon') return saveRateCons(tab, seen);
  // Josh's Hangout (kind "ch") only gets offers sent to it; its pictures and files are not lists.
  if (SEND_ONLY_KINDS.has(chat.kind) || chat.sendOnly) return; // a teammate's LANDJA18: offers only, no lists (12/16)
  // RXO's chat sends spreadsheets: its pictures are only the files' previews, never lists.
  const images = chat.kind === 'rxo' ? [] : pickListImages(await readPageImages(page));
  // Gmail loads only the newest messages; with offers going into the same chat all day (40 between 12:56 and
  // 2:17 PM on 12/14) the lists were above what was loaded and the bot saw 0 files. The chat is scrolled
  // up until a file read before shows again (so everything below it is on the page), then back down next time.
  await scrollChat(page, 'bottom');
  let sheets = pickSpreadsheets(await readPageFiles(page));
  if (chat.kind === 'rxo' && seen.started.has(chat.url)) {
    for (let step = 0; step < SCROLL_UP_STEPS && !sheets.some(item => seen.keys.has(item.key)); step += 1) {
      if (!(await scrollChat(page, 'top'))) break;
      await page.waitForTimeout(1500);
      sheets = pickSpreadsheets(await readPageFiles(page));
    }
  }
  if (!sheets.length) await writeFileDebug(page, chat);
  // What the bot sees, logged when it changes (12/14: lists were missed and nothing said why).
  const pageNote = `${sheets.length} file(s), newest ${sheets.length ? `"${sheets[sheets.length - 1].fileName}" (${seen.keys.has(sheets[sheets.length - 1].key) ? 'seen' : 'not seen'})` : '-'}`;
  if (lastPageNote.get(chat.url) !== pageNote) {
    lastPageNote.set(chat.url, pageNote);
    log(`${chat.name}: on the page: ${pageNote}`);
  }
  // Single loads posted as messages (RXO's chat only).
  const loadMessages = chat.kind === 'rxo' ? await readLoadMessages(page) : [];
  // Load messages already in the chat before this kind was read (2026-11-27) count as seen.
  const loadsStartKey = `${chat.url}|loads`;
  if (!seen.started.has(loadsStartKey)) {
    loadMessages.forEach(item => seen.keys.add(item.key));
    seen.started.add(loadsStartKey);
    writeSeen(seen);
    if (seen.started.has(chat.url)) log(`${chat.name}: first look at single-load messages, ${loadMessages.length} already there are skipped.`);
  }
  if (!seen.started.has(chat.url)) {
    [...images, ...sheets].forEach(item => seen.keys.add(item.key));
    // Remember the pictures already there by content too (their addresses change).
    for (const image of images) {
      try { seen.keys.add(pictureContentKey((await downloadImage(context, image)).bytes)); } catch { /* address key only */ }
    }
    seen.started.add(chat.url);
    writeSeen(seen);
    log(`${chat.name}: first look, ${images.length} picture(s), ${sheets.length} spreadsheet(s) and ${loadMessages.length} single-load message(s) already there are skipped. New ones go to the TMS.`);
    return;
  }
  // Only items below the last one already seen are new; older history Gmail loads above them
  // is marked seen and never sent.
  // fallback(item): when NO item on the page was seen before (Daniel 2026-12-14: the 12:56 PM big list and $$$
  // were never picked up - offers and chatter had pushed the 11:21 files out of what Gmail loads, so the
  // whole page counted as old history), the items that pass it are new anyway (RXO files by the time in their name).
  const takeNew = (items, isSeen, keysOf, fallback = null) => {
    let fresh = newAfterLastSeen(items, isSeen);
    if (!fresh.length && fallback && items.length && !items.some(isSeen)) {
      fresh = items.filter(item => !isSeen(item) && fallback(item));
      if (fresh.length) log(`${chat.name}: no file seen before is on the page any more; ${fresh.length} recent one(s) taken by the time in their name.`);
    }
    let changed = false;
    for (const item of items) {
      if (!fresh.includes(item) && !isSeen(item)) { keysOf(item).forEach(key => seen.keys.add(key)); changed = true; }
    }
    if (changed) writeSeen(seen);
    return fresh;
  };
  const newLoads = takeNew(loadMessages, item => seen.keys.has(item.key), item => [item.key]);
  const newSheets = takeNew(sheets, item => seen.keys.has(item.key), item => [item.key], item => isRecentExportName(item.fileName, Date.now(), NEW_FILE_HOURS));
  if (Date.now() - botStartedAt > REREAD_AFTER_MS) {
    for (const sheet of sheets) {
      const marker = `reread|${sheet.fileName}`;
      if (!REREAD_FILES.includes(sheet.fileName) || seen.started.has(marker) || newSheets.includes(sheet)) continue;
      seen.started.add(marker);
      writeSeen(seen);
      newSheets.push(sheet);
      log(`${chat.name}: reading "${sheet.label}" (${sheet.fileName}) once more.`);
    }
  }
  // Pictures by content (their addresses change on every page load); each address is
  // downloaded once per run.
  for (const image of images) {
    if (!contentKeyByAddress.has(image.key)) {
      try { contentKeyByAddress.set(image.key, pictureContentKey((await downloadImage(context, image)).bytes)); } catch { /* try again next check */ }
    }
    image.contentKey = contentKeyByAddress.get(image.key) || '';
  }
  const newImages = takeNew(images.filter(image => image.contentKey),
    image => seen.keys.has(image.contentKey) || seen.keys.has(image.key), image => [image.key, image.contentKey]);

  for (const message of newLoads) {
    try {
      const name = addToInbox(Buffer.from(message.text, 'utf8'), 'text/plain', {
        type: 'load', chat: chat.name, kind: chat.kind, label: `Load ${message.loadNumber}`, key: message.key
      });
      log(`${chat.name}: new single load ${message.loadNumber}, saved for the TMS (${name}).`);
    } catch (error) {
      log(`${chat.name}: could not save load message ${message.loadNumber}: ${error.message}. It is skipped.`);
    }
    seen.keys.add(message.key);
    writeSeen(seen);
  }
  // A file posted right below a named list with no name of its own is the same list's next
  // part (Daniel 2026-11-27: "the panels list comes in two different spreadsheets"): the parts
  // go to the TMS as ONE list, since a second part on its own would replace the first. The
  // newest file waits one check, in case its second part is still being posted.
  const groups = groupSheetParts(sheets, newSheets);
  const newest = sheets[sheets.length - 1];
  const lastGroup = groups[groups.length - 1];
  if (lastGroup && newest && lastGroup.sheets.includes(newest) && !sheetHeldOnce.has(newest.key)) {
    sheetHeldOnce.add(newest.key);
    groups.pop();
  }
  for (const group of groups) {
    const first = group.sheets[0];
    const names = group.sheets.map(sheet => sheet.fileName).join(' + ');
    try {
      const name = await saveSheetGroup(context, page, chat, group);
      log(`${chat.name}: new spreadsheet ${group.label ? `"${group.label}" ` : ''}(${names})${first.sender ? ` from ${first.sender}` : ''}, saved for the TMS (${name}).`);
      sheetFailures.delete(first.key);
    } catch (error) {
      // Tried again on the next checks (a list later in the chat waits, so the order holds and
      // nothing above the newest saved list is taken for old history). Skipped after 5 tries.
      const tries = (sheetFailures.get(first.key) || 0) + 1;
      sheetFailures.set(first.key, tries);
      if (tries < SHEET_TRIES) {
        log(`${chat.name}: could not save spreadsheet ${names} (try ${tries} of ${SHEET_TRIES}): ${error.message}. Trying again on the next check.`);
        break;
      }
      log(`${chat.name}: could not save spreadsheet ${names} after ${SHEET_TRIES} tries: ${error.message}. It is skipped; import it by hand.`);
      sheetFailures.delete(first.key);
    }
    group.sheets.forEach(sheet => seen.keys.add(sheet.key));
    writeSeen(seen);
  }
  for (const image of newImages) {
    try {
      const { bytes, type, preview } = await downloadImage(context, image);
      seen.keys.add(image.contentKey);
      const name = addToInbox(bytes, type, { ...image, chat: chat.name, kind: chat.kind, preview });
      log(`${chat.name}: new picture${image.sender ? ` from ${image.sender}` : ''}, saved for the TMS (${name})${preview ? ' - only the small preview could be saved' : ''}.`);
    } catch (error) {
      // Tried again on the next checks (it used to be skipped at once, so a list was lost).
      const tries = (pictureTries.get(image.key) || 0) + 1;
      pictureTries.set(image.key, tries);
      if (tries < PICTURE_TRIES) {
        log(`${chat.name}: could not save a new picture (try ${tries} of ${PICTURE_TRIES}): ${error.message}. Trying again on the next check.`);
        continue;
      }
      log(`${chat.name}: could not save a new picture after ${PICTURE_TRIES} tries: ${error.message}. Copy it from Google Chat and paste it in the TMS.`);
    }
    seen.keys.add(image.key);
    writeSeen(seen);
  }
}

async function main() {
  const config = readChatConfig();
  if (!config.enabled) {
    log('The Google Chat bot is OFF. To turn it on, set "enabled": true and paste each chat\'s address in bot/chat-bot-config.json.');
    writeChatStatus('off', 'Turned off in bot/chat-bot-config.json');
    return;
  }
  if (config.missing.length) log(`No address yet for: ${config.missing.join(', ')} (not watched until it is added).`);
  const { chromium } = require('playwright');
  writeChatStatus('starting', 'Opening Google Chat');
  const { context, page: firstPage } = await openChatBrowser(chromium, config.chats[0].url);
  // Test:  node chat-bot.js --test-download <folder>   lists the first chat's spreadsheets with
  // their list names and saves only the newest one into <folder>. Nothing goes to the TMS.
  // Recover:  node chat-bot.js --recover <text>   sends every RXO-chat spreadsheet whose file name
  // contains <text> to the TMS inbox, as if it had just come in (2026-11-27: lists missed while
  // the window was stuck). Then it closes.
  const recoverAt = process.argv.indexOf('--recover');
  if (recoverAt >= 0) {
    const match = String(process.argv[recoverAt + 1] || '');
    const chat = config.chats.find(item => item.kind === 'rxo') || config.chats[0];
    if (firstPage.url() !== chat.url) await firstPage.goto(chat.url, { waitUntil: 'domcontentloaded' }).catch(() => {});
    await firstPage.waitForTimeout(8000);
    const seen = readSeen();
    const onPage = pickSpreadsheets(await readPageFiles(firstPage));
    log(`Recover: the chat shows ${onPage.length} spreadsheet(s); newest: ${onPage.slice(-6).map(sheet => `"${sheet.label || '?'}" ${sheet.fileName}`).join(' | ')}`);
    const wanted = onPage.filter(sheet => match && sheet.fileName.includes(match));
    for (const sheet of wanted) {
      try {
        const bytes = await downloadSpreadsheet(context, sheet, firstPage);
        const repeat = sameAsEarlierSheet(bytes, sheet.fileName);
        if (repeat) throw new Error(`the download gave ${repeat} again`);
        rememberSheetBytes(bytes, sheet.fileName);
        const name = addToInbox(bytes, '', { ...sheet, chat: chat.name, kind: chat.kind });
        log(`Recover: "${sheet.label || '(no name above)'}" (${sheet.fileName}) saved for the TMS (${name}).`);
      } catch (error) {
        log(`Recover: could not save ${sheet.fileName}: ${error.message}`);
      }
      seen.keys.add(sheet.key);
      writeSeen(seen);
    }
    log(`Recover: ${wanted.length} spreadsheet(s) matched "${match}".`);
    await context.close();
    return;
  }
  // Practice:  node chat-bot.js --practice-send rxo "text"   types the text in that chat's message
  // box WITHOUT pressing Enter, saves a picture to chat-practice.png, then clears the box.
  const practiceAt = process.argv.indexOf('--practice-send');
  if (practiceAt >= 0) {
    const kind = process.argv[practiceAt + 1];
    const text = process.argv[practiceAt + 2] || 'Practice message (not sent)';
    const chat = config.chats.find(item => item.kind === kind);
    if (!chat) throw new Error(`No ${kind} chat in chat-bot-config.json`);
    if (firstPage.url() !== chat.url) await firstPage.goto(chat.url, { waitUntil: 'domcontentloaded' }).catch(() => {});
    await firstPage.waitForTimeout(8000);
    await typeInChat(firstPage, text, { send: false });
    await firstPage.waitForTimeout(1000);
    await firstPage.screenshot({ path: path.join(__dirname, 'chat-practice.png') });
    const box = await findComposeBox(firstPage);
    if (box) await box.fill('');
    log(`Practice: typed in ${chat.name} without sending; picture saved to chat-practice.png; box cleared.`);
    await context.close();
    return;
  }
  const testAt = process.argv.indexOf('--test-download');
  if (testAt >= 0) {
    const fs = require('fs');
    const folder = process.argv[testAt + 1];
    // The RXO chat when there is one (it has the spreadsheets and single loads).
    const testChat = config.chats.find(chat => chat.kind === 'rxo') || config.chats[0];
    if (firstPage.url() !== testChat.url) await firstPage.goto(testChat.url, { waitUntil: 'domcontentloaded' }).catch(() => {});
    await firstPage.waitForTimeout(8000);
    const sheets = pickSpreadsheets(await readPageFiles(firstPage));
    log(`Test: ${sheets.length} spreadsheet(s) in ${testChat.name}:`);
    sheets.forEach(sheet => log(`  "${sheet.label || '(no name above)'}"  ${sheet.fileName}`));
    const loadMessages = await readLoadMessages(firstPage);
    log(`Test: ${loadMessages.length} single-load message(s): ${loadMessages.map(item => item.loadNumber).join(', ')}`);
    if (loadMessages[0]) log(`Test: first one reads as:\n${loadMessages[0].text}`);
    if (sheets.length && folder) {
      const newest = sheets[sheets.length - 1];
      const bytes = await downloadSpreadsheet(context, newest, firstPage);
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, newest.fileName), bytes);
      log(`Test: saved ${newest.fileName} (${bytes.length} bytes) to ${folder}`);
    }
    await context.close();
    return;
  }
  context.on('close', () => { log('The Chat bot window was closed.'); process.exit(0); });
  const tabs = [];
  for (const chat of config.chats) {
    const page = tabs.length === 0 ? firstPage : await context.newPage();
    if (page.url() !== chat.url) await page.goto(chat.url, { waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForTimeout(8000);
    tabs.push({ chat, page });
    log(`Watching ${chat.name}: ${chat.url}`);
  }

  const seen = readSeen();
  rememberSavedPictures(seen);
  const forgotten = forgetMissedFiles(seen);
  if (forgotten) log(`Reading again ${forgotten} RXO file(s) from 12/14 12-2 PM that were skipped by mistake.`);
  startOfferSender(context, tabs);
  startStuckGuard();
  let lastReload = Date.now();
  let failingSince = 0;
  for (;;) {
    try {
      if (!readChatConfig().enabled) {
        log('Turned off in bot/chat-bot-config.json. Closing.');
        writeChatStatus('off', 'Turned off in bot/chat-bot-config.json');
        await context.close();
        return;
      }
      trimChatMemory();
      const reload = Date.now() - lastReload > RELOAD_MS;
      let chatFailed = '';
      for (const tab of tabs) {
        // A long check (scrolling up, several downloads) is not a bot that is down: the status says it is working.
        step(`${tab.chat.name}: opening its tab`);
        writeChatStatus('running', `Checking ${tab.chat.name}`, Date.now(), failingSince ? { failingSince } : {});
        if (tab.page.isClosed()) {
          log(`${tab.chat.name}: its tab was closed; opening it again.`);
          tab.page = await context.newPage();
          await tab.page.goto(tab.chat.url, { waitUntil: 'domcontentloaded' }).catch(() => {});
          await tab.page.waitForTimeout(8000);
          await waitForSignIn(tab.page);
        }
        if (reload) {
          step(`${tab.chat.name}: reloading the chat`);
          await tab.page.goto(tab.chat.url, { waitUntil: 'domcontentloaded' }).catch(() => {});
          await waitForSignIn(tab.page);
        }
        step(`${tab.chat.name}: bringing its tab to the front`);
        // In front before it is read (Daniel 2026-12-14: the 12:56 PM RXO lists were never picked up after the
        // offers got their own sending tab): Google Chat may not update a tab that is behind another one.
        await tab.page.bringToFront().catch(() => {});
        await tab.page.waitForTimeout(3000);
        try {
          step(`${tab.chat.name}: reading the chat for new lists`);
          await checkChat(context, tab, seen);
          step(`${tab.chat.name}: reading its reply threads`);
          if (tab.chat.kind === 'rxo' && !tab.chat.sendOnly) await checkReplyThreads(context, tab, seen);
        } catch (error) {
          log(`${tab.chat.name}: check failed: ${error.message}`);
          chatFailed = `${tab.chat.name}: ${error.message}`;
        }
      }
      step('waiting for the next check');
      if (reload) lastReload = Date.now();
      if (chatFailed) {
        if (!failingSince) failingSince = Date.now();
        writeChatStatus('running', `Last check failed: ${chatFailed}`, Date.now(), { failingSince });
        await new Promise(resolve => setTimeout(resolve, CHECK_MS));
        continue;
      }
      failingSince = 0;
      writeChatStatus('running', `Watching ${tabs.map(tab => tab.chat.name).join(' and ')} · last check ${new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`);
    } catch (error) {
      // Signed out: close; the watchdog starts the bot again and it asks for the sign-in.
      if (/signed the Chat bot out/.test(error.message)) throw error;
      log(`Check failed: ${error.message}`);
      step('waiting for the next check (the last one failed)');
      if (!failingSince) failingSince = Date.now();
      writeChatStatus('running', `Last check failed: ${error.message}`, Date.now(), { failingSince });
    }
    await new Promise(resolve => setTimeout(resolve, CHECK_MS));
  }
}

if (require.main === module) {
  main().catch(error => {
    log(`Google Chat bot stopped: ${error.message}`);
    try { writeChatStatus('blocked', error.message); } catch { /* exit anyway */ }
    process.exit(1);
  });
}

module.exports = { rateConOrder, splitQuotedOffer, extractChatMessages, judgeChatMessages, repliesAfterOffer, step, stuckAt, STUCK_MS, replyCountOf, isRecentExportName, sameAsEarlierSheet, rememberSheetBytes, pickListImages, imageKey, fullSizeUrl, pickSpreadsheets, attachmentId, spreadsheetDownloadUrl, pickListLabel, isSignedInUrl, newAfterLastSeen, groupSheetParts, mergeSheetParts };
