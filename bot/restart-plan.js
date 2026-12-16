// Which bots an update must restart (Daniel 2026-12-16: "Do the fewer bot restarts" - the bots were
// "closing and opening too often": every change to any bot file restarted all of them).
// Each bot's own files are found by following its require()/import() lines from its start file; only the
// bots that use a changed file are restarted. A changed .json counts for the bots whose files name it.
// Used by new-pc/update.ps1:  node bot/restart-plan.js <changed paths...>
// prints the bot start files to restart, one per line (nothing = none). Anything unexpected: every bot.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BOTS = ['upload.js', 'helper.js', 'removal.js', 'rates.js', 'refresh-bot.js', 'email-bot.js', 'chat-bot.js'];
const LINK = /(?:require|import)\s*\(\s*['"`](\.{1,2}\/[^'"`]+)['"`]\s*\)/g;

function resolve(from, spec) {
  const base = path.resolve(path.dirname(from), spec);
  for (const file of [base, `${base}.js`, `${base}.mjs`, `${base}.cjs`, path.join(base, 'index.js')]) {
    try { if (fs.statSync(file).isFile()) return file; } catch { /* next */ }
  }
  return null;
}

// Every file a start file loads, itself included (absolute paths), with each one's text.
function filesOf(start) {
  const seen = new Map();
  const todo = [start];
  while (todo.length) {
    const file = todo.pop();
    if (seen.has(file)) continue;
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    seen.set(file, text);
    if (!/\.(c|m)?js$/.test(file)) continue;
    for (const match of text.matchAll(LINK)) {
      const next = resolve(file, match[1]);
      if (next && !seen.has(next)) todo.push(next);
    }
  }
  return seen;
}

// The bots (start file names) that use one of the changed files (paths from the project folder, "/" or "\").
function botsToRestart(changed, { root = ROOT, bots = BOTS } = {}) {
  const wanted = changed.map(item => String(item).trim()).filter(Boolean)
    .filter(item => !/\.test\.js$/i.test(item));
  if (!wanted.length) return [];
  const abs = wanted.map(item => path.resolve(root, item));
  const restart = [];
  for (const bot of bots) {
    const start = path.join(root, 'bot', bot);
    if (!fs.existsSync(start)) continue;
    const files = filesOf(start);
    const uses = abs.some(file => {
      if (files.has(file)) return true;
      if (!/\.json$/i.test(file)) return false;
      const name = path.basename(file, '.json');
      return [...files.values()].some(text => text.includes(name));
    });
    if (uses) restart.push(bot);
  }
  return restart;
}

if (require.main === module) {
  try {
    process.stdout.write(botsToRestart(process.argv.slice(2)).join('\n'));
  } catch {
    process.stdout.write(BOTS.join('\n'));
  }
}

module.exports = { botsToRestart, filesOf, BOTS };
