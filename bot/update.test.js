const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { applyUpdate, updateAvailable } = require('./update');

const remote = files => async url => {
  const name = String(url).split('?')[0].split('/').pop();
  if (!(name in files)) return { ok: false, status: 404, text: async () => '' };
  return { ok: true, status: 200, text: async () => files[name] };
};

test('a teammate bot takes the new files from GitHub, keeps a .bak, never touches private files', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'teambot-'));
  fs.writeFileSync(path.join(dir, 'upload.js'), 'console.log("old");');
  fs.writeFileSync(path.join(dir, 'rate-check.js'), 'module.exports = 1;');
  fs.writeFileSync(path.join(dir, 'agent-config.json'), '{"postingCodes":["SNB"]}');
  const files = {
    'team-files.json': JSON.stringify({ files: ['upload.js', 'rate-check.js', 'agent-config.json', 'unpost-queue.json'] }),
    'upload.js': 'console.log("new");',
    'rate-check.js': 'module.exports = 1;',
    'agent-config.json': '{"postingCodes":["ANQ"]}',
    'unpost-queue.json': '[]'
  };
  assert.equal(await updateAvailable({ dir, base: 'https://x/bot/', fetchImpl: remote(files) }), true);
  const result = await applyUpdate({ dir, base: 'https://x/bot/', fetchImpl: remote(files), log: () => {} });
  assert.deepEqual(result.changed, ['upload.js', 'team-files.json'], 'the changed file, and the file list itself (12/14)');
  assert.equal(fs.readFileSync(path.join(dir, 'team-files.json'), 'utf8'), files['team-files.json'], 'the bot keeps the current list');
  assert.equal(fs.readFileSync(path.join(dir, 'upload.js'), 'utf8'), 'console.log("new");');
  assert.equal(fs.readFileSync(path.join(dir, 'upload.js.bak'), 'utf8'), 'console.log("old");');
  assert.equal(fs.readFileSync(path.join(dir, 'agent-config.json'), 'utf8'), '{"postingCodes":["SNB"]}', 'their posting code is never replaced');
  assert.equal(fs.existsSync(path.join(dir, 'unpost-queue.json')), false, 'queues are never downloaded');
  assert.equal(await updateAvailable({ dir, base: 'https://x/bot/', fetchImpl: remote(files) }), false, 'now up to date');
});

test('one broken file means no update at all (the bot keeps the code it has)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'teambot-'));
  fs.writeFileSync(path.join(dir, 'upload.js'), 'console.log("old");');
  fs.writeFileSync(path.join(dir, 'rate-check.js'), 'module.exports = 1;');
  const files = {
    'team-files.json': JSON.stringify({ files: ['upload.js', 'rate-check.js'] }),
    'upload.js': 'console.log("new");',
    'rate-check.js': 'module.exports = {'
  };
  await assert.rejects(applyUpdate({ dir, base: 'https://x/bot/', fetchImpl: remote(files), log: () => {} }));
  assert.equal(fs.readFileSync(path.join(dir, 'upload.js'), 'utf8'), 'console.log("old");', 'nothing was swapped');
  assert.equal(await updateAvailable({ dir, base: 'https://x/bot/', fetchImpl: remote({}) }), false, 'no internet: no update, no crash');
});

test('with a teammate key the bot updates through the TMS website; a refused key falls back and is marked', async () => {
  const { saveTeamKey, readTeamKey, hasWorkingKey } = require('./update');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'teambot-'));
  fs.writeFileSync(path.join(dir, 'upload.js'), 'console.log("old");');
  assert.throws(() => saveTeamKey('short', dir));
  saveTeamKey('k'.repeat(43), dir);
  assert.equal(hasWorkingKey(dir), true);
  const files = { 'team-files.json': JSON.stringify({ files: ['upload.js'] }), 'upload.js': 'console.log("site");' };
  const seen = [];
  const site = accept => async (url, options) => {
    const file = new URL(url).searchParams.get('file');
    seen.push({ file, key: options.headers['X-Team-Key'] });
    if (file) return accept ? { ok: true, status: 200, text: async () => files[file] } : { ok: false, status: 401, text: async () => '' };
    return remote({ ...files, 'upload.js': 'console.log("github");' })(url);
  };
  await applyUpdate({ dir, base: 'https://x/bot/', fetchImpl: site(true), log: () => {} });
  assert.equal(fs.readFileSync(path.join(dir, 'upload.js'), 'utf8'), 'console.log("site");');
  assert.equal(seen[0].key, 'k'.repeat(43), 'the key goes in the header');
  await applyUpdate({ dir, base: 'https://x/bot/', fetchImpl: site(false), log: () => {} });
  assert.equal(fs.readFileSync(path.join(dir, 'upload.js'), 'utf8'), 'console.log("github");', 'public GitHub while the repo is public');
  assert.ok(readTeamKey(dir).rejectedAt);
  assert.equal(hasWorkingKey(dir), false, 'the TMS gets a new key');
});

