// Circle 1514458 lists (ATZ and ATK, Daniel 2026-12-02): tabs like "Box Truck" and "Stepdeck FB" with
// Load | Equipment | Origin "Indianapolis, IN 46218" | Destination | Pickup Date | Delivery Date |
// Miles | Weight | Target (or LBR) | Commodity, dates written over several lines:
//   "12/04/2026\n09:00 - 13:00\nFlexible / FCFS"   "12/06/2026 10:30\nFirm Appointment"
//   "12/05/2026\nat 13:30\nFirm Appointment"        "12/02/2026 08:00 -\n12/04/2026 16:00\nFlexible / FCFS"
// Such a tab is rewritten into the columns the Excel import already reads (Order Number,
// Origin - City/State/Zip, Pickup Time...). Its rate column is kept as "Rate" (used only when the
// customer's ⚙ Rules name it); DAT prices the loads otherwise.

const PLACE = /^\s*(.+?),\s*([A-Za-z]{2})\s+(\d{5})(?:-\d{4})?\s*$/;

function parseCirclePlace(value) {
  const match = String(value ?? '').match(PLACE);
  return match ? { city: match[1].trim(), state: match[2].toUpperCase(), zip: match[3] } : null;
}

const pad = value => String(value).padStart(2, '0');
const hhmm = (h, m) => `${pad(h)}${m}`;
const mdy = (m, d, y) => `${pad(m)}/${pad(d)}/${y.length === 2 ? `20${y}` : y}`;

// "MM/DD/YYYY HHMM", "MM/DD/YYYY HHMM - HHMM" or "MM/DD/YYYY HHMM - MM/DD/YYYY HHMM" (the TMS's own
// schedule text), or '' when the cell has no date.
function parseCircleWhen(value) {
  const text = String(value ?? '')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line && !/flexible|fcfs|appointment|appt/i.test(line))
    .join(' ')
    .replace(/\bat\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  const date = '(\\d{1,2})\\/(\\d{1,2})\\/(\\d{2}|\\d{4})';
  const time = '(\\d{1,2}):(\\d{2})';
  let m = text.match(new RegExp(`^${date}\\s+${time}\\s*-\\s*${date}\\s+${time}$`));
  if (m) {
    const from = `${mdy(m[1], m[2], m[3])} ${hhmm(m[4], m[5])}`;
    const thruDate = mdy(m[6], m[7], m[8]);
    return thruDate === from.slice(0, 10) ? `${from} - ${hhmm(m[9], m[10])}` : `${from} - ${thruDate} ${hhmm(m[9], m[10])}`;
  }
  m = text.match(new RegExp(`^${date}\\s+${time}\\s*-\\s*${time}$`));
  if (m) return `${mdy(m[1], m[2], m[3])} ${hhmm(m[4], m[5])} - ${hhmm(m[6], m[7])}`;
  m = text.match(new RegExp(`^${date}\\s+${time}$`));
  if (m) return `${mdy(m[1], m[2], m[3])} ${hhmm(m[4], m[5])}`;
  m = text.match(new RegExp(`^${date}$`));
  if (m) return `${mdy(m[1], m[2], m[3])} 0000 - 2359`;
  return '';
}

const lower = value => String(value ?? '').trim().toLowerCase();

// The tab's header row index when it is a Circle list, else -1.
function circleHeaderIndex(rows) {
  const header = (rows || [])[0] || [];
  const names = header.map(lower);
  const needed = ['load', 'origin', 'destination', 'pickup date', 'delivery date'];
  if (!needed.every(name => names.includes(name))) return -1;
  const originCol = names.indexOf('origin');
  return rows.slice(1).some(row => parseCirclePlace(row?.[originCol])) ? 0 : -1;
}

const CIRCLE_COLUMNS = [
  'Order Number', 'Equipment Type', 'Origin - City', 'Origin - State', 'Origin - Zip',
  'Destination - City', 'Destination - State', 'Destination - Zip', 'Weight',
  'Pickup Time', 'Delivery Time', 'Loaded Miles', 'Commodity', 'Rate'
];

// Rows (header first) in the import's own columns, or null when this is not a Circle tab.
function normalizeCircleRows(rows) {
  if (circleHeaderIndex(rows) < 0) return null;
  const names = rows[0].map(lower);
  const col = (...options) => options.map(name => names.indexOf(name)).find(index => index >= 0) ?? -1;
  const at = (row, index) => (index >= 0 ? row[index] : '');
  const c = {
    load: col('load'), equipment: col('equipment'), origin: col('origin'), destination: col('destination'),
    pickup: col('pickup date'), delivery: col('delivery date'), miles: col('miles'), weight: col('weight'),
    rate: col('target', 'lbr', 'rate'), commodity: col('commodity')
  };
  const out = [CIRCLE_COLUMNS];
  for (const row of rows.slice(1)) {
    const id = String(at(row || [], c.load) ?? '').trim();
    if (!id) continue; // the blank line under the header
    const origin = parseCirclePlace(at(row, c.origin)) || { city: String(at(row, c.origin) || ''), state: '', zip: '' };
    const destination = parseCirclePlace(at(row, c.destination)) || { city: String(at(row, c.destination) || ''), state: '', zip: '' };
    out.push([
      id, at(row, c.equipment), origin.city, origin.state, origin.zip,
      destination.city, destination.state, destination.zip, at(row, c.weight),
      parseCircleWhen(at(row, c.pickup)), parseCircleWhen(at(row, c.delivery)),
      at(row, c.miles), at(row, c.commodity), at(row, c.rate)
    ]);
  }
  return out;
}

// Rewrites every Circle tab of a workbook (SheetJS) in place. Returns how many tabs it changed.
function normalizeCircleWorkbook(workbook, XLSX) {
  let changed = 0;
  for (const name of workbook?.SheetNames || []) {
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, defval: '' });
    const normalized = normalizeCircleRows(rows);
    if (!normalized) continue;
    workbook.Sheets[name] = XLSX.utils.aoa_to_sheet(normalized);
    changed += 1;
  }
  return changed;
}

export { parseCirclePlace, parseCircleWhen, normalizeCircleRows, normalizeCircleWorkbook };
