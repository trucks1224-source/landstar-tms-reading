const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Daniel 2026-12-16: "re-import the big list this morning" - the newest big list the TMS took goes back in the inbox.
test('the newest big list of the last day goes back in the inbox as a new file; nothing else', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inbox-'));
  process.env.CHAT_INBOX_DIR = dir;
  delete require.cache[require.resolve('./chat-inbox')];
  const inbox = require('./chat-inbox');
  const now = Date.parse('2026-12-16T13:00:00Z');
  const put = (at, label, bytes) => {
    const name = inbox.addToInbox(Buffer.from(bytes), '', { fileName: 'allLoadsSearch_Export.xlsx', label, kind: 'rxo' }, at);
    inbox.markInboxDone(name);
    return name;
  };
  assert.equal(inbox.redoNewestBigList(now), '', 'nothing taken yet');
  put(now - 30 * 60 * 60 * 1000, 'big list', 'yesterday');
  put(now - 6 * 60 * 60 * 1000, 'big list', 'this morning');
  put(now - 5 * 60 * 60 * 1000, 'reefer', 'reefer list');
  const name = inbox.redoNewestBigList(now);
  assert.ok(name);
  const waiting = inbox.listInbox();
  assert.equal(waiting.length, 1);
  assert.equal(waiting[0].label, 'big list');
  assert.equal(fs.readFileSync(inbox.inboxFilePath(name), 'utf8'), 'this morning');
  delete process.env.CHAT_INBOX_DIR;
  delete require.cache[require.resolve('./chat-inbox')];
});
