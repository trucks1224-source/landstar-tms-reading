// 💵 Settlement check (Daniel 2026-11-28). Jorge (Farinhas Logistics) emails a weekly "Settlement"
// with an .odt file. Its top part (COMMISSION / INCENTIVE DETAIL) lists the loads paid that week:
// posting code + freight bill, date, gross revenue, commission revenue, then totals per code
// ("ANQ $39,250.01 $27,184.52 = $1,359.22"). Its bottom part (Unbilled Trips Report) lists trips
// not paid yet: unit, code + freight bill, delivery date, shipper, bill-to (customer #), bill of
// lading (the customer's order #), and when the paperwork (TIR) came in, or NO.
// Daniel's share: all of the ANQ commission (5%), all of the QNX commission (the settlement already
// shows it at Daniel's 11%), and 1% of SNB's commission revenue (SNB's total is 6%: 5% SNB, 1%
// Daniel). Tested in settlement.test.js.

export const OWN_CODES = ['ANQ', 'QNX'];
// Agents Daniel gets a share of: code -> share of that code's commission revenue.
// AHP: a new agent replacing the old one on that code (Daniel 2026-12-08: "1%, like SNB").
export const SHARE_OF_REVENUE = { SNB: 0.01, AHP: 0.01 };
// Agents on hold (Daniel 2026-11-28: "just leave them alone"): their trips are not shown or shared.
// The settlements still keep them, so taking a code off this list brings them back.
// AHP came off hold 2026-12-08 (new agent on that code).
export const ON_HOLD_CODES = ['HJK', 'ANP'];
const isOnHold = code => ON_HOLD_CODES.includes(String(code || '').toUpperCase());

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
// Amounts can have spaces after the $ ("HJK $ 5,200.00 $ 3,951.36 = $  237.08"); missing those
// dropped most weeks' totals before (2026-11-28).
const TOTAL = /^([A-Z]{3})\s+\$\s*([\d,]+\.\d{1,2})\s+\$\s*([\d,]+\.\d{1,2})\s*=\s*\$\s*([\d,]+\.\d{1,2})/;
const UNBILLED = /^(T\d{4,})\s+([A-Z]{3})\s+(\d{6,8})\s+(\d{1,2})-(\d{1,2})-(\d{2,4})\s+\d+\s+(.+?)\s+(\d{5,8})\s+(\S+)(?:\s+(\S+))?(?:\s+(\S+))?\s*$/;
// Adjustments under the totals (Daniel 2026-12-06: "these positive charges should go to SNB;
// sometimes it's gonna be negative charges"):
//   "SNB 2887406 12/03/26 - Updtd FB From Agency 12.02      12.02+"
// The amount at the end goes, whole, to that code's agent: + adds to their pay, - takes off.
const ADJUSTMENT = /^([A-Z]{3})\s+(\d{6,8})\s+(\d{1,2})\/(\d{1,2})\/(\d{2,4})\s+-\s*(.*?)\s+(-)?\$?\s*([\d,]+\.\d{2})\s*([+-])?$/;
const isoDay = (month, day, year) => `${fullYear(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

// The settlement text -> { date, paid, totals, unbilled }.
export function parseSettlementText(text, { date = '' } = {}) {
  const paid = [];
  const totals = {};
  const unbilled = [];
  const adjustments = [];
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
    match = line.match(ADJUSTMENT);
    if (match) {
      const negative = match[7] === '-' || match[9] === '-';
      adjustments.push({
        code: match[1], freightBill: match[2], date: isoDay(match[3], match[4], match[5]),
        text: match[6].trim(), amount: (negative ? -1 : 1) * num(match[8])
      });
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
  return { date: settlementDate, paid, totals, unbilled, adjustments };
}

// A code's adjustments on one settlement and their sum (negative = charges taken off).
export function adjustmentsFor(settlement, code) {
  const lines = (settlement?.adjustments || []).filter(line => line.code === String(code || '').toUpperCase());
  return { lines, total: Math.round(lines.reduce((sum, line) => sum + (Number(line.amount) || 0), 0) * 100) / 100 };
}

// Daniel's pay from one settlement: { own, onePercent, total }.
// Jorge sometimes leaves a code's unbilled page out and resends it as a reply in the same thread,
// typed in the email (11/28: Ivan's SNB list). Codes found in that text replace the settlement's
// unbilled trips for those codes; everything else stays.
export function mergeUnbilledText(settlement, text) {
  const extra = parseSettlementText(text).unbilled;
  if (!extra.length) return settlement;
  const codes = new Set(extra.map(line => line.code));
  return { ...settlement, unbilled: [...(settlement.unbilled || []).filter(line => !codes.has(line.code)), ...extra] };
}

// Daniel's pay from one settlement: { parts: [{ code, label, amount }], total } (codes with money only).
// Pay rules (Daniel 2026-11-28: teammates with sub codes set their own percentages):
// { own: [codes whose commission is all theirs], shares: { code: percent of commission revenue } }.
// Daniel's are the constants above; a teammate's come from their My Settings (settlementRules).
export const DANIEL_RULES = { own: OWN_CODES, shares: Object.fromEntries(Object.entries(SHARE_OF_REVENUE).map(([code, share]) => [code, share * 100])) };
// A teammate's rules. Codes Daniel takes a share of (SNB: his 1%) always carry that cut and the DAT
// fee on the teammate's side (Daniel 2026-11-29: teammates see the same settlement page he does;
// Ivan's pay is SNB commission - Daniel's 1% - $50 DAT once a month, like his emailed statement).
export function rulesFor(saved, postingCode) {
  const base = saved && typeof saved === 'object' && (Array.isArray(saved.own) || saved.shares)
    ? { own: (saved.own || []).map(code => String(code).toUpperCase()), shares: saved.shares || {} }
    : { own: postingCode ? [String(postingCode).toUpperCase()] : [], shares: {} };
  const cuts = Object.fromEntries(base.own.filter(code => SHARE_OF_REVENUE[code]).map(code => [code, SHARE_OF_REVENUE[code] * 100]));
  return Object.keys(cuts).length ? { ...base, cuts } : base;
}

export function settlementPay(settlement, rules = DANIEL_RULES) {
  const totals = settlement?.totals || {};
  const round = value => Math.round(value * 100) / 100;
  const parts = [
    ...(rules.own || []).map(code => ({ code, label: code, amount: round(totals[code]?.commission || 0) })),
    ...Object.entries(rules.shares || {}).map(([code, percent]) => ({
      code, label: `${Number(percent)}% of ${code}`, amount: round((totals[code]?.commissionRevenue || 0) * (Number(percent) || 0) / 100)
    }))
  ].filter(part => part.amount > 0);
  // Adjustments go whole to the code's agent (+ or -): Daniel's for ANQ/QNX, Ivan's for SNB.
  for (const code of rules.own || []) {
    const { total } = adjustmentsFor(settlement, code);
    if (total) parts.push({ code, label: `${code} adjustments`, amount: total });
  }
  // A sub-agent's own view (rulesFor cuts): Daniel's share and the monthly DAT fee come off.
  for (const [code, percent] of Object.entries(rules.cuts || {})) {
    if (!totals[code]) continue;
    const cut = round((totals[code].commissionRevenue || 0) * (Number(percent) || 0) / 100);
    if (cut > 0) parts.push({ code, label: `Daniel's ${Number(percent)}%`, amount: -cut });
    const dat = datFeeFor(code, settlement?.date).amount;
    if (dat > 0) parts.push({ code, label: 'DAT', amount: -dat });
  }
  return { parts, total: round(parts.reduce((sum, part) => sum + part.amount, 0)) };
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
export function checkSettlement(settlement, customerOrdersMap, rules = DANIEL_RULES) {
  const { byBill, byOrder } = loadIndex(customerOrdersMap);
  const date = settlement?.date || '';
  const paid = (settlement?.paid || []).map(line => ({ ...line, ...(byBill.get(line.freightBill) || {}) }));
  const waiting = (settlement?.unbilled || []).filter(line => !isOnHold(line.code)).map(line => {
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
  return { date, paid, waiting, missing, pay: settlementPay(settlement, rules) };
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

// The email bot's paid history (bot/settlement-worker.js, { fb: { date, code, gross,
// commissionRevenue } }) marked on the loads. Same map back when nothing changes.
export function applyPaidIndex(customerOrdersMap, paid) {
  if (!paid || !Object.keys(paid).length) return customerOrdersMap;
  let changed = false;
  const orders = {};
  for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
    let customerChanged = false;
    const next = (loads || []).map(load => {
      const hit = !load?.settlementPaid && paid[freightBillOf(load)];
      if (!hit) return load;
      customerChanged = true;
      return { ...load, settlementPaid: { date: hit.date, gross: hit.gross, commissionRevenue: hit.commissionRevenue, code: hit.code } };
    });
    orders[customer] = customerChanged ? next : loads;
    if (customerChanged) changed = true;
  }
  return changed ? orders : customerOrdersMap;
}

// 📋 Each agent's unpaid trips (Daniel 2026-11-28: "can each agent see the loads they have not been
// paid on"). From the newest settlement, the unbilled trips grouped by posting code, no money in it.
// Daniel's TMS shares it (team_data 'settlementUnpaid'); each agent's TMS shows only their code.
// A week's settlement can leave out a code's unbilled page (11/28 had none for SNB), so each code
// comes from the newest settlement that has it, minus trips a newer settlement shows as paid.
// settlements: newest first (or one settlement).
export function unpaidReport(settlements) {
  const list = (Array.isArray(settlements) ? settlements : [settlements]).filter(Boolean)
    .slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const byCode = {};
  const dates = {};
  list.forEach((settlement, index) => {
    const paidLater = new Set(list.slice(0, index).flatMap(newer => (newer.paid || []).map(line => line.freightBill)));
    for (const code of new Set((settlement.unbilled || []).map(line => line.code).filter(code => !isOnHold(code)))) {
      if (byCode[code]) continue;
      byCode[code] = settlement.unbilled.filter(line => line.code === code && !paidLater.has(line.freightBill));
      dates[code] = settlement.date || '';
    }
  });
  return { date: list[0]?.date || '', dates, byCode };
}

// One agent's unpaid trips matched to their own loads, with the same flags as Daniel's check.
export function agentUnpaid(report, code, customerOrdersMap) {
  const key = String(code || '').toUpperCase();
  const lines = report?.byCode?.[key] || [];
  return checkSettlement({ date: report?.dates?.[key] || report?.date || '', paid: [], unbilled: lines }, customerOrdersMap).waiting;
}

// 📈 An agent's weekly pay history (Daniel 2026-11-28: "a pay history for SNB"), newest first:
// [{ date, gross, commissionRevenue, share (their 5%), dat, net, danielCut (1%), paidCount }].
// Totals come from the email bot's weekly history, or from the kept settlements for weeks the
// history has no totals for yet. Weeks without that code are left out.
export function agentWeeks(weeks = [], settlements = [], code = 'SNB') {
  const round = value => Math.round(value * 100) / 100;
  // The saved weeks first, then the settlements this TMS read itself on top: those are the freshest
  // (2026-11-29: weeks saved by an older email bot had no SNB line, so Ivan's newest weeks went missing).
  const byDate = new Map();
  for (const week of weeks || []) byDate.set(week.date, { totals: week.totals || {} });
  for (const settlement of settlements || []) {
    const totals = settlement.totals || {};
    const week = byDate.get(settlement.date);
    byDate.set(settlement.date, {
      totals: totals[code] || !week ? totals : week.totals,
      paidCount: (settlement.paid || []).filter(line => line.code === code).length
    });
  }
  return [...byDate.entries()]
    .filter(([, item]) => item.totals[code])
    .map(([date, item]) => {
      const total = item.totals[code];
      const share = agentShare(total);
      const dat = datFeeFor(code, date).amount;
      return {
        date, gross: total.gross || 0, commissionRevenue: total.commissionRevenue || 0, share, dat,
        net: round(share - dat), danielCut: round((total.commissionRevenue || 0) * (SHARE_OF_REVENUE[code] || 0)), paidCount: item.paidCount ?? null
      };
    })
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

// 📧 Ivan's settlement (Daniel 2026-11-28): the SNB part of Jorge's settlement as a branded HTML
// statement for Ivan (plus a plain-text copy). Never sent on its own: Daniel reviews it on the
// Settlement tab, can add a note, and taps Send to Ivan. Email-safe: tables and inline styles only.
export const IVAN_EMAIL = 'ivan.lopez@landstarmail.com';
const money = value => `$${Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const shortDay = iso => { const [y, m, d] = String(iso || '').split('-'); return y ? `${Number(m)}/${Number(d)}` : ''; };
const longDay = iso => {
  const [y, m, d] = String(iso || '').split('-').map(Number);
  return y ? new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : '';
};
const escapeHtml = text => String(text ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const daysAfter = (from, to) => (from && to ? Math.round((Date.parse(to) - Date.parse(from)) / 86400000) : 0);

const C = {
  page: '#05070f', card: '#0b1224', line: '#1b2745', text: '#e6ecff', dim: '#8b98c2',
  cyan: '#22d3ee', violet: '#a78bfa', green: '#34d399', amber: '#fbbf24', font: "'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
  mono: "'SFMono-Regular', Consolas, 'Liberation Mono', monospace"
};

function statTile(label, value, color) {
  return `<td width="33%" style="padding:6px;">
    <div style="background:${C.card};border:1px solid ${C.line};border-top:3px solid ${color};border-radius:12px;padding:14px 12px;">
      <div style="font:600 11px ${C.font};letter-spacing:1.5px;text-transform:uppercase;color:${C.dim};">${label}</div>
      <div style="font:700 22px ${C.font};color:${color};margin-top:6px;">${value}</div>
    </div></td>`;
}

function pill(text, color) {
  return `<span style="display:inline-block;padding:3px 10px;border-radius:999px;border:1px solid ${color};color:${color};font:600 11px ${C.font};white-space:nowrap;">${escapeHtml(text)}</span>`;
}

// DAT costs $50 a month per user (Daniel 2026-11-28: only Daniel and SNB use it). The agent's $50
// comes off their statement once a month: on the month's last weekly settlement (the next one, a
// week later, is in another month).
export const DAT_FEE = { SNB: 50 };
// The DAT charge started in November 2026 ("as of right now", Daniel 2026-11-28): older weeks have none.
export const DAT_FROM_MONTH = '2026-11';
export function datFeeFor(code, date) {
  const fee = DAT_FEE[String(code || '').toUpperCase()] || 0;
  const [y, m, d] = String(date || '').split('-').map(Number);
  if (!fee || !y || String(date).slice(0, 7) < DAT_FROM_MONTH) return { amount: 0, month: '' };
  const day = new Date(y, m - 1, d);
  const nextWeek = new Date(y, m - 1, d + 7);
  if (nextWeek.getMonth() === day.getMonth()) return { amount: 0, month: '' };
  return { amount: fee, month: day.toLocaleDateString('en-US', { month: 'long' }) };
}

// The agent's 5%: the code's commission on the settlement minus Daniel's 1% (so the cents add up to
// Jorge's total: $315.57 - $52.60 = $262.97); 5% of commission revenue when there is no total.
export function agentShare(total) {
  const round = value => Math.round(value * 100) / 100;
  if (total?.commission > 0) return round(total.commission - round((total.commissionRevenue || 0) * 0.01));
  return round((total?.commissionRevenue || 0) * 0.05);
}

// unpaidLines: the agent's unpaid trips when this week's file has no page for them (from
// unpaidReport over the kept settlements); otherwise this settlement's own unbilled trips.
export function buildIvanSettlement(settlement, { code = 'SNB', note = '', unpaidLines = null } = {}) {
  const paid = (settlement?.paid || []).filter(line => line.code === code);
  const ownUnpaid = (settlement?.unbilled || []).filter(line => line.code === code);
  const unpaid = ownUnpaid.length || !unpaidLines ? ownUnpaid : unpaidLines;
  const total = settlement?.totals?.[code] || { gross: 0, commissionRevenue: 0, commission: 0 };
  const yours = agentShare(total);
  const date = settlement?.date || '';
  const dat = datFeeFor(code, date);
  // Adjustment lines for this code (+ added, - taken off), whole to the agent.
  const adjust = adjustmentsFor(settlement, code);
  const net = Math.round((yours - dat.amount + adjust.total) * 100) / 100;
  const signed = amount => `${amount < 0 ? '-' : '+'}${money(Math.abs(amount))}`;
  const subject = `${code} Settlement Statement · ${longDay(date)}`;
  const cleanNote = String(note || '').trim();
  // From Daniel (Daniel 2026-11-28: never say it comes from Jorge).
  const intro = `Here is your ${code} settlement for the week of ${longDay(date)}.`;

  // Plain-text copy.
  const lines = [
    `${code} SETTLEMENT STATEMENT · ${longDay(date)}`, 'Broski Transportation & Logistics', '',
    'Hi Ivan,', '', cleanNote || intro, '',
    `Gross revenue: ${money(total.gross)}`, `Commission revenue: ${money(total.commissionRevenue)}`, `Your 5%: ${money(yours)}`,
    ...(dat.amount ? [`DAT subscription (${dat.month}): -${money(dat.amount)}`] : []),
    ...adjust.lines.map(line => `Adjustment ${code} ${line.freightBill} (${line.text}): ${signed(line.amount)}`),
    `NET PAY: ${money(net)}`, '',
    `PAID THIS WEEK (${paid.length})`,
    ...(paid.length ? paid.map(line => `  ${code} ${line.freightBill} · ${shortDay(line.date)} · gross ${money(line.gross)} · commission revenue ${money(line.commissionRevenue)}`) : ['  None this week.']),
    ''
  ];
  if (unpaid.length) {
    lines.push(`NOT PAID YET (${unpaid.length})`,
      ...unpaid.map(line => `  ${code} ${line.freightBill} · delivered ${shortDay(line.deliveryDate)} · ${line.shipper} · ${line.paperworkIn ? `paperwork in ${line.paperworkIn}` : 'awaiting paperwork'}`), '');
  }
  lines.push('Thank you,', 'Daniel', 'Broski Transportation & Logistics');

  const th = `style="padding:10px 12px;text-align:left;font:600 11px ${C.font};letter-spacing:1.2px;text-transform:uppercase;color:${C.dim};border-bottom:1px solid ${C.line};"`;
  const thRight = th.replace('text-align:left', 'text-align:right');
  const td = `style="padding:11px 12px;font:14px ${C.font};color:${C.text};border-bottom:1px solid ${C.line};"`;
  const tdMono = `style="padding:11px 12px;font:600 14px ${C.mono};color:${C.cyan};border-bottom:1px solid ${C.line};white-space:nowrap;"`;
  const tdRight = `style="padding:11px 12px;font:14px ${C.font};color:${C.text};border-bottom:1px solid ${C.line};text-align:right;white-space:nowrap;"`;

  const paidRows = paid.length
    ? paid.map(line => `<tr><td ${tdMono}>${code} ${escapeHtml(line.freightBill)}</td><td ${td}>${shortDay(line.date)}</td><td ${tdRight}>${money(line.gross)}</td><td ${tdRight}>${money(line.commissionRevenue)}</td></tr>`).join('')
    : `<tr><td colspan="4" ${td}>No ${code} loads were paid this week.</td></tr>`;
  const unpaidRows = unpaid.map(line => {
    const status = line.paperworkIn ? pill(`Paperwork in ${line.paperworkIn}`, C.green) : pill('Awaiting paperwork', C.amber);
    const age = daysAfter(line.deliveryDate, date);
    return `<tr><td ${tdMono}>${code} ${escapeHtml(line.freightBill)}</td><td ${td}>${shortDay(line.deliveryDate)}${age > 0 ? `<div style="font:12px ${C.font};color:${C.dim};">${age} days ago</div>` : ''}</td><td ${td}>${escapeHtml(line.shipper)}</td><td ${tdRight}>${status}</td></tr>`;
  }).join('');

  const section = (title, count, color, head, rows) => `
    <tr><td style="padding:22px 24px 8px;">
      <div style="font:700 13px ${C.font};letter-spacing:2px;text-transform:uppercase;color:${color};">${title} <span style="color:${C.dim};">· ${count}</span></div>
    </td></tr>
    <tr><td style="padding:0 18px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;background:${C.card};border:1px solid ${C.line};border-radius:12px;">
        <tr>${head}</tr>${rows}
      </table>
    </td></tr>`;

  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:${C.page};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.page};padding:24px 8px;"><tr><td align="center">
  <table role="presentation" width="640" cellpadding="0" cellspacing="0" style="width:100%;max-width:640px;background:#080d1c;border:1px solid ${C.line};border-radius:18px;overflow:hidden;">
    <tr><td style="height:4px;background:${C.cyan};background-image:linear-gradient(90deg,${C.cyan},${C.violet},${C.green});font-size:0;line-height:0;">&nbsp;</td></tr>
    <tr><td style="padding:26px 24px 18px;background:#0a1430;background-image:linear-gradient(135deg,#0a1430 0%,#151036 100%);">
      <div style="font:700 12px ${C.font};letter-spacing:3px;text-transform:uppercase;color:${C.cyan};">Broski Transportation &amp; Logistics</div>
      <div style="font:800 26px ${C.font};color:#ffffff;margin-top:8px;">${code} Settlement Statement</div>
      <div style="font:14px ${C.font};color:${C.dim};margin-top:4px;">Week of ${escapeHtml(longDay(date))} · Prepared for Ivan Lopez</div>
    </td></tr>
    <tr><td style="padding:20px 24px 4px;font:15px/1.6 ${C.font};color:${C.text};">
      Hi Ivan,<br>${escapeHtml(cleanNote || intro).replace(/\n/g, '<br>')}
    </td></tr>
    <tr><td style="padding:10px 18px 0;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        ${statTile('Gross revenue', money(total.gross), C.cyan)}
        ${statTile('Commission revenue', money(total.commissionRevenue), C.violet)}
        ${statTile('Net pay', money(net), C.green)}
      </tr></table>
    </td></tr>
    <tr><td style="padding:12px 18px 0;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;background:${C.card};border:1px solid ${C.line};border-radius:12px;">
        <tr><td style="padding:11px 14px;font:14px ${C.font};color:${C.text};border-bottom:1px solid ${C.line};">Your 5% of ${money(total.commissionRevenue)} commission revenue</td><td style="padding:11px 14px;font:600 14px ${C.font};color:${C.text};border-bottom:1px solid ${C.line};text-align:right;white-space:nowrap;">${money(yours)}</td></tr>
        ${dat.amount ? `<tr><td style="padding:11px 14px;font:14px ${C.font};color:${C.text};border-bottom:1px solid ${C.line};">DAT subscription · ${escapeHtml(dat.month)}</td><td style="padding:11px 14px;font:600 14px ${C.font};color:${C.amber};border-bottom:1px solid ${C.line};text-align:right;white-space:nowrap;">−${money(dat.amount)}</td></tr>` : ''}
        ${adjust.lines.map(line => `<tr><td style="padding:11px 14px;font:14px ${C.font};color:${C.text};border-bottom:1px solid ${C.line};">Adjustment · ${code} ${escapeHtml(line.freightBill)} · ${escapeHtml(line.text)}</td><td style="padding:11px 14px;font:600 14px ${C.font};color:${line.amount < 0 ? C.amber : C.green};border-bottom:1px solid ${C.line};text-align:right;white-space:nowrap;">${line.amount < 0 ? '−' : '+'}${money(Math.abs(line.amount))}</td></tr>`).join('')}
        <tr><td style="padding:13px 14px;font:700 13px ${C.font};letter-spacing:1.5px;text-transform:uppercase;color:${C.green};">Net pay</td><td style="padding:13px 14px;font:800 18px ${C.font};color:${C.green};text-align:right;white-space:nowrap;">${money(net)}</td></tr>
      </table>
    </td></tr>
    ${section('Paid this week', paid.length, C.cyan, `<th ${th}>Freight bill</th><th ${th}>Date</th><th ${thRight}>Gross</th><th ${thRight}>Commission rev.</th>`, paidRows)}
    ${unpaid.length ? section('Not paid yet', unpaid.length, C.amber, `<th ${th}>Freight bill</th><th ${th}>Delivered</th><th ${th}>Shipper</th><th ${thRight}>Status</th>`, unpaidRows) : ''}
    <tr><td style="padding:24px 24px 6px;font:15px/1.6 ${C.font};color:${C.text};">Thank you,<br><b>Daniel</b><br><span style="color:${C.dim};">Broski Transportation &amp; Logistics</span></td></tr>
    <tr><td style="padding:16px 24px 22px;font:11px/1.5 ${C.font};color:${C.dim};border-top:1px solid ${C.line};">
      Figures from the Landstar settlement of ${escapeHtml(longDay(date))}. Your share is 5% of ${code} commission revenue${dat.amount ? '; DAT is $50 a month, taken on the last settlement of the month' : ''}. Questions? Just reply to this email.
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;

  return { to: IVAN_EMAIL, subject, text: lines.join('\n'), html, yours, datFee: dat.amount, adjustments: adjust.total, net, paidCount: paid.length };
}

// 💵 A teammate's own part of Daniel's settlements (Daniel 2026-11-29: teammates see the same totals,
// weekly averages and pay history he does; most of them have no Gmail for the TMS to read). Only that
// code's totals and trips, never Daniel's codes. Codes that are Daniel's own (ANQ, QNX) or on hold are
// never shared. The email bot writes it to the teammate's private row 'settlement_shared'.
export function sharedCode(code) {
  const upper = String(code || '').toUpperCase();
  return Boolean(upper) && !OWN_CODES.includes(upper) && !isOnHold(upper) ? upper : '';
}
export function agentPart(settlement, code) {
  const totals = settlement?.totals || {};
  return {
    date: settlement?.date,
    totals: totals[code] ? { [code]: totals[code] } : {},
    paid: (settlement?.paid || []).filter(line => line.code === code),
    unbilled: (settlement?.unbilled || []).filter(line => line.code === code),
    adjustments: (settlement?.adjustments || []).filter(line => line.code === code)
  };
}
// { code, settlements (newest 6), weeks: [{ date, totals }] } or null when the code is in none of them.
export function sharedSettlements(code, settlements = [], weeks = []) {
  const mine = sharedCode(code);
  if (!mine) return null;
  const parts = (settlements || []).map(item => agentPart(item, mine)).filter(item => item.totals[mine] || item.paid.length || item.unbilled.length);
  const byDate = new Map((weeks || []).filter(week => week?.totals?.[mine]).map(week => [week.date, { date: week.date, totals: { [mine]: week.totals[mine] } }]));
  for (const part of parts) if (part.totals[mine]) byDate.set(part.date, { date: part.date, totals: part.totals, paidCount: part.paid.length });
  if (!parts.length && !byDate.size) return null;
  const newestFirst = (a, b) => String(b.date).localeCompare(String(a.date));
  return { code: mine, settlements: parts.sort(newestFirst).slice(0, 6), weeks: [...byDate.values()].sort(newestFirst).slice(0, 60) };
}
