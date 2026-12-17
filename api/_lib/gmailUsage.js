// Gmail use: a meter of what each check costs, and a cache of email threads that have not changed.
// Daniel 2026-12-17 ("Yes, cut it down"): from about 10:37 AM Gmail kept answering "Quota exceeded ... Units per
// minute per user", so carrier questions (SOL Logistics, 11:40 AM) got no answer. Most checks list threads and then
// download every one of them in full every 2 minutes, even when nothing in it changed. Gmail's thread list gives
// each thread a historyId that changes whenever the thread does (a new message, a label): a thread whose historyId
// is the same as the copy already downloaded is served from that copy, without asking Gmail again.
import { AsyncLocalStorage } from 'node:async_hooks';

// Gmail's price of each kind of request, in its quota units (Gmail API usage limits).
export function gmailUnits(url, method = 'GET') {
  const text = String(url || '');
  const write = method && method !== 'GET';
  if (/\/messages\/send\b/.test(text) || /\/drafts\/send\b/.test(text)) return 100;
  if (/\/history\b/.test(text)) return 2;
  if (/\/profile\b|\/labels\b/.test(text)) return 1;
  if (/\/drafts\b/.test(text)) return write ? 10 : 5;
  if (/\/threads\b/.test(text)) return 10;
  if (/\/attachments\//.test(text)) return 5;
  return 5;
}

// Which check a request belongs to: handleParamountEmail runs each action inside runAs(action, ...).
const currentCheck = new AsyncLocalStorage();
export const runAs = (label, work) => currentCheck.run(String(label || 'other'), work);
export const checkLabel = () => currentCheck.getStore() || 'other (server timers)';

const MINUTE = 60_000;
const KEEP_MINUTES = 60;

export function createGmailMeter({ now = Date.now } = {}) {
  // minute start -> { requests, units, cached, quota, checks: { label: { requests, units, cached } } }
  const minutes = new Map();
  const bucket = () => {
    const start = Math.floor(now() / MINUTE) * MINUTE;
    if (!minutes.has(start)) {
      minutes.set(start, { requests: 0, units: 0, cached: 0, quota: 0, checks: {} });
      for (const key of minutes.keys()) if (key < start - KEEP_MINUTES * MINUTE) minutes.delete(key);
    }
    return minutes.get(start);
  };
  const check = (minute, label) => (minute.checks[label] ||= { requests: 0, units: 0, cached: 0 });
  return {
    request(url, method = 'GET', label = checkLabel()) {
      const units = gmailUnits(url, method);
      const minute = bucket();
      const item = check(minute, label);
      minute.requests += 1; minute.units += units;
      item.requests += 1; item.units += units;
    },
    cached(url, label = checkLabel()) {
      const minute = bucket();
      minute.cached += 1;
      check(minute, label).cached += 1;
    },
    quota() { bucket().quota += 1; },
    // The last `last` minutes, newest first, and each check's total over them (biggest first).
    report({ last = 15 } = {}) {
      const since = Math.floor(now() / MINUTE) * MINUTE - (Math.max(1, Math.min(KEEP_MINUTES, Number(last) || 15)) - 1) * MINUTE;
      const rows = [...minutes.entries()].filter(([start]) => start >= since).sort((a, b) => b[0] - a[0]);
      const totals = {};
      for (const [, minute] of rows) {
        for (const [label, item] of Object.entries(minute.checks)) {
          const total = (totals[label] ||= { requests: 0, units: 0, cached: 0 });
          total.requests += item.requests; total.units += item.units; total.cached += item.cached;
        }
      }
      return {
        minutes: rows.map(([start, minute]) => ({
          at: new Date(start).toISOString(), requests: minute.requests, units: minute.units, cached: minute.cached, quota: minute.quota
        })),
        checks: Object.entries(totals).map(([label, total]) => ({ label, ...total })).sort((a, b) => b.units - a.units)
      };
    }
  };
}

// A thread's historyId from a list is trusted for this long: the check that listed it downloads it right after.
export const LISTED_FRESH_MS = 3 * MINUTE;
const MAX_THREADS = 600;

const threadIdOf = url => String(url || '').match(/\/users\/me\/threads\/([A-Za-z0-9_-]+)(?:\?|$)/)?.[1] || '';
const isThreadList = url => /\/users\/me\/threads\?/.test(String(url || ''));

export function createThreadCache({ now = Date.now } = {}) {
  const listed = new Map(); // thread id -> { historyId, at }
  const copies = new Map(); // thread url -> { historyId, result }
  return {
    // A thread list came back: remember each thread's historyId.
    noteList(url, result) {
      if (!isThreadList(url)) return;
      for (const thread of result?.threads || []) {
        if (thread?.id && thread.historyId) listed.set(thread.id, { historyId: String(thread.historyId), at: now() });
      }
      if (listed.size > MAX_THREADS * 4) {
        for (const [id, item] of listed) if (now() - item.at > LISTED_FRESH_MS) listed.delete(id);
      }
    },
    // The copy already downloaded, when a list moments ago showed the thread has not changed since.
    get(url) {
      const id = threadIdOf(url);
      if (!id) return null;
      const copy = copies.get(url);
      const seen = listed.get(id);
      if (!copy || !seen || now() - seen.at > LISTED_FRESH_MS || seen.historyId !== copy.historyId) return null;
      // A copy, so a check that changes what it gets cannot change the next check's.
      return structuredClone(copy.result);
    },
    noteThread(url, result) {
      const id = threadIdOf(url);
      if (!id || !result?.historyId) return;
      copies.delete(url);
      copies.set(url, { historyId: String(result.historyId), result });
      if (copies.size > MAX_THREADS) copies.delete(copies.keys().next().value);
    },
    // Something was sent or changed: the next list shows the new historyId; nothing to drop.
    size: () => copies.size
  };
}
