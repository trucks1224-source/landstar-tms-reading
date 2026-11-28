// Why did a posting leave the Landstar board? (Daniel 2026-11-28: repost loads that dropped off.)
// The TMS sends the Landstar #s of loads that fell off (POST /repost-check); the removal bot looks
// each one up on the portal and saves a verdict the TMS reads from /status:
//   repost  - canceled or expired: safe to post again
//   booked  - "Promoted", assigned, covered...: never reposted (Daniel is told)
//   unknown - anything else: left alone
const fs = require('fs');
const path = require('path');

const JOB_FILE = path.join(__dirname, 'repost-check-job.json');
const RESULT_FILE = path.join(__dirname, 'repost-check-results.json');
const MAX_PER_RUN = 40;
const KEEP_MS = 24 * 60 * 60 * 1000;

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
const writeJson = (file, value) => {
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value));
  fs.renameSync(temp, file);
};

function judgePosting(httpStatus, record) {
  if (httpStatus === 404 || httpStatus === 410) return { verdict: 'unknown', status: `HTTP ${httpStatus}` };
  if (!httpStatus || httpStatus >= 400) return { verdict: 'unknown', status: `HTTP ${httpStatus || '?'}` };
  const statuses = [];
  (function walk(value, key) {
    if (Array.isArray(value)) return value.forEach(item => walk(item, key));
    if (value && typeof value === 'object') return Object.entries(value).forEach(([k, v]) => walk(v, k));
    if (/status/i.test(key || '') && typeof value === 'string' && value.trim()) statuses.push(value.trim());
  })(record, '');
  const status = statuses[0] || '';
  // Booked: Landstar's record has no truck, but it carries the freight bill (Daniel 2026-11-28:
  // the TMS marks the load BOOKED by itself).
  const freightBill = String(record?.data?.reservedFreightBillNumber || '').trim();
  if (statuses.some(s => /promot|assign|cover|book|dispatch|tender|accept/i.test(s))) return { verdict: 'booked', status, ...(freightBill ? { freightBill } : {}) };
  if (statuses.some(s => /^avail/i.test(s))) return { verdict: 'unknown', status }; // still live: the board read will catch it
  if (statuses.some(s => /cancel|expir|delet|inactive|withdraw|remov|void/i.test(s))) return { verdict: 'repost', status };
  return { verdict: 'unknown', status };
}

function requestRepostCheck(loads, now = Date.now()) {
  const ids = [...new Set((loads || []).map(load => String(load.landstarLoadId || '').replace(/\D/g, '')).filter(Boolean))].slice(0, 200);
  if (!ids.length) return { queued: 0 };
  const pending = readJson(JOB_FILE, { ids: [] });
  const next = [...new Set([...(pending.ids || []), ...ids])].slice(0, 400);
  writeJson(JOB_FILE, { ids: next, at: now });
  return { queued: ids.length };
}

function readRepostResults(now = Date.now()) {
  const results = readJson(RESULT_FILE, {});
  return Object.fromEntries(Object.entries(results).filter(([, result]) => now - Number(result.at || 0) < KEEP_MS));
}

// Removal bot: looks up the waiting Landstar #s (up to MAX_PER_RUN per run) and saves the verdicts.
async function runRepostCheck(context, log = console.log) {
  const job = readJson(JOB_FILE, null);
  const ids = (job?.ids || []).slice(0, MAX_PER_RUN);
  if (!ids.length) return false;
  const { openBoard } = require('./rate-check');
  await openBoard(context, () => {});
  const portal = await context.newPage();
  try {
    await portal.goto('https://portal.landstaronline.com/agent', { waitUntil: 'domcontentloaded' }).catch(() => {});
    await portal.waitForURL(/portal\.landstaronline\.com\/agent/, { timeout: 60000 }).catch(() => {});
    await portal.waitForTimeout(5000);
    const answers = await portal.evaluate(async list => {
      let token = null;
      for (const store of [sessionStorage, localStorage]) {
        for (let i = 0; i < store.length; i += 1) {
          const key = store.key(i);
          if (/oidc\.user/i.test(key)) { try { token = JSON.parse(store.getItem(key)).access_token || token; } catch { /* next */ } }
        }
      }
      if (!token) throw new Error('Not signed in to the Landstar portal');
      const out = [];
      for (const id of list) {
        const response = await fetch(`/loadboards/v1/availableLoad/agent/PORTAL/${id}`, { headers: { Authorization: `Bearer ${token}` } });
        out.push({ id, httpStatus: response.status, body: await response.text().catch(() => '') });
      }
      return out;
    }, ids);
    const results = readRepostResults();
    const now = Date.now();
    for (const answer of answers) {
      let record = null;
      try { record = JSON.parse(answer.body); } catch { record = null; }
      results[answer.id] = { ...judgePosting(answer.httpStatus, record), at: now };
    }
    writeJson(RESULT_FILE, results);
    const counts = {};
    answers.forEach(answer => { const verdict = results[answer.id].verdict; counts[verdict] = (counts[verdict] || 0) + 1; });
    log(`Repost check: ${answers.length} dropped posting(s): ${Object.entries(counts).map(([verdict, count]) => `${count} ${verdict}`).join(', ')} (statuses: ${[...new Set(answers.map(answer => results[answer.id].status))].join(', ')}).`);
    const rest = (readJson(JOB_FILE, { ids: [] }).ids || []).filter(id => !ids.includes(id));
    if (rest.length) writeJson(JOB_FILE, { ids: rest, at: now }); else fs.unlinkSync(JOB_FILE);
    return true;
  } finally {
    await portal.close().catch(() => {});
  }
}

module.exports = { judgePosting, requestRepostCheck, readRepostResults, runRepostCheck };
