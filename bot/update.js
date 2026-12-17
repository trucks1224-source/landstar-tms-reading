// Teammates' bots update themselves from GitHub (Daniel 2026-11-27: no more zips to pass
// around; nobody stays on an old copy). Run by a teammate's "Start Landstar Bot" before the
// bot starts, and asked by the running bot every 30 minutes (updateAvailable).
//
// The file list is bot/team-files.json on GitHub (teammate-setup\build.ps1 writes it). Every
// listed file is downloaded and checked first (JavaScript must compile, JSON must parse); only
// when ALL are good are the changed ones swapped in, each kept as *.bak. Private files (sign-ins,
// posting code, queues, protected loads) are never in the list and never touched. No internet,
// or anything odd: the bot just starts on the code it has.
//   node update.js           update now (prints what changed)
//   node update.js --check   only say whether an update is waiting (exit code 10 = yes)
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RAW_BASE = process.env.TEAM_UPDATE_BASE || 'https://raw.githubusercontent.com/trucks1224-source/landstar-tms-reading/main/bot/';
// With a teammate key (Daniel 2026-11-30: the repo goes private), updates come from the TMS website,
// which checks the key. The key is put in bot/team-key.json by the teammate's TMS (status-server
// /team-key). Until the repo is private, public GitHub still works as a fallback.
const SITE_BASE = process.env.TEAM_UPDATE_SITE || 'https://landstar-tms-reading-cffe.vercel.app/api/team-update?file=';
const KEY_FILE = 'team-key.json';
const MANIFEST = 'team-files.json';
const PRIVATE = /^(agent-config|protected-loads|auth|uploaded-ledger|team-key|.*queue.*|.*-state|.*-status|bot-results)\.json$|^\.env|browser-profile/i;
const SAFE_NAME = /^[\w.-]+\.(js|cjs|json)$/;
const KEY_FORMAT = /^[\w-]{20,100}$/;
const DOWNLOADS_AT_ONCE = 8;

function readTeamKey(dir = __dirname) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, KEY_FILE), 'utf8')) || {}; } catch { return {}; }
}
function saveTeamKey(key, dir = __dirname) {
  if (!KEY_FORMAT.test(String(key || ''))) throw new Error('That is not a bot key.');
  fs.writeFileSync(path.join(dir, KEY_FILE), JSON.stringify({ key, savedAt: new Date().toISOString() }));
}
// A key the website has not refused (a refused key = turned off or replaced; the TMS gets a new one).
const hasWorkingKey = (dir = __dirname) => { const saved = readTeamKey(dir); return Boolean(saved.key && !saved.rejectedAt); };
function markKeyRejected(dir = __dirname) {
  const saved = readTeamKey(dir);
  if (saved.key) fs.writeFileSync(path.join(dir, KEY_FILE), JSON.stringify({ ...saved, rejectedAt: new Date().toISOString() }));
}

async function fetchText(url, fetchImpl = fetch, headers = {}) {
  const response = await fetchImpl(`${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}`, { signal: AbortSignal.timeout(20000), headers: { 'Cache-Control': 'no-cache', ...headers } });
  if (!response.ok) throw Object.assign(new Error(`${url.split('?')[0]}: HTTP ${response.status}`), { status: response.status });
  return response.text();
}

// Does this file look whole and working?
function checkFile(name, text) {
  if (!text || !text.trim()) throw new Error(`${name} is empty`);
  if (name.endsWith('.json')) JSON.parse(text);
  else new vm.Script(text.replace(/^#!.*\n/, ''), { filename: name });
}

// The remote file list and contents: [{ name, text }] (throws on anything wrong).
async function downloadFrom(base, fetchImpl, headers) {
  const manifestText = await fetchText(`${base}${MANIFEST}`, fetchImpl, headers);
  const manifest = JSON.parse(manifestText);
  const names =(manifest.files || []).filter(name => SAFE_NAME.test(name) && !PRIVATE.test(name));
  if (!names.includes('upload.js')) throw new Error('team-files.json has no upload.js');
  // Eight at a time (2026-12-13): one after the other the 67 files took most of a minute, longer when
  // the website was slow, at every start and every check. Any file that fails still fails the lot.
  const files = new Array(names.length);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= names.length) return;
      const text = await fetchText(`${base}${names[index]}`, fetchImpl, headers);
      checkFile(names[index], text);
      files[index] = { name: names[index], text };
    }
  };
  await Promise.all(Array.from({ length: Math.min(DOWNLOADS_AT_ONCE, names.length) }, worker));
  // The list itself too (2026-12-14): it does not name itself, so a bot kept the copy from the day it
  // was installed. Ivan's was from 11/30 (42 of 66 files), and the bot's code ID (team-cloud.js, worked
  // out over the local list) never matched the repo's although every file was current.
  files.push({ name: MANIFEST, text: manifestText });
  return files;
}

