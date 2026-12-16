// RXO's rate confirmation ("Load Confirmation"), for the delivery stop in MercuryGate (Daniel 2026-12-15,
// his recording: the drop is "TBD" until he types the receiver's name and street address by hand).
//
// RXO emails "RXO - Rate Confirmation - Load <#> ... - Tracking Required for Full Load Details" at booking:
// that PDF has no street address ("Rate_without_Ref_No_&_Street_Address..."). Once tracking is accepted a
// second email comes (same subject without "Tracking Required") and its PDF has the stops in full. The
// email only links to RXO's page (carrier.rxoconnect.rxo.com/rate-confirmation?id=...), which shows the PDF
// in a pdf.js viewer; the bot opens that page and reads the PDF's words with their positions.
//
// The stop table ("STOP DETAIL": Type | Scheduled Arrival | Scheduled Departure | Name and Address |
// Commodity | Weight | Reference #) centers the name and address lines in their column, and both wrap
// ("CAMERON ASHLEY / BUILDING / PRODUCTS", "50 IVES PLACE UNIT / B", "Grand Prairie, TX / 75050"), so the
// column is found by position, not by reading the page top to bottom.
const fs = require('fs');
const path = require('path');

const TMS_EMAIL_URL = 'http://127.0.0.1:5173/api/paramount-email';
const RATECON_HOST = /^https:\/\/carrier\.rxoconnect\.rxo\.com\/rate-confirmation\?id=[\w-]+$/;

const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
const center = item => item.x + item.w / 2;
const fullYear = date => {
  const match = String(date).match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  return match ? `${match[1].padStart(2, '0')}/${match[2].padStart(2, '0')}/${match[3].length === 2 ? `20${match[3]}` : match[3]}` : '';
};

// The lines of one stop's "Name and Address" cell -> { name, address, city, state, zip }.
function splitNameAddress(lines) {
  const rows = lines.map(clean).filter(Boolean);
  // "New Haven, CT 06511", or "Grand Prairie, TX" with the ZIP on the next line.
  let cityAt = -1;
  for (let i = rows.length - 1; i >= 0 && cityAt < 0; i -= 1) {
    if (/,\s*[A-Z]{2}(\s+\d{5}(-\d{4})?)?$/.test(rows[i])) cityAt = i;
  }
  if (cityAt < 0) return { name: '', address: '', city: '', state: '', zip: '' };
  const place = [rows[cityAt], ...rows.slice(cityAt + 1)].join(' ').match(/^(.*?),\s*([A-Z]{2})\s+(\d{5})(?:-\d{4})?\b/);
  const before = rows.slice(0, cityAt);
  // The street starts at the first line (after the name's first) that begins with a number or a PO Box;
  // when none does, the last line is the street.
  let streetAt = before.findIndex((row, i) => i > 0 && /^(\d|P\.?\s?O\.?\s+BOX\b)/i.test(row));
  if (streetAt < 0) streetAt = before.length > 1 ? before.length - 1 : -1;
  return {
    name: streetAt < 0 ? '' : clean(before.slice(0, streetAt).join(' ')),
    address: streetAt < 0 ? '' : clean(before.slice(streetAt).join(' ')),
    city: clean(place?.[1]), state: place?.[2] || '', zip: place?.[3] || ''
  };
}

// pages: [[{ x, y, w, str }, ...], ...] (pdf.js text items: x/y of the text's left end, y grows upward).
// -> { order, pickup, drop, stops } or { waiting: true, message } (no street address in this PDF yet)
//    or { error }.
// Daniel 2026-12-16: "if there's multiple boxes that say SO but it has the same delivery name and delivery address it just means
// it has one pick one drop, it just multiple PO numbers". Back-to-back SO rows with the same name, street and ZIP are one drop:
// its numbers together (no repeats), the earliest arrival and the latest end.
function mergeSameDrops(drops) {
  const key = stop => [stop.name, stop.address, stop.zip].map(value => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '')).join('|');
  const merged = [];
  for (const stop of drops) {
    const previous = merged[merged.length - 1];
    if (previous && key(previous) === key(stop)) {
      previous.references = [...new Set([...previous.references, ...stop.references])];
      if (stop.late) previous.late = stop.late;
      continue;
    }
    merged.push({ ...stop, references: [...(stop.references || [])] });
  }
  return merged;
}

