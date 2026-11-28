// 💵 Settlement check (Daniel 2026-11-28). Jorge (Farinhas Logistics) emails a weekly "Settlement"
// with an .odt file. Its top part (COMMISSION / INCENTIVE DETAIL) lists the loads paid that week:
// posting code + freight bill, date, gross revenue, commission revenue, then totals per code
// ("ANQ $39,250.01 $27,184.52 = $1,359.22"). Its bottom part (Unbilled Trips Report) lists trips
// not paid yet: unit, code + freight bill, delivery date, shipper, bill-to (customer #), bill of
// lading (the customer's order #), and when the paperwork (TIR) came in, or NO.
// Daniel's share: all of the ANQ commission (5%), and 1% of SNB's commission revenue (SNB's total is
// 6%: 5% SNB, 1% Daniel). Tested in settlement.test.js.

export const OWN_CODES = ['ANQ'];
export const ONE_PERCENT_CODES = ['SNB'];

const num = text => Number(String(text || '').replace(/[$,]/g, '')) || 0;
const fullYear = year => (String(year).length === 2 ? 2000 + Number(year) : Number(year));

// The .odt's content.xml -> plain lines.
export function odtXmlToText(xml) {
  return String(xml || '')
    .replace(/<text:s(?:\s+text:c="(\d+)")?\s*\/>/g, (_, count) => ' '.repeat(Number(count) || 1))
    .replace(/<text:tab\s*\/>/g, ' ')
    .replace(/<text:line-break\s*\/>|<\/text:p>|<\/text:h>|<\/table:table-row>/g, '\n')
    .replace(/<\/table:table-cell>/g, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
}

const PAID = /^([A-Z]{3})\s+(\d{6,8})\s+(\d{1,2})\/(\d{1,2})\/(\d{2,4})\s+([\d,]+\.\d{1,2})\s+([\d,]+\.\d{1,2})/;
const TOTAL = /^([A-Z]{3})\s+\$([\d,]+\.\d{1,2})\s+\$([\d,]+\.\d{1,2})\s*=\s*\$([\d,]+\.\d{1,2})/;
const UNBILLED = /^(T\d{4,})\s+([A-Z]{3})\s+(\d{6,8})\s+(\d{1,2})-(\d{1,2})-(\d{2,4})\s+\d+\s+(.+?)\s+(\d{5,8})\s+(\S+)(?:\s+(\S+))?(?:\s+(\S+))?\s*$/;
const isoDay = (month, day, year) => `${fullYear(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

// The settlement text -> { date, paid, totals, unbilled }.
export function parseSettlementText(text, { date = '' } = {}) {
  const paid = [];
  const totals = {};
  const unbilled = [];
  let settlementDate = date;
  for (const raw of String(text || '').split(/\n/)) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    const dated = line.match(/^DATE:\s*(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
    if (dated && !settlementDate) settlementDate = isoDay(dated[1], dated[2], dated[3]);
    let match = line.match(PAID);
    if (match) {
      paid.push({ code: match[1], freightBill: match[2], date: isoDay(match[3], match[4], match[5]), gross: num(match[6]), commissionRevenue: num(match[7]) });
      continue;
    }
    match = line.match(TOTAL);
    if (match) {
      totals[match[1]] = { gross: num(match[2]), commissionRevenue: num(match[3]), commission: num(match[4]) };
      continue;
    }
    match = line.match(UNBILLED);
    if (match) {
      const tir = [match[10], match[11]].filter(Boolean);
      unbilled.push({
        unit: match[1], code: match[2], freightBill: match[3], deliveryDate: isoDay(match[4], match[5], match[6]),
        shipper: match[7].trim(), billTo: match[8], billOfLading: match[9] === 'N/A' ? '' : match[9],
        paperworkIn: tir[0] && tir[0] !== 'NO' ? tir[0] : ''
      });
    }
  }
  return { date: settlementDate, paid, totals, unbilled };
}

// Daniel's pay from one settlement: { own, onePercent, total }.
export function settlementPay(settlement) {
  const totals = settlement?.totals || {};
  const own = OWN_CODES.reduce((sum, code) => sum + (totals[code]?.commission || 0), 0);
  const onePercent = ONE_PERCENT_CODES.reduce((sum, code) => sum + (totals[code]?.commissionRevenue || 0) * 0.01, 0);
  const round = value => Math.round(value * 100) / 100;
  return { own: round(own), onePercent: round(onePercent), total: round(own + onePercent) };
}

export const freightBillOf = load => String(load?.paramountTracking?.freightBill || load?.landstarFreightBill || '');
const digits = value => String(value || '').replace(/\D/g, '');
const lastDate = text => {
  const dates = [...String(text || '').matchAll(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/g)];
  if (!dates.length) return '';
  const [, month, day, year] = dates[dates.length - 1];
  return isoDay(month, day, year);
};
const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

function loadIndex(customerOrdersMap) {
  const byBill = new Map();
  const byOrder = new Map();
  for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
    for (const load of loads || []) {
      const bill = freightBillOf(load);
      if (bill) byBill.set(bill, { customer, load });
      const order = digits(String(load?.id || '').split('-')[0]);
      if (order) byOrder.set(order, [...(byOrder.get(order) || []), { customer, load }]);
    }
  }
  return { byBill, byOrder };
}

// One settlement against the TMS: paid and waiting lines with their load (when found), and
// Daniel's booked loads that are on neither list though delivered a week before the settlement.
export function checkSettlement(settlement, customerOrdersMap) {
  const { byBill, byOrder } = loadIndex(customerOrdersMap);
  const date = settlement?.date || '';
  const paid = (settlement?.paid || []).map(line => ({ ...line, ...(byBill.get(line.freightBill) || {}) }));
  const waiting = (settlement?.unbilled || []).map(line => {
    let found = byBill.get(line.freightBill);
    if (!found && line.billOfLading) {
      found = (byOrder.get(digits(line.billOfLading)) || []).find(item => item.customer.includes(line.billTo)) || null;
    }
    const age = date && line.deliveryDate ? daysBetween(line.deliveryDate, date) : 0;
    const flag = age < 0 ? ''
      : line.paperworkIn ? (age >= 7 ? `Paperwork in ${line.paperworkIn}, still not paid` : '')
      : age >= 3 ? `No paperwork, ${age} days after delivery` : '';
    return { ...line, ...(found || {}), age, flag };
  });
  const listed = new Set([...paid, ...waiting].map(line => line.freightBill));
  const missing = [];
  for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
    for (const load of loads || []) {
      const bill = freightBillOf(load);
      if (load?.status !== 'BOOKED' || !bill || listed.has(bill) || load.settlementPaid) continue;
      const delivered = lastDate(load.deliveryTime || load.pickupTime);
      if (!delivered || !date || daysBetween(delivered, date) < 7) continue;
      missing.push({ customer, load, freightBill: bill, deliveryDate: delivered });
    }
  }
  return { date, paid, waiting, missing, pay: settlementPay(settlement) };
}

// Saved on the loads: paid ones get settlementPaid; a waiting trip found by its order # gets its
// freight bill (so next week's paid list finds the load). Returns the same map when nothing changes.
export function applySettlement(customerOrdersMap, check) {
  const patches = new Map();
  for (const line of check?.paid || []) {
    if (line.load && !line.load.settlementPaid) {
      patches.set(line.load, { settlementPaid: { date: check.date, gross: line.gross, commissionRevenue: line.commissionRevenue, code: line.code } });
    }
  }
  for (const line of check?.waiting || []) {
    if (line.load && !freightBillOf(line.load)) patches.set(line.load, { landstarFreightBill: line.freightBill });
  }
  if (!patches.size) return customerOrdersMap;
  const orders = {};
  for (const [customer, loads] of Object.entries(customerOrdersMap)) {
    orders[customer] = (loads || []).some(load => patches.has(load))
      ? loads.map(load => (patches.has(load) ? { ...load, ...patches.get(load) } : load))
      : loads;
  }
  return orders;
}

// 📧 Ivan's settlement (Daniel 2026-11-28): the SNB part of Jorge's settlement as an email to Ivan.
// Never sent on its own: Daniel reviews it on the Settlement tab and taps Send to Ivan.
export const IVAN_EMAIL = 'ivanlopez@landstarmail.com';
const money = value => `$${Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const shortDay = iso => { const [y, m, d] = String(iso || '').split('-'); return y ? `${Number(m)}/${Number(d)}` : ''; };

export function buildIvanSettlement(settlement, code = 'SNB') {
  const paid = (settlement?.paid || []).filter(line => line.code === code);
  const unpaid = (settlement?.unbilled || []).filter(line => line.code === code);
  const total = settlement?.totals?.[code] || { gross: 0, commissionRevenue: 0, commission: 0 };
  const yours = Math.round(total.commissionRevenue * 5) / 100;
  const lines = [
    'Hi Ivan,', '',
    `Here is your ${code} settlement from Jorge's ${shortDay(settlement?.date)} settlement.`, '',
    `Paid this week (${paid.length}):`,
    ...(paid.length ? paid.map(line => `  ${code} ${line.freightBill}  ${shortDay(line.date)}  gross ${money(line.gross)}  commission revenue ${money(line.commissionRevenue)}`) : ['  None this week.']),
    '',
    `Total gross ${money(total.gross)}, commission revenue ${money(total.commissionRevenue)}`,
    `Your 5%: ${money(yours)}`, ''
  ];
  if (unpaid.length) {
    lines.push(`Not paid yet (${unpaid.length}):`,
      ...unpaid.map(line => `  ${code} ${line.freightBill}  delivered ${shortDay(line.deliveryDate)}  ${line.shipper}  paperwork ${line.paperworkIn ? `in ${line.paperworkIn}` : 'not in yet'}`), '');
  }
  lines.push('Thanks,', 'Daniel');
  return { to: IVAN_EMAIL, subject: `${code} settlement ${shortDay(settlement?.date)}`, text: lines.join('\n'), yours, paidCount: paid.length };
}