// The website with this bot's key first; public GitHub when there is no key or the website is
// unreachable (that stops working once the repo is private, which is fine: no key, no update).
async function downloadTeamFiles({ base = RAW_BASE, site = SITE_BASE, dir = __dirname, fetchImpl = fetch } = {}) {
  const { key, rejectedAt } = readTeamKey(dir);
  if (key && !rejectedAt) {
    try {
      return await downloadFrom(site, fetchImpl, { 'X-Team-Key': key });
    } catch (error) {
      if (error.status === 401 || error.status === 403) markKeyRejected(dir);
    }
  }
  return downloadFrom(base, fetchImpl, {});
}

const changedFiles = (files, dir) => files.filter(({ name, text }) => {
  try { return fs.readFileSync(path.join(dir, name), 'utf8') !== text; } catch { return true; }
});

// { changed: [names], packagesChanged }
async function applyUpdate({ dir = __dirname, base = RAW_BASE, fetchImpl = fetch, log = console.log } = {}) {
  const files = await downloadTeamFiles({ base, dir, fetchImpl });
  const changed = changedFiles(files, dir);
  if (!changed.length) return { changed: [], packagesChanged: false };
  // Write every new file next to its old one first, then swap them all in.
  for (const { name, text } of changed) fs.writeFileSync(path.join(dir, `${name}.new`), text);
  for (const { name } of changed) {
    const target = path.join(dir, name);
    if (fs.existsSync(target)) fs.copyFileSync(target, `${target}.bak`);
    fs.renameSync(`${target}.new`, target);
  }
  const packagesChanged = changed.some(({ name }) => name === 'package.json' || name === 'package-lock.json');
  log(`Bot updated: ${changed.map(file => file.name).join(', ')}.`);
  return { changed: changed.map(file => file.name), packagesChanged };
}

// How the last check went, for the bot report (2026-12-14): a failed download used to look the same as
// "nothing new", so a bot that could not reach the update site seemed up to date.
let lastCheck = null;
const lastUpdateCheck = () => lastCheck;

// Is newer code waiting on GitHub? (The running bot asks every 30 minutes.)
async function updateAvailable({ dir = __dirname, base = RAW_BASE, fetchImpl = fetch, now = Date.now } = {}) {
  try {
    const changed = changedFiles(await downloadTeamFiles({ base, dir, fetchImpl }), dir).map(file => file.name);
    lastCheck = { at: now(), result: changed.length ? 'update waiting' : 'up to date', changed: changed.slice(0, 20) };
    return changed.length > 0;
  } catch (error) {
    lastCheck = { at: now(), result: 'failed', error: String(error?.message || error).slice(0, 200) };
    return false;
  }
}

module.exports = { applyUpdate, updateAvailable, lastUpdateCheck, downloadTeamFiles, checkFile, PRIVATE, saveTeamKey, readTeamKey, hasWorkingKey };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--check')) {
      const waiting = await updateAvailable();
      console.log(waiting ? 'An update is waiting.' : 'Up to date.');
      process.exit(waiting ? 10 : 0);
    }
    try {
      console.log('Checking for a bot update...');
      const { changed, packagesChanged } = await applyUpdate();
      if (!changed.length) console.log('The bot is up to date.');
      if (packagesChanged) {
        console.log('Updating the bot packages (a minute)...');
        const { spawnSync } = require('child_process');
        const result = spawnSync('npm.cmd', ['ci', '--omit=dev', '--no-audit', '--no-fund'], { cwd: __dirname, stdio: 'inherit', shell: false });
        if (result.status !== 0) console.log('Package update failed; the bot starts with what it has. Run Setup again if it does not start.');
      }
    } catch (error) {
      console.log(`No update this time (${error.message}). Starting the bot as it is.`);
    }
  })();
}
