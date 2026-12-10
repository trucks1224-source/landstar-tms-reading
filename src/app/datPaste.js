// 📋 DAT one-paste (Daniel 2026-12-09): in DAT's Search Loads, Ctrl+A then Ctrl+C copies the whole
// results page as text - one value per line, every row starting with its age ("3h", "20m"). This turns
// that text into TMS loads; nothing is read from a picture. The same load posted by several of the
// company's dispatchers comes in once. DAT's load search for the TMS (api/_lib/datSearch.js) cannot
// see every company's loads (Coolmore: 43 of 167), so the paste is the complete list. Tested in
// datPaste.test.js with the text Daniel copied on 12/09.

const AGE = /^\d+\s?[mhd]$/i;
const PLACE = /^(.+?),\s*([A-Z]{2})$/;
const PICKUP = /^(\d{1,2})\/(\d{1,2})(?:\s*[-–]\s*(\d{1,2})\/(\d{1,2}))?$/;
const RATE = /^(?:[–—-]|\$\s?[\d,]+(?:\.\d+)?)$/;

// Is this text DAT's copied search results?
export function isDatResultsText(text) {
  const value = String(text || '');
  return /\bDH-O\b/.test(value) && /\bPick Up\b/.test(value) && /\bCompany\b/.test(value) && /\bResults\b/.test(value);
}

const pad = value => String(value).padStart(2, '0');
// "12/10" -> "12/10/2026"; a month earlier than this month is next year.
function fullDate(month, day, now) {
  const today = new Date(now);
  let year = today.getFullYear();
  if (Number(month) < today.getMonth() + 1 - 1) year += 1;
  return `${pad(month)}/${pad(day)}/${year}`;
}

// A short, stable id for a row (lane + pickup + equipment + weight), so pasting again updates it.
function rowId(parts) {
  let hash = 0;
  const text = parts.join('|').toUpperCase();
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  return `DATP-${hash.toString(36).toUpperCase()}`;
}

// -> { rows: [{ age, rate, trip, origin, destination, pickup, eq, length, weight, company, contact }], skipped }
export function parseDatResultsText(text) {
  const lines = String(text || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const header = lines.findIndex(line => /^DTP$/.test(line));
  const body = header >= 0 ? lines.slice(header + 1) : lines;
  const starts = body.map((line, index) => (AGE.test(line) ? index : -1)).filter(index => index >= 0);
  const rows = [];
  let skipped = 0;
  starts.forEach((start, n) => {
    const cells = body.slice(start, n + 1 < starts.length ? starts[n + 1] : body.length);
    const at = (test, from = 1) => cells.findIndex((cell, index) => index >= from && test(cell));
    const placeAt = at(cell => PLACE.test(cell));
    const destAt = placeAt >= 0 ? at(cell => PLACE.test(cell), placeAt + 1) : -1;
    const pickupAt = destAt >= 0 ? at(cell => PICKUP.test(cell), destAt + 1) : -1;
    if (placeAt < 0 || destAt < 0 || pickupAt < 0) { skipped += 1; return; }
    const before = cells.slice(1, placeAt);
    const after = cells.slice(pickupAt + 1);
    const rate = before.find(cell => RATE.test(cell)) || '';
    const trip = before.find(cell => /^\d{1,4}$/.test(cell.replace(/,/g, ''))) || '';
    const eq = after.find(cell => /^[A-Z]{1,4}$/.test(cell) && !/^(CS|DTP)$/.test(cell)) || '';
    const length = (after.find(cell => /^\d+\s*ft$/i.test(cell)) || '').replace(/\D/g, '');
    const weight = (after.find(cell => /^[\d,]+\s*lbs$/i.test(cell)) || '').replace(/\D/g, '');
    const capacityAt = after.findIndex(cell => /^(Full|Partial)$/i.test(cell));
    const company = capacityAt >= 0 ? after[capacityAt + 1] || '' : '';
    const contact = capacityAt >= 0 ? after[capacityAt + 2] || '' : '';
    const [, origCity, origSt] = cells[placeAt].match(PLACE);
    const [, destCity, destSt] = cells[destAt].match(PLACE);
    rows.push({
      age: cells[0], rate: /^\$/.test(rate) ? rate.replace(/[^\d.]/g, '') : '', trip,
      origin: { city: origCity, state: origSt }, destination: { city: destCity, state: destSt },
      pickup: cells[pickupAt], eq, length, weight,
      company: /^\d+\s*CS$/i.test(company) ? '' : company,
      contact: /^\d+\s*CS$/i.test(contact) ? '' : contact
    });
  });
  return { rows, skipped };
}

// Rows -> TMS loads for one company (all companies when company is empty). The same lane, pickup,
// equipment and weight from several dispatchers is one load.
export function datRowsToLoads(rows, { company = '', now = Date.now() } = {}) {
  const wanted = String(company || '').trim().toLowerCase();
  const seen = new Set();
  const loads = [];
  for (const row of rows || []) {
    if (wanted && String(row.company || '').trim().toLowerCase() !== wanted) continue;
    const pick = String(row.pickup).match(PICKUP);
    if (!pick) continue;
    const first = fullDate(pick[1], pick[2], now);
    const last = pick[3] ? fullDate(pick[3], pick[4], now) : first;
    const origCity = row.origin.city.toUpperCase();
    const destCity = row.destination.city.toUpperCase();
    const key = [origCity, row.origin.state, destCity, row.destination.state, first, last, row.eq, row.weight];
    const id = rowId(key);
    if (seen.has(id)) continue;
    seen.add(id);
    loads.push({
      id,
      fromDat: true,
      eCode: row.eq || 'V',
      status: 'OPEN',
      tag: 'OPEN',
      route: `${origCity}, ${row.origin.state} → ${destCity}, ${row.destination.state}`,
      puDate: `PU: ${first}`,
      delDate: 'DFL: Upcoming',
      pickupTime: last !== first ? `${first} 0800 - ${last} 1600` : `${first} 0800 - 1600`,
      deliveryTime: '',
      origCity, origSt: row.origin.state, origZip: '',
      destCity, destSt: row.destination.state, destZip: '',
      weight: row.weight ? `${row.weight} lbs` : '40000 lbs',
      miles: row.trip || '',
      rateInput: row.rate ? String(Math.round(Number(row.rate))) : '',
      ...(row.rate ? { rateSource: 'dat-screenshot' } : {}),
      planningComment: `Imported from a DAT paste${row.company ? ` (${row.company})` : ''}`,
      notes: [row.company && `Posted by ${row.company}${row.contact ? ` ${row.contact}` : ''}`, row.length && `${row.length} ft`].filter(Boolean).join(' · '),
      carrier: '', driver: '', truck: '', trailer: '', brokerable: 'false'
    });
  }
  return loads;
}
