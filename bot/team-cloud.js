// A teammate's bot talks to the TMS website's server (api/team-key.js, api/_lib/teamBotRequest.js), not only to the browser
// (Daniel 2026-12-04: Jorge's Chrome never let his TMS reach his bot at 127.0.0.1). Every minute:
//   - no approved key yet: it makes one (bot/team-key.json) and asks to connect; Daniel approves it
//     in My Settings → Team status;
//   - approved: it reports its status (posting, removal and rate bots) and picks up work the
//     teammate's TMS left (removals, Remove all), confirming it on the next report.
// The same key then works for this bot's updates (bot/update.js). Run by upload.js for teammates.
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Which code this bot runs: a short fingerprint of its files (the ones in team-files.json), and since
// when it has been running. Daniel 2026-12-13: "make sure they have the last update": with this in the
// report, a teammate's bot on old code shows as such (the same fingerprint is worked out from the repo).
const STARTED_AT = Date.now();
let codeMark = null;
let codeFileMarks = null;
function codeFingerprint(dir = __dirname) {
  if (codeMark !== null) return codeMark;
  try {
    const names = (JSON.parse(fs.readFileSync(path.join(dir, 'team-files.json'), 'utf8')).files || []).map(String).sort();
    const hash = crypto.createHash('sha1');
    codeFileMarks = {};
    for (const name of names) {
      let text = '(missing)';
      try { text = fs.readFileSync(path.join(dir, name), 'utf8'); } catch { /* counted as missing */ }
      const plain = text.replace(/\r\n/g, '\n');
      hash.update(`${name}\n${plain}\n`);
      codeFileMarks[name] = text === '(missing)' ? 'missing' : crypto.createHash('sha1').update(plain).digest('hex').slice(0, 8);
    }
    codeMark = hash.digest('hex').slice(0, 12);
  } catch {
    codeMark = '';
    codeFileMarks = {};
  }
  return codeMark;
}
// The same, file by file (Daniel 2026-12-14: Ivan's bot showed another code than the repo while its
// updater found nothing new): the report names which file differs instead of one code for all.
function codeFiles(dir = __dirname) {
  codeFingerprint(dir);
  return codeFileMarks || {};
}

const SITE = process.env.TEAM_CLOUD_URL || 'https://landstar-tms-reading-cffe.vercel.app/api/team-key';
const EVERY_MS = 60 * 1000;
let nextAt = 0;
let running = false;
let acks = [];
let lastNote = '';

async function post(body, headers = {}, fetchImpl = fetch) {
  const response = await fetchImpl(SITE, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000)
  });
  const reply = await response.json().catch(() => ({}));
  return { status: response.status, body: reply };
}

// This computer's bot status, as the TMS would read it (same computer: no browser in the way).
async function localStatus(fetchImpl = fetch) {
  try {
    const response = await fetchImpl('http://127.0.0.1:47615/status', { signal: AbortSignal.timeout(5000) });
    if (!response.ok) return { state: 'off', message: 'Upload bot is not running' };
    const status = await response.json();
    // What the bot exported and what is on the board under this posting code (Daniel 2026-12-12: "work on
    // SNB bots, make sure they are exporting and importing correctly"): Daniel can only check a teammate's
    // uploads with these in the report.
    const extra = async (url, pick) => {
      try {
        const reply = await fetchImpl(url, { signal: AbortSignal.timeout(5000) });
        return reply.ok ? pick(await reply.json()) : undefined;
      } catch { return undefined; }
    };
    status.code = codeFingerprint();
    status.codeFiles = codeFiles();
    try { status.updateCheck = require('./update').lastUpdateCheck(); } catch { /* no updater here */ }
    status.startedAt = STARTED_AT;
    status.activityExports = await extra('http://127.0.0.1:47615/activity', body => body?.exports);
    status.boardPostings = await extra('http://127.0.0.1:47615/board-postings', body => body);
    return status;
  } catch {
    return { state: 'off', message: 'Upload bot is not running' };
  }
}

function applyJob(job, log) {
  if (job.type === 'unpost') {
    const queued = require('./status-server').enqueue(job.payload.postings || []);
    log(`  Cloud: ${job.payload.postings.length} load(s) to take off Landstar (queue ${queued}).`);
  } else if (job.type === 'clear-exports') {
    // 🧹 Clear export files from the TMS website (12/16).
    const { removed } = require('./clear-exports').clearExports();
    log(`  Cloud: Clear export files: ${removed} file(s) deleted.`);
  } else if (job.type === 'mass-unpost') {
    require('./mass-unpost').requestMassUnpost(job.payload.customer);
    log(`  Cloud: Remove all ${job.payload.customer} requested from the TMS.`);
  } else if (job.type === 'assign') {
    // Book Load from the TMS website (2026-12-07): this bot assigns the truck on Landstar.
    const queued = require('./status-server').enqueueAssign(job.payload.bookings || []);
    log(`  Cloud: ${job.payload.bookings.length} booked load(s) to assign on Landstar (queue ${queued}).`);
  } else if (job.type === 'tracking') {
    // Booked loads from the TMS website (2026-12-08): this bot looks them up in Clarity.
    const watching = require('./status-server').setTrackingWatch(job.payload.loads || []);
    log(`  Cloud: ${watching} booked load(s) to track in Clarity.`);
  }
}

// One round (at most every minute). deps for tests: { fetchImpl, keyStore, postingCode, now, log }.
async function syncTeamCloud({ fetchImpl = fetch, keyStore = require('./update'), postingCode, now = Date.now(), log = console.log } = {}) {
  if (running || now < nextAt) return '';
  running = true;
  nextAt = now + EVERY_MS;
  try {
    let key = keyStore.readTeamKey().key;
    if (!key) {
      key = crypto.randomBytes(32).toString('base64url');
      keyStore.saveTeamKey(key);
    }
    const code = postingCode ?? (() => { try { return require('./agent-config').readPostingCodes()[0] || ''; } catch { return ''; } })();
    const computer = os.hostname();
    const reply = await post({ action: 'report', status: await localStatus(fetchImpl), ack: acks, computer }, { 'X-Team-Key': key }, fetchImpl);
    if (reply.status === 401) {
      await post({ action: 'request', key, postingCode: code, computer }, {}, fetchImpl);
      const note = 'Waiting for Daniel to connect this bot (My Settings → Team status).';
      if (note !== lastNote) log(`  ${note}`);
      lastNote = note;
      return 'waiting';
    }
    if (reply.status !== 200) return '';
    if (lastNote) log('  Connected to the TMS through the cloud.');
    lastNote = '';
    // An approved key also works for updates: clear an earlier "refused" mark.
    const saved = keyStore.readTeamKey();
    if (saved.rejectedAt) keyStore.saveTeamKey(key);
    acks = [];
    for (const job of reply.body.jobs || []) {
      try { applyJob(job, log); } catch (error) { log(`  ! Cloud job not done: ${error.message}`); }
      acks.push(job.id);
    }
    return 'connected';
  } catch {
    return '';
  } finally {
    running = false;
  }
}

const resetTeamCloud = () => { nextAt = 0; running = false; acks = []; lastNote = ''; };

module.exports = { syncTeamCloud, resetTeamCloud, codeFingerprint, codeFiles, SITE };
