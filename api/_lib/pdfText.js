// The words in a simple PDF (Daniel 2026-12-11: Coolmore's rate confirmations name the lane only in the
// attached PDF, "Rate confirmation for Reference # : 66077106"). Unpacks the page streams and reads the
// text drawn with Tj / TJ. Enough for Turvo's rate confirmations; a scanned PDF gives ''.
import zlib from 'node:zlib';

const unescape = text => text.replace(/\\([nrtbf()\\]|\d{1,3})/g, (all, code) => {
  if (/^\d+$/.test(code)) return String.fromCharCode(parseInt(code, 8));
  return { n: '\n', r: '\r', t: '\t', b: '', f: '', '(': '(', ')': ')', '\\': '\\' }[code] ?? code;
});

export function pdfText(buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  const raw = bytes.toString('latin1');
  const parts = [];
  for (const match of raw.matchAll(/stream\r?\n/g)) {
    const start = match.index + match[0].length;
    const end = raw.indexOf('endstream', start);
    if (end < 0) continue;
    const chunk = bytes.subarray(start, end);
    try { parts.push(zlib.inflateSync(chunk).toString('latin1')); } catch {
      try { parts.push(zlib.inflateRawSync(chunk).toString('latin1')); } catch { parts.push(chunk.toString('latin1')); }
    }
  }
  const words = [];
  for (const content of parts) {
    for (const op of content.matchAll(/\(((?:\\.|[^\\)])*)\)\s*Tj|\[((?:\\.|[^\]])*)\]\s*TJ/g)) {
      if (op[1] !== undefined) words.push(unescape(op[1]));
      else words.push([...op[2].matchAll(/\(((?:\\.|[^\\)])*)\)/g)].map(piece => unescape(piece[1])).join(''));
    }
  }
  return words.join(' ').replace(/\s+/g, ' ').trim();
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
// Coolmore's (Turvo) rate confirmation text -> { reference, pickupDay 'M/D', text } or null.
export function readTurvoRateCon(text) {
  const words = String(text || '');
  if (!/Rate confirmation/i.test(words)) return null;
  const reference = (words.match(/Reference #\s*(\d{5,})/i) || [])[1] || '';
  const route = words.match(/Route\s+([A-Z][a-z]{2})[a-z]*\s+(\d{1,2}),\s*(20\d{2})/);
  const pickupDay = route && MONTHS[route[1].toLowerCase()] ? `${MONTHS[route[1].toLowerCase()]}/${Number(route[2])}` : '';
  return { reference, pickupDay, text: words };
}

// Landstar's PDFs (rate confirmations, load tenders) draw their text with embedded fonts pdfText can't
// read (12/12: '' for every tender). The PDF.js copy the bots use reads them; '' when it is missing.
export async function pdfTextFull(buffer) {
  try {
    const { pathToFileURL } = await import('node:url');
    const path = await import('node:path');
    const pdfjs = await import(pathToFileURL(path.resolve(process.cwd(), 'bot', 'node_modules', 'pdfjs-dist', 'legacy', 'build', 'pdf.mjs')).href);
    const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), useSystemFonts: true }).promise;
    const pages = [];
    for (let number = 1; number <= Math.min(doc.numPages, 3); number += 1) {
      const content = await (await doc.getPage(number)).getTextContent();
      pages.push(content.items.map(item => item.str).join(' '));
    }
    return pages.join(' ');
  } catch {
    return pdfText(buffer);
  }
}