function parseRxoRateCon(pages) {
  const all = (pages || []).flat();
  const order = all.map(item => String(item.str).match(/^LZ(\d{6,})$/)?.[1]).find(Boolean) || '';
  const stops = [];
  for (const items of pages || []) {
    const types = items.filter(item => /^(PU|SO)$/.test(clean(item.str)) && item.x < 50).sort((a, b) => b.y - a.y);
    if (!types.length) continue;
    const head = text => items.find(item => clean(item.str) === text);
    const nameHead = head('Name and Address');
    const nameCenter = nameHead ? center(nameHead) : 211;
    const departureX = items.find(item => clean(item.str) === 'Departure')?.x ?? 112;
    const referenceX = (items.filter(item => clean(item.str) === 'Reference #').sort((a, b) => a.y - b.y)[0]?.x ?? 548) - 35;
    types.forEach((type, i) => {
      // The stop's band: from its "PU"/"SO" down to the next stop, or to the next heading at the left edge.
      const below = types[i + 1]?.y ?? Math.max(0, ...items.filter(item => item.y < type.y - 8 && item.x < 30).map(item => item.y));
      const band = items.filter(item => item.y <= type.y + 4 && item.y > below + 4);
      const byLine = list => [...list].sort((a, b) => b.y - a.y || a.x - b.x);
      const place = splitNameAddress(byLine(band.filter(item => Math.abs(center(item) - nameCenter) <= 8)).map(item => item.str));
      const arrival = byLine(band.filter(item => item.x > 50 && item.x < departureX - 5)).map(item => clean(item.str)).join(' ');
      const dates = [...arrival.matchAll(/\b\d{1,2}\/\d{1,2}\/(?:\d{4}|\d{2})\b/g)].map(match => fullYear(match[0]));
      const times = [...arrival.matchAll(/\b(\d{1,2}):(\d{2})\b/g)].map(match => `${match[1].padStart(2, '0')}:${match[2]}`);
      const refLines = new Map();
      band.filter(item => item.x >= referenceX).forEach(item => refLines.set(Math.round(item.y), [...(refLines.get(Math.round(item.y)) || []), item]));
      const lines = [...refLines.entries()].sort((a, b) => b[0] - a[0]).map(([, list]) => clean(byLine(list).map(item => item.str).join(' ')));
      // A long number wraps onto the next line ("OH 08:00-16:00,00:" / "00-00:00", 12/16): a line without its own two-letter code
      // belongs to the line above.
      const references = lines.reduce((all, line) => (all.length && !/^[A-Z]{2}\s/.test(line) ? [...all.slice(0, -1), all[all.length - 1] + line] : [...all, line]), []);
      stops.push({
        kind: clean(type.str) === 'PU' ? 'pickup' : 'drop', ...place,
        // One time is an appointment: early = late (Daniel sets 08:00 - 08:00, not MercuryGate's 08:01).
        early: dates[0] && times[0] ? { date: dates[0], time: times[0] } : null,
        late: dates[0] && times[0] ? { date: dates[dates.length - 1], time: times[times.length - 1] } : null,
        references
      });
    });
  }
  if (!stops.length) return { error: 'Could not find the stops on the RXO rate confirmation.', order };
  if (stops.every(stop => !stop.address)) {
    return { waiting: true, order, message: 'RXO has not sent the full rate confirmation yet (no street addresses until tracking is accepted).' };
  }
  const pickups = stops.filter(stop => stop.kind === 'pickup');
  const drops = mergeSameDrops(stops.filter(stop => stop.kind === 'drop'));
  // One pickup; one or more deliveries (12/16: the extra ones are added with Append New Drop).
  if (pickups.length !== 1 || !drops.length) {
    return { error: `The RXO rate confirmation has ${pickups.length} pickup(s) and ${drops.length} delivery stop(s); only one pickup is filled automatically.`, order, stops };
  }
  const [pickup] = pickups;
  const drop = drops[drops.length - 1];
  const missing = [];
  if (!order) missing.push('load number');
  if (drops.some(item => !item.name || !item.address || !item.zip || !item.early)) missing.push('delivery');
  if (missing.length) return { error: `Could not read the ${missing.join(', ')} on the RXO rate confirmation.`, order, pickup, drop, stops };
  return { order, pickup, drop, drops, stops };
}

// RXO's page for the newest rate confirmation email of this load (through the local TMS server's Gmail).
async function findRateConLink(orderNumber) {
  const response = await fetch(TMS_EMAIL_URL, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'rxoRateConLink', orderNumber: String(orderNumber) })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || `Could not get the RXO rate confirmation email (HTTP ${response.status}).`);
  return result;
}

