'use strict';
// Has the carrier accepted Landstar's load tender? (Daniel 2026-12-17, his video: in MercuryGate's route
// list a tendered load shows "Tendered" / "Waiting On Carrier Response" and, once the carrier clicks
// Accept and the list is refreshed, "Booked" / "Handoff to CorpAdmin".) Read only: the helper bot searches
// each waiting freight bill in MercuryGate and reads the load's status from the search answer.
// The TMS server (vite.config.js) writes the freight bills still waiting to tender-pending.json; the helper
// writes the accepted ones to tender-accepted.json, which stops the hourly "please accept" emails
// (api/_lib/tenderReminders.js).
const fs = require('fs');
const path = require('path');

const PENDING_FILE = path.join(__dirname, 'tender-pending.json');
const ACCEPTED_FILE = path.join(__dirname, 'tender-accepted.json');
const SEARCH_BOX = 'input[placeholder="Search..."]';

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };

// [freight bill] the server says are still waiting (a list older than an hour is stale: none).
function readPendingTenders(now = Date.now()) {
  const saved = readJson(PENDING_FILE, {});
  if (!Array.isArray(saved.bills) || !(now - Number(saved.at || 0) < 60 * 60 * 1000)) return [];
  const accepted = readAcceptedTenders();
  return saved.bills.map(String).filter(bill => /^\d{5,}$/.test(bill) && !accepted[bill]);
}

function writePendingTenders(bills, now = Date.now()) {
  fs.writeFileSync(PENDING_FILE, JSON.stringify({ at: now, bills: [...new Set((bills || []).map(String))] }, null, 2));
}

// { [freight bill]: { at, status } }
function readAcceptedTenders() {
  const saved = readJson(ACCEPTED_FILE, {});
  return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
}

function markTenderAccepted(bill, status, now = Date.now()) {
  const saved = readAcceptedTenders();
  saved[String(bill)] = { at: now, status: String(status || '') };
  // Two weeks are kept.
  for (const [key, item] of Object.entries(saved)) if (now - Number(item?.at || 0) > 14 * 86400000) delete saved[key];
  fs.writeFileSync(ACCEPTED_FILE, JSON.stringify(saved, null, 2));
}

// The status texts in one MercuryGate route (search answer): every string under a key that names a
// status or an activity, nested objects included.
function routeStatuses(route, depth = 0) {
  const found = [];
  if (!route || typeof route !== 'object' || depth > 3) return found;
  for (const [key, value] of Object.entries(route)) {
    if (typeof value === 'string' && /status|activity/i.test(key) && value.trim()) found.push(value.trim());
    else if (value && typeof value === 'object') found.push(...routeStatuses(value, depth + 1));
  }
  return found;
}

// 'accepted' | 'waiting' | 'unknown'. Booked (or any later step) = the carrier accepted; Tendered /
// Waiting On Carrier Response = not yet.
function tenderVerdict(statuses) {
  const list = (statuses || []).map(String);
  if (list.some(text => /^(booked|dispatched|in transit|arrived|picked|loaded|delivered|completed?)\b|handoff to corp/i.test(text))) return 'accepted';
  if (list.some(text => /tender|waiting on carrier/i.test(text))) return 'waiting';
  return 'unknown';
}

// The search answer (POST /rest/routes/) for one freight bill.
async function searchRoutes(page, bill) {
  const search = page.locator(SEARCH_BOX).first();
  const answer = page.waitForResponse(response => /\/rest\/routes\/?$/.test(new URL(response.url()).pathname)
    && response.request().method() === 'POST' && /anyRef/.test(response.request().postData() || ''), { timeout: 45000 }).catch(() => null);
  await search.click({ clickCount: 3 });
  await search.fill(String(bill));
  await search.press('Enter');
  const response = await answer;
  const routes = response ? await response.json().catch(() => []) : [];
  await page.locator('.icon-close').filter({ visible: true }).first().click().catch(() => {});
  return (Array.isArray(routes) ? routes : []).filter(item => item?.oid > 0);
}

// Looks up every waiting tender (up to 10) and records the accepted ones. -> [{ bill, verdict, statuses }]
async function checkTenderStatus(context, log = () => {}) {
  const bills = readPendingTenders().slice(0, 10);
  if (!bills.length) return [];
  const { openMercuryGate } = require('./mercurygate');
  const page = await context.newPage();
  const results = [];
  try {
    await openMercuryGate(page, log);
    for (const bill of bills) {
      const routes = await searchRoutes(page, bill).catch(() => []);
      const statuses = routes.flatMap(route => routeStatuses(route));
      const verdict = routes.length ? tenderVerdict(statuses) : 'unknown';
      if (verdict === 'accepted') markTenderAccepted(bill, statuses.join(' / '));
      // A status this does not know yet: the route is saved once so it can be taught.
      if (verdict === 'unknown' && routes.length) {
        try { fs.writeFileSync(path.join(__dirname, 'logs', `tender-route-${bill}.json`), JSON.stringify(routes[0], null, 2)); } catch { /* logs folder missing */ }
      }
      log(`  Tender ${bill}: ${verdict}${statuses.length ? ` (${statuses.slice(0, 4).join(' / ')})` : routes.length ? '' : ' (not found in MercuryGate)'}`);
      results.push({ bill, verdict, statuses });
    }
  } finally {
    await page.close().catch(() => {});
  }
  return results;
}

module.exports = { PENDING_FILE, ACCEPTED_FILE, readPendingTenders, writePendingTenders, readAcceptedTenders, markTenderAccepted, routeStatuses, tenderVerdict, checkTenderStatus };
