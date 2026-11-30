// Truck and driver per freight bill, from Landstar Clarity's freight list (Daniel 2026-11-30: "fill
// the truck and driver from Clarity" for loads booked on the Landstar website instead of the TMS).
// clarity.js saves the list every time it reads it; the status server hands it to the TMS
// (GET /status clarityFreight), which fills an empty truck / driver on a booked load with the same
// freight bill. Read-only on Clarity. Tested in clarity-freight.test.js.
const fs = require('fs');
const path = require('path');

const FILE = process.env.CLARITY_FREIGHT_FILE || path.join(__dirname, 'clarity-freight.json');
const FRESH_MS = 2 * 60 * 60 * 1000;
const clean = value => String(value ?? '').trim();

// Clarity list rows -> { freightBill: { truck, trailer, driver, billTo } }.
function freightFromRows(rows) {
  const bills = {};
  for (const row of rows || []) {
    const freightBill = clean(row?.orderId);
    if (!freightBill) continue;
    const driver = [row.operator?.firstName, row.operator?.lastName].map(clean).filter(Boolean).join(' ');
    bills[freightBill] = {
      truck: clean(row.tractorId).replace(/^0+/, ''),
      trailer: clean(row.trailerId),
      driver,
      billTo: clean(row.freight?.billToCustomer)
    };
  }
  return bills;
}

// Keeps earlier bills too (Clarity drops a load near delivery), newest read wins.
function saveClarityFreight(rows, now = Date.now(), file = FILE) {
  let saved = { bills: {} };
  try { saved = JSON.parse(fs.readFileSync(file, 'utf8')) || { bills: {} }; } catch { /* first time */ }
  const bills = { ...(saved.bills || {}) };
  for (const [bill, info] of Object.entries(freightFromRows(rows))) bills[bill] = { ...info, at: now };
  // Forget bills not seen for 10 days.
  for (const [bill, info] of Object.entries(bills)) if (now - (info.at || 0) > 10 * 24 * 60 * 60 * 1000) delete bills[bill];
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({ at: now, bills }));
  fs.renameSync(temp, file);
}

function readClarityFreight(now = Date.now(), file = FILE) {
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    return saved && now - (saved.at || 0) < FRESH_MS ? saved : null;
  } catch {
    return null;
  }
}

module.exports = { freightFromRows, saveClarityFreight, readClarityFreight };