// The PDF's words with their positions, from the pdf.js viewer on RXO's page.
async function readPdfItems(context, link) {
  if (!RATECON_HOST.test(link)) throw new Error('The rate confirmation link is not an RXO Connect rate confirmation page.');
  const page = await context.newPage();
  try {
    await page.goto(link, { waitUntil: 'domcontentloaded' });
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      const viewer = page.frames().find(frame => /\/pdfjs\/web\/viewer\.html/.test(frame.url()));
      const ready = viewer && await viewer.evaluate(() => Boolean(window.PDFViewerApplication?.pdfDocument)).catch(() => false);
      if (ready) {
        return viewer.evaluate(async () => {
          const doc = window.PDFViewerApplication.pdfDocument;
          const pages = [];
          for (let number = 1; number <= doc.numPages; number += 1) {
            const content = await (await doc.getPage(number)).getTextContent();
            pages.push(content.items.filter(item => item.str.trim()).map(item => ({ x: item.transform[4], y: item.transform[5], w: item.width, str: item.str })));
          }
          return pages;
        });
      }
      await page.waitForTimeout(1500);
    }
    throw new Error("RXO's rate confirmation page did not show the PDF.");
  } finally {
    await page.close().catch(() => {});
  }
}

// A lookup that failed for now, not for good (12/15, the first morning: twice the practice run for a load
// "failed - Gmail quota limit reached" and was never tried again): Gmail's limit, the TMS server
// restarting, or RXO's email not in yet. The load waits and is asked about again later, like one whose
// full rate confirmation is not out.
const TEMPORARY_LOOKUP_ERROR = /quota|rate limit|paused briefly|HTTP (?:404|429|5\d\d)|No "RXO - Rate Confirmation|fetch failed|ECONNREFUSED|ECONNRESET|ETIMEDOUT|timed out|socket hang up/i;

// Everything in one go: { order, pickup, drop } | { waiting, message } | { error }.
// The copy RXO posted in the LANDJA18 COVERED FREIGHT chat (Daniel 2026-12-15: "the delivery address rate
// confirmation comes in the chats"), saved by the chat bot as bot/ratecons/rxo/<order>.pdf. Read first: it has the
// receiver's street address, which the first email does not.
const CHAT_RATECON_DIR = path.join(__dirname, 'ratecons', 'rxo');
const chatRateConFile = order => path.join(CHAT_RATECON_DIR, `${String(order).replace(/\D/g, '')}.pdf`);
// The PDF's words with their positions (the same as readPdfItems), from a file, with pdf.js in the bot's browser.
async function readPdfFileItems(context, file) {
  const page = await context.newPage();
  const pdfjsDir = path.join(__dirname, 'node_modules', 'pdfjs-dist', 'legacy', 'build');
  try {
    await page.route('https://pdfjs.local/**', route => route.fulfill({ path: path.join(pdfjsDir, route.request().url().split('/').pop()), contentType: 'text/javascript' }));
    await page.route('https://pdfjs.local/', route => route.fulfill({ contentType: 'text/html', body: '<p></p>' }));
    await page.goto('https://pdfjs.local/');
    return await page.evaluate(async b64 => {
      const pdfjs = await import('https://pdfjs.local/pdf.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc = 'https://pdfjs.local/pdf.worker.mjs';
      const doc = await pdfjs.getDocument({ data: Uint8Array.from(atob(b64), c => c.charCodeAt(0)) }).promise;
      const pages = [];
      for (let number = 1; number <= doc.numPages; number += 1) {
        const content = await (await doc.getPage(number)).getTextContent();
        pages.push(content.items.filter(item => item.str.trim()).map(item => ({ x: item.transform[4], y: item.transform[5], w: item.width, str: item.str })));
      }
      return pages;
    }, fs.readFileSync(file).toString('base64'));
  } finally {
    await page.close().catch(() => {});
  }
}

async function readRxoRateConfirmation(context, orderNumber, { findLink = findRateConLink, readItems = readPdfItems, readFileItems = readPdfFileItems, chatFile = chatRateConFile } = {}) {
  const posted = chatFile(orderNumber);
  if (fs.existsSync(posted)) {
    const fromChat = parseRxoRateCon(await readFileItems(context, posted));
    if (!fromChat.error && !fromChat.waiting && fromChat.order === String(orderNumber)) return { ...fromChat, source: 'chat' };
  }
  let found;
  try {
    found = await findLink(orderNumber);
  } catch (error) {
    if (!TEMPORARY_LOOKUP_ERROR.test(String(error?.message || ''))) throw error;
    return { waiting: true, message: `RXO's rate confirmation email could not be looked up yet (${String(error.message).split('\n')[0]}).` };
  }
  if (found.waiting || !found.link) return { waiting: true, message: found.message || 'RXO has not sent the full rate confirmation yet.' };
  const parsed = parseRxoRateCon(await readItems(context, found.link));
  if (!parsed.error && !parsed.waiting && parsed.order !== String(orderNumber)) {
    return { error: `The RXO rate confirmation is for load ${parsed.order}, not ${orderNumber}.` };
  }
  return parsed;
}

module.exports = { mergeSameDrops, parseRxoRateCon, splitNameAddress, readRxoRateConfirmation };