test('bot files are downloaded eight at a time, kept in order, and one bad file still fails the lot (12/13)', async () => {
  const { downloadTeamFiles } = require('./update');
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'team-update-'));
  const names = ['upload.js', ...Array.from({ length: 20 }, (_, index) => `file${index}.js`)];
  let running = 0;
  let most = 0;
  const serve = bad => async url => {
    const name = String(url).split('?')[0].split('/').pop();
    running += 1;
    most = Math.max(most, running);
    await new Promise(resolve => setTimeout(resolve, 5));
    running -= 1;
    const text = name === 'team-files.json' ? JSON.stringify({ files: names }) : name === bad ? 'this is ( not javascript' : `// ${name}\nmodule.exports = 1;\n`;
    return { ok: true, status: 200, text: async () => text };
  };
  const files = await downloadTeamFiles({ base: 'https://example.test/bot/', dir, fetchImpl: serve('') });
  assert.deepEqual(files.map(file => file.name), [...names, 'team-files.json'], 'in the order of the list, then the list itself');
  assert.ok(most > 1 && most <= 8, `several at once, never more than 8 (was ${most})`);
  await assert.rejects(() => downloadTeamFiles({ base: 'https://example.test/bot/', dir, fetchImpl: serve('file7.js') }));
});

test('the bot remembers how its last update check went, so a failed download no longer looks up to date (12/14)', async () => {
  const { lastUpdateCheck } = require('./update');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'teambot-'));
  fs.writeFileSync(path.join(dir, 'upload.js'), 'console.log("old");');
  const files = { 'team-files.json': JSON.stringify({ files: ['upload.js'] }), 'upload.js': 'console.log("new");' };
  await updateAvailable({ dir, base: 'https://x/bot/', fetchImpl: remote(files), now: () => 5 });
  assert.deepEqual(lastUpdateCheck(), { at: 5, result: 'update waiting', changed: ['upload.js', 'team-files.json'] });
  await updateAvailable({ dir, base: 'https://x/bot/', fetchImpl: remote({}), now: () => 6 });
  assert.equal(lastUpdateCheck().result, 'failed');
  assert.match(lastUpdateCheck().error, /404/);
});

test('a bot with an old copy of the file list takes the new list, so its code ID matches the repo (12/14: Ivan\'s list was from 11/30)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'teambot-'));
  fs.writeFileSync(path.join(dir, 'upload.js'), 'console.log("same");');
  fs.writeFileSync(path.join(dir, 'team-files.json'), JSON.stringify({ files: ['upload.js'] }));
  const files = {
    'team-files.json': JSON.stringify({ files: ['upload.js', 'rate-check.js'] }),
    'upload.js': 'console.log("same");',
    'rate-check.js': 'module.exports = 1;'
  };
  assert.equal(await updateAvailable({ dir, base: 'https://x/bot/', fetchImpl: remote(files) }), true);
  const result = await applyUpdate({ dir, base: 'https://x/bot/', fetchImpl: remote(files), log: () => {} });
  assert.deepEqual(result.changed, ['rate-check.js', 'team-files.json']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'team-files.json'), 'utf8')).files, ['upload.js', 'rate-check.js']);
  assert.equal(await updateAvailable({ dir, base: 'https://x/bot/', fetchImpl: remote(files) }), false, 'then it is up to date: no restart loop');
});
