const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { teamOfferChat, readChatConfig } = require('./chat-inbox');

test("AHP, ANP, SNB and ATK get a send-only LANDJA18 chat for their own offers (Daniel 12/16)", () => {
  assert.equal(teamOfferChat({ team: false, codes: ['SNB'] }), null, "Daniel's own bot: not this");
  assert.equal(teamOfferChat({ team: true, codes: ['AAQ'] }), null, 'other agents: not set up');
  for (const code of ['AHP', 'ANP', 'SNB', 'ATK']) {
    const chat = teamOfferChat({ team: true, codes: [code] });
    assert.equal(chat.kind, 'rxo');
    assert.equal(chat.sendOnly, true, 'offers only: the lists there stay Daniel\'s');
  }
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'chatcfg-')), 'config.json');
  fs.writeFileSync(file, JSON.stringify({ enabled: false, chats: [] }));
  const config = readChatConfig(file, { team: true, codes: ['ANP'] });
  assert.equal(config.enabled, true, 'turned on for them');
  assert.deepEqual(config.chats.map(chat => [chat.kind, chat.sendOnly]), [['rxo', true]]);
  assert.equal(readChatConfig(file, { team: false }).enabled, false);
});
