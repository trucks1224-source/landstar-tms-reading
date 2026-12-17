// Para rate confirmations, accepted with ONE click per load in the TMS (Daniel's video 12/16; he chose "one click each").
// The TMS lists Para's "Rate Confirmation for order: <order>" emails for booked Para loads; when Daniel clicks Accept on one,
// it is queued here (POST /para-accept) and the helper bot:
//   opens the link (only https://services.goptls.com/dp/dpeforms?eN=...), types "Daniel" in Signature, the driver's name and
//   cell, tractor # and trailer #, chooses Accept, and clicks SUBMIT, as in the video. It reads every box back first: if any
//   box is missing or did not take its value, nothing is submitted and a picture is saved.
// The result (Para's confirmation number, or why not) goes back to the TMS as a MercuryGate-style result.
// Never runs without Daniel's click: there is no automatic path. Tested in para-accept.test.js.
const fs = require('fs');
const path = require('path');

const QUEUE_FILE = process.env.PARA_ACCEPT_QUEUE || path.join(__dirname, 'para-accept-queue.json');
const SHOTS_DIR = path.join(__dirname, 'mercurygate-shots');
const SIGNATURE = 'Daniel';
// Para's form, and AMERI's (12/17: the same McLeod eForm on Ameri-Co's own address).
const LINK = /^https:\/\/(?:services\.goptls\.com|tms-aioe\.loadtracking\.com:5690)\/dp\/dpeforms\?eN=[A-Za-z0-9]{4,64}$/;

const readQueue = (file = QUEUE_FILE) => { try { const list = JSON.parse(fs.readFileSync(file, 'utf8')); return Array.isArray(list) ? list : []; } catch { return []; } };
const writeQueue = (list, file = QUEUE_FILE) => { const temp = `${file}.${process.pid}.tmp`; fs.writeFileSync(temp, JSON.stringify(list, null, 1)); fs.renameSync(temp, file); };

// One accept request from the TMS -> the queue entry, or an error. Everything is checked here, so a bad request never opens a page.
function cleanRequest(input) {
  const order = String(input?.order || '').trim();
  const url = String(input?.url || '').trim();
  const driver = String(input?.driver || '').trim().slice(0, 60);
  const cell = String(input?.cell || '').replace(/[^\d]/g, '');
  const tractor = String(input?.tractor || '').trim().slice(0, 20);
  const trailer = String(input?.trailer || '').trim().slice(0, 20);
  if (!/^\d{7}$/.test(order)) throw new Error('The Para order number is missing.');
  if (!LINK.test(url)) throw new Error('That is not a Para rate confirmation link.');
  if (!driver || cell.length < 10 || !tractor) throw new Error('The load needs the driver name, driver cell and tractor # first.');
  const phone = cell.length === 11 && cell.startsWith('1') ? cell.slice(1) : cell.slice(0, 10);
  return { order, url, driver, cell: `${phone.slice(0, 3)}-${phone.slice(3, 6)}-${phone.slice(6, 10)}`, tractor, trailer, customer: String(input?.customer || ''), loadId: String(input?.loadId || order), at: Date.now() };
}
function queueParaAccept(input, file = QUEUE_FILE) {
  const entry = cleanRequest(input);
  const list = readQueue(file).filter(item => item.order !== entry.order);
  list.push(entry);
  writeQueue(list, file);
  return entry;
}
const hasParaAccept = (file = QUEUE_FILE) => readQueue(file).length > 0;

// Fills the form like the video. Boxes are found by their labels ("Driver Name:", "Driver Cell:", "Tractor #:", "Trailer #:",
// "Signature:") and the radio by "Accept". -> { confirmation } or throws (nothing submitted).
// The order number on the page: in its text, or (12/17, 2296909: Para's form shows the rate confirmation as a picture, so the
// number is not in the text at all) read from a picture of the page with the PDF reader. -> true when it is there.
async function pageShowsOrder(page, order, { readPicture = png => require('./ratecon').ocr(png) } = {}) {
  const body = await page.locator('body').innerText().catch(() => '');
  if (body.includes(order)) return true;
  const png = await page.screenshot({ fullPage: true }).catch(() => null);
  if (!png) return false;
  const text = await readPicture(png).catch(() => '');
  return String(text).replace(/\s+/g, '').includes(order);
}

