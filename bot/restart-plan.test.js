const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { botsToRestart } = require('./restart-plan');

// A small fake project: two bots sharing one file, each with its own file, one lazy require and a json.
function project() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-'));
  const bot = path.join(root, 'bot');
  fs.mkdirSync(bot);
  const write = (name, text) => fs.writeFileSync(path.join(bot, name), text);
  write('a.js', "require('./shared'); require('./only-a.js');");
  write('b.js', "const x = () => require('./only-b'); require('./shared');");
  write('shared.js', "require('fs');");
  write('only-a.js', "const p = 'settings.json';");
  write('only-b.js', '');
  write('settings.json', '{}');
  return root;
}

test('only the bots that use a changed file restart (Daniel 12/16: fewer bot restarts)', () => {
  const root = project();
  const plan = changed => botsToRestart(changed, { root, bots: ['a.js', 'b.js'] });
  assert.deepEqual(plan(['bot/only-a.js']), ['a.js']);
  assert.deepEqual(plan(['bot/only-b.js']), ['b.js'], 'a require inside a function counts');
  assert.deepEqual(plan(['bot/shared.js']), ['a.js', 'b.js']);
  assert.deepEqual(plan(['bot/settings.json']), ['a.js'], 'a json counts for the bots whose files name it');
  assert.deepEqual(plan(['bot/only-a.test.js', 'src/App.jsx']), [], 'tests and screens restart no bot');
});

test("today's real bot files: a MercuryGate change leaves the chat and refresh bots alone", () => {
  const plan = botsToRestart(['bot/mercurygate.js']);
  assert.ok(plan.includes('upload.js') || plan.includes('helper.js'));
  assert.ok(!plan.includes('chat-bot.js'));
  assert.ok(!plan.includes('refresh-bot.js'));
});