async function acceptOnPage(page, job, { submit = true, readPicture } = {}) {
  await page.goto(job.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(2500);
  const body = await page.locator('body').innerText().catch(() => '');
  // Already answered (12/17, AMERI 2556212: "Your link has been previously accepted on 12/15/2026 08:08a"): done, nothing to sign.
  const before = body.match(/previously accepted on\s*([^\n]+)/i);
  if (before) return { alreadyAccepted: true, when: before[1].trim().slice(0, 40) };
  if (!(await pageShowsOrder(page, job.order, readPicture ? { readPicture } : {}))) {
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS_DIR, `para-${job.order}-no-order.png`), fullPage: true }).catch(() => {});
    throw new Error(`The page does not show order ${job.order}; nothing was submitted (picture saved).`);
  }
  if (/has been submitted|Accepted/i.test(body) && !/Signature/i.test(body)) throw new Error('This rate confirmation was already answered; nothing was submitted.');
  // The input that follows a label's words in the page, marked so it can be filled.
  // Each box by its name on the McLeod form (drname, drcell, tractor, trailer: 12/17, the real Para and AMERI pages list their
  // boxes in another order than their labels, so "the box after the label" could be the wrong one); otherwise the drawn box
  // on the label's row, right of it (or just under it). The signature box has no fixed name: found by its label's position.
  const mark = await page.evaluate(({ labels, names }) => {
    const drawn = el => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 2 && r.height > 2 && cs.visibility !== 'hidden' && cs.display !== 'none' && !el.disabled && !el.readOnly; };
    const boxes = [...document.querySelectorAll('input, textarea')].filter(el => !['hidden', 'radio', 'checkbox', 'submit', 'button'].includes(el.type) && drawn(el));
    const textNodes = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) textNodes.push(walker.currentNode);
    const rectOf = node => { const range = document.createRange(); range.selectNodeContents(node); return range.getBoundingClientRect(); };
    const used = new Set();
    const out = {};
    const nearLabel = re => {
      const node = textNodes.find(n => re.test(n.textContent.trim()));
      if (!node) return null;
      const lr = rectOf(node);
      const middle = lr.top + lr.height / 2;
      const score = el => {
        const r = el.getBoundingClientRect();
        const dy = r.top + r.height / 2 - middle;
        if (Math.abs(dy) < 14 && r.left >= lr.right - 4) return r.left - lr.right;
        if (dy > 0 && dy < 60 && r.left >= lr.left - 20 && r.left <= lr.right + 40) return 500 + dy;
        return Infinity;
      };
      return boxes.filter(el => !used.has(el)).map(el => [el, score(el)]).filter(([, d]) => d < Infinity).sort((a, b) => a[1] - b[1])[0]?.[0] || null;
    };
    // The first unused box after the label's words in the page (how the signature was found before 12/17 11:31).
    const afterLabel = re => {
      const node = textNodes.find(n => re.test(n.textContent.trim()));
      return node ? boxes.find(el => !used.has(el) && (node.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) || null : null;
    };
    for (const [key, pattern] of Object.entries(labels)) {
      const named = names[key] ? boxes.find(el => el.name && el.name.toLowerCase() === names[key]) : null;
      const re = new RegExp(pattern, 'i');
      // The signature (Daniel 12/17, Para 2298551: "Could not find signature" once it was found by position only): by position,
      // then a box named for it (sign...), then the first box after its label.
      const box = named || nearLabel(re)
        || (key === 'signature' ? boxes.find(el => !used.has(el) && /sign/i.test(`${el.name} ${el.id}`)) || afterLabel(re) : null);
      if (box && !used.has(box)) { used.add(box); box.setAttribute('data-tms', key); out[key] = true; }
    }
    const radios = [...document.querySelectorAll('input[type=radio]')].filter(drawn);
    const accept = radios.find(el => /^A(_RDB|$)/i.test(el.value)) || radios.find(el => /accept/i.test(`${el.value} ${el.id} ${(el.labels?.[0]?.innerText) || ''} ${el.nextSibling?.textContent || ''}`) && !/decline|^D(_RDB|$)/i.test(`${el.value} ${el.id}`));
    if (accept) { accept.setAttribute('data-tms', 'accept'); out.accept = true; }
    const button = [...document.querySelectorAll('input[type=submit], input[type=button], button')].find(el => /submit/i.test(el.value || el.innerText || ''));
    if (button) { button.setAttribute('data-tms', 'submit'); out.submit = true; }
    return out;
  }, { labels: { driver: '^Driver Name:?$', cell: '^Driver Cell:?$', tractor: '^Tractor #?:?$', trailer: '^Trailer #?:?$', signature: '^(Please Sign|Signature):?$' }, names: { driver: 'drname', cell: 'drcell', tractor: 'tractor', trailer: 'trailer' } });
  const missing = ['signature', 'driver', 'cell', 'tractor', 'accept', 'submit'].filter(key => !mark[key]);
  const shot = name => { fs.mkdirSync(SHOTS_DIR, { recursive: true }); const file = path.join(SHOTS_DIR, `para-${job.order}-${name}.png`); return page.screenshot({ path: file, fullPage: true }).then(() => file, () => ''); };
  if (missing.length) { await shot('not-found'); throw new Error(`Could not find ${missing.join(', ')} on Para's form; nothing was submitted (picture saved).`); }
  const values = { signature: SIGNATURE, driver: job.driver, cell: job.cell, tractor: job.tractor, ...(job.trailer && mark.trailer ? { trailer: job.trailer } : {}) };
  try {
    for (const [key, value] of Object.entries(values)) {
      const box = page.locator(`[data-tms="${key}"]`).first();
      await box.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
      // Something drawn over the box (the rate confirmation picture) blocks a real click: the box is focused directly then.
      await box.click({ timeout: 5000 }).catch(() => box.focus());
      await box.fill('', { timeout: 5000 });
      await box.pressSequentially(String(value), { delay: 30, timeout: 15000 });
    }
    await page.locator('[data-tms="accept"]').first().check({ force: true, timeout: 5000 });
  } catch (error) {
    await shot('typing');
    throw new Error(`Could not type into Para's form (${String(error.message).split('\n')[0]}); nothing was submitted (picture saved).`);
  }
  // Read back: every box holds its value and Accept is chosen, or nothing is submitted.
  for (const [key, value] of Object.entries(values)) {
    const now = await page.locator(`[data-tms="${key}"]`).first().inputValue().catch(() => '');
    if (now.trim() !== String(value).trim()) { await shot('not-filled'); throw new Error(`Para's ${key} box did not take "${value}"; nothing was submitted (picture saved).`); }
  }
  if (!(await page.locator('[data-tms="accept"]').first().isChecked().catch(() => false))) { await shot('not-accepted'); throw new Error('Accept could not be chosen; nothing was submitted (picture saved).'); }
  await shot('filled');
  if (!submit) return { practice: true };
  await page.locator('[data-tms="submit"]').first().click();
  await page.waitForLoadState('domcontentloaded').catch(() => {});
  await page.waitForTimeout(3000);
  const after = await page.locator('body').innerText().catch(() => '');
  const confirmation = after.match(/Confirmation:\s*(\d+)\s*Accepted/i)?.[1] || '';
  if (!confirmation) { await shot('after-submit'); throw new Error('Submitted, but Para\'s page did not show a confirmation number. Check the email from Para (picture saved).'); }
  return { confirmation };
}

// The helper bot's turn: the oldest request, once. Its result goes to the TMS.
async function runNextParaAccept(context, { log = console.log, report = require('./status-server').reportMercuryGateResult, file = QUEUE_FILE } = {}) {
  const list = readQueue(file);
  const job = list[0];
  if (!job) return false;
  writeQueue(list.slice(1), file); // taken off first: a request is never sent twice
  const page = await context.newPage();
  try {
    const who = /^\s*ameri/i.test(String(job.customer || '')) ? 'AMERI' : 'Para';
    log(`  ${who} rate confirmation ${job.order}: accepting for ${job.driver} (tractor ${job.tractor})...`);
    const result = await acceptOnPage(page, job);
    if (result.alreadyAccepted) {
      log(`  ${who} rate confirmation ${job.order}: already accepted (${result.when}); nothing signed.`);
      report({ customer: job.customer, loadId: job.loadId, step: 'paraAccept', ok: true, alreadyAccepted: true, confirmation: '', message: `${who} rate confirmation for order ${job.order} was already accepted (${result.when}); nothing was signed.` });
      return true;
    }
    const { confirmation } = result;
    log(`  ${who} rate confirmation ${job.order}: accepted, confirmation ${confirmation}.`);
    report({ customer: job.customer, loadId: job.loadId, step: 'paraAccept', ok: true, confirmation, message: `${who} rate confirmation for order ${job.order} accepted (confirmation ${confirmation}).` });
  } catch (error) {
    const who = /^\s*ameri/i.test(String(job.customer || '')) ? 'AMERI' : 'Para';
    log(`  ! ${who} rate confirmation ${job.order}: ${error.message}`);
    report({ customer: job.customer, loadId: job.loadId, step: 'paraAccept', ok: false, message: `${who} rate confirmation for order ${job.order} was not accepted: ${error.message}` });
  } finally {
    await page.close().catch(() => {});
  }
  return true;
}

module.exports = { cleanRequest, queueParaAccept, hasParaAccept, runNextParaAccept, acceptOnPage, pageShowsOrder, readQueue, QUEUE_FILE, LINK, SIGNATURE };
