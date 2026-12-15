const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-bot-'));
process.env.CHAT_INBOX_DIR = path.join(dir, 'inbox');
process.env.CHAT_BOT_CONFIG_FILE = path.join(dir, 'config.json');
process.env.CHAT_BOT_STATUS_FILE = path.join(dir, 'status.json');
process.env.CHAT_BOT_SEEN_FILE = path.join(dir, 'seen.json');

const inbox = require('./chat-inbox');
const { pickListImages, imageKey, fullSizeUrl, pickSpreadsheets, attachmentId, spreadsheetDownloadUrl, pickListLabel, isSignedInUrl, newAfterLastSeen } = require('./chat-bot');

test('only items below the last one seen are new (older history loading above is not)', () => {
  const seenKeys = new Set(['b', 'c']);
  const isSeen = item => seenKeys.has(item);
  assert.deepEqual(newAfterLastSeen(['old1', 'b', 'old2', 'c', 'new1', 'new2'], isSeen), ['new1', 'new2']);
  assert.deepEqual(newAfterLastSeen(['history', 'b', 'c'], isSeen), [], 'history above is never new');
  assert.deepEqual(newAfterLastSeen(['x', 'y'], isSeen), [], 'nothing seen on the page: nothing is new');
});

test('signed in only when Google leaves the bot on Gmail or Chat', () => {
  assert.equal(isSignedInUrl('https://mail.google.com/mail/u/0/#chat/space/AAAAA4kpZmM'), true);
  assert.equal(isSignedInUrl('https://chat.google.com/room/AAAA'), true);
  assert.equal(isSignedInUrl('https://accounts.google.com/v3/signin/rejected?continue=https%3A%2F%2Fmail.google.com'), false);
  assert.equal(isSignedInUrl('https://workspace.google.com/gmail/'), false, 'the "about Gmail" page');
  assert.equal(isSignedInUrl('https://mail.google.com/'), false, 'not into the inbox yet');
});

test('RXO list label: the message just above the file ("big list", "fbs", "reefer")', () => {
  // As LANDJA18 shows it: a message, then the file chip; the previous file's chip text in between.
  assert.equal(pickListLabel(['Tyler Cook', 'yessir otw in a sec', 'big list']), 'big list');
  assert.equal(pickListLabel(['allLoadsSearch_Export - 2026-11-27T08…', 'fbs']), 'fbs');
  assert.equal(pickListLabel(['reefer', '8:12 AM', 'allLoadsSearch_Export - 2026-11-27T08.xlsx']), 'reefer', 'times and file names are skipped');
  assert.equal(pickListLabel([]), '');
  assert.equal(pickListLabel(['solar', 'Only visible to you']), 'solar', "Gmail's own notices are skipped");
  assert.equal(pickListLabel(['solar', ',']), 'solar', 'a lone comma is not a name');
  assert.equal(pickListLabel(['$$']), '$$');
});

const writeConfig = value => fs.writeFileSync(process.env.CHAT_BOT_CONFIG_FILE, JSON.stringify(value));

test('the Google Chat bot is off until enabled with at least one chat address', () => {
  fs.rmSync(process.env.CHAT_BOT_CONFIG_FILE, { force: true });
  assert.equal(inbox.readChatConfig().enabled, false, 'no config file = off');
  writeConfig({ enabled: true, chats: [{ name: 'LANDJA.18', kind: 'rxo', url: '' }] });
  assert.equal(inbox.readChatConfig().enabled, false, 'no address yet = off');
  writeConfig({ enabled: true, chats: [
    { name: 'Para', kind: 'para', url: 'https://chat.google.com/room/AAAA' },
    { name: 'LANDJA.18', kind: 'rxo', url: '' }
  ] });
  const config = inbox.readChatConfig();
  assert.equal(config.enabled, true);
  assert.deepEqual(config.chats.map(chat => chat.kind), ['para']);
  assert.deepEqual(config.missing, ['LANDJA.18']);
  writeConfig({ enabled: true, chats: [{ name: 'Bad', url: 'https://evil.example.com/room' }] });
  assert.equal(inbox.readChatConfig().enabled, false, 'only Google Chat addresses');
});

test('only big pictures count as lists, each once', () => {
  const picked = pickListImages([
    { src: 'https://lh3.googleusercontent.com/abc=w512-h300', width: 1200, height: 700 },
    { src: 'https://lh3.googleusercontent.com/abc=w1024-h600', width: 1200, height: 700 },
    { src: 'https://lh3.googleusercontent.com/avatar=s32', width: 32, height: 32 },
    { src: 'data:image/png;base64,xxx', width: 900, height: 900 }
  ]);
  assert.equal(picked.length, 1, 'same picture at two sizes; avatar and inline data skipped');
  assert.equal(imageKey('https://lh3.googleusercontent.com/abc=w512-h300'), 'https://lh3.googleusercontent.com/abc');
  assert.equal(fullSizeUrl('https://lh3.googleusercontent.com/abc=w512-h300'), 'https://lh3.googleusercontent.com/abc=s0');
});

test('RXO spreadsheets: Excel and CSV attachments are picked, each attachment once', () => {
  const sheets = pickSpreadsheets([
    { fileName: 'RXO ATZ H 11-27.xlsx', href: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit' },
    { fileName: 'RXO ATZ H 11-27.xlsx', href: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view' },
    { fileName: 'loads.csv', href: 'https://chat.google.com/u/0/api/get_attachment_url?url_type=DOWNLOAD_URL&attachment_token=XYZ&auth=abc' },
    { fileName: 'notes.pdf', href: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz99999/view' }
  ]);
  assert.deepEqual(sheets.map(sheet => sheet.fileName), ['RXO ATZ H 11-27.xlsx', 'loads.csv']);
  assert.equal(attachmentId('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz99999/view'), '1AbCdEfGhIjKlMnOpQrStUvWxYz99999');
  assert.equal(spreadsheetDownloadUrl('https://docs.google.com/spreadsheets/d/ABC123/edit#gid=0'), 'https://docs.google.com/spreadsheets/d/ABC123/export?format=xlsx');
  assert.equal(spreadsheetDownloadUrl('https://drive.google.com/file/d/XYZ789/view'), 'https://drive.google.com/uc?export=download&id=XYZ789');
});

test('inbox: saves pictures and spreadsheets with their chat, lists them, moves them out when done', () => {
  const picture = inbox.addToInbox(Buffer.from('png-bytes'), 'image/png', { chat: 'Para', kind: 'para', sender: 'Heather' }, 1795788000000);
  const sheet = inbox.addToInbox(Buffer.from('xlsx-bytes'), '', { chat: 'LANDJA.18', kind: 'rxo', fileName: 'RXO ATZ P.xlsx' }, 1795788000001);
  assert.throws(() => inbox.addToInbox(Buffer.from('x'), '', { fileName: 'notes.pdf' }), /Not a picture or spreadsheet/);
  const items = inbox.listInbox();
  assert.deepEqual(items.map(item => [item.name, item.type, item.kind]), [[picture, 'picture', 'para'], [sheet, 'spreadsheet', 'rxo']]);
  assert.equal(items[1].fileName, 'RXO ATZ P.xlsx');
  assert.equal(inbox.contentTypeOf(sheet), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.throws(() => inbox.inboxFilePath('../../secrets.json'), /Unknown inbox picture/);
  assert.equal(inbox.markInboxDone(picture), true);
  assert.deepEqual(inbox.listInbox().map(item => item.name), [sheet]);
});

test('seen list remembers which chats had their first look', () => {
  const seen = inbox.readSeen();
  seen.started.add('https://chat.google.com/room/AAAA');
  seen.keys.add('k1');
  inbox.writeSeen(seen);
  const again = inbox.readSeen();
  assert.equal(again.started.has('https://chat.google.com/room/AAAA'), true);
  assert.equal(again.keys.has('k1'), true);
});

test('a file with no name right below a named list is its next part, merged into one list', () => {
  const { groupSheetParts, mergeSheetParts } = require('./chat-bot');
  const XLSX = require('xlsx');
  const sheet = (fileName, label) => ({ fileName, label, key: fileName });
  const page = [sheet('a.xlsx', 'haz'), sheet('b.xlsx', 'panels'), sheet('c.xlsx', ''), sheet('d.xlsx', 'reefer')];
  const groups = groupSheetParts(page, page.slice(1));
  assert.deepEqual(groups.map(group => [group.label, group.sheets.map(item => item.fileName)]),
    [['panels', ['b.xlsx', 'c.xlsx']], ['reefer', ['d.xlsx']]]);
  const book = rows => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), 'Sheet1');
    return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  };
  const merged = mergeSheetParts([book([['Order'], ['1'], ['2']]), book([['Order'], ['3']])]);
  const rows = XLSX.utils.sheet_to_json(XLSX.read(merged).Sheets.Sheet1, { header: 1 });
  assert.deepEqual(rows.map(row => String(row[0])), ['Order', '1', '2', '3']);
});

test('a download identical to a different list saved within the hour is caught', () => {
  const { sameAsEarlierSheet, rememberSheetBytes } = require('./chat-bot');
  const big = Buffer.from('big list bytes');
  rememberSheetBytes(big, 'export-181729.xlsx', 1000);
  assert.equal(sameAsEarlierSheet(big, 'export-181742.xlsx', 2000), 'export-181729.xlsx', 'the fbs download came back as the big list');
  assert.equal(sameAsEarlierSheet(big, 'export-181729.xlsx', 2000), '', 'the same file again is fine');
  assert.equal(sameAsEarlierSheet(Buffer.from('fbs bytes'), 'export-181742.xlsx', 2000), '');
  assert.equal(sameAsEarlierSheet(big, 'export-181742.xlsx', 1000 + 61 * 60 * 1000), '', 'older than an hour: not compared');
});

test('reply thread buttons and recent RXO export names', () => {
  const { replyCountOf, isRecentExportName } = require('./chat-bot');
  assert.equal(replyCountOf('1 reply'), 1);
  assert.equal(replyCountOf('3 replies  Last reply 5 min'), 3);
  assert.equal(replyCountOf('2 unread replies'), 2);
  assert.equal(replyCountOf('Reply'), 0, 'the plain Reply button is not a thread');
  const now = new Date(2026, 10, 27, 21, 40).getTime();
  assert.equal(isRecentExportName('allLoadsSearch_Export - 2026-11-27T210512.123.xlsx', now), true);
  assert.equal(isRecentExportName('allLoadsSearch_Export - 2026-11-27T091512.123.xlsx', now), false, 'more than 12 hours old');
  assert.equal(isRecentExportName('allLoadsSearch_Export - 2026-11-20T210512.123.xlsx', now), false, 'old history');
  assert.equal(isRecentExportName('panels.xlsx', now), false, 'no time in the name: left for Daniel');
});

test('the stuck guard names the step the bot froze in, only after five minutes without a new step (12/14)', () => {
  const { stuckAt, STUCK_MS } = require('./chat-bot');
  const state = { at: 1000, stage: 'LANDJA18 (RXO): reading its reply threads' };
  assert.equal(stuckAt(1000 + STUCK_MS - 1, state), '');
  assert.equal(stuckAt(1000 + STUCK_MS + 1, state), 'LANDJA18 (RXO): reading its reply threads');
  assert.equal(stuckAt(1000 + STUCK_MS + 1, { at: 1000, stage: '' }), 'an unknown step');
  assert.equal(stuckAt(2000, { at: 1000, stage: 'x' }, 500), 'x');
});

test("a quote-reply to an offer is a reply, the offer itself is not (12/15: Tyler's \"cov\" on 32332720 never showed)", () => {
  const { splitQuotedOffer } = require('./chat-bot');
  assert.deepEqual(splitQuotedOffer('You\nOffer on load #32332720 SARALAND, AL → KERMIT, TX: $4,487.\ncov'),
    { offerText: 'Offer on load #32332720 SARALAND, AL → KERMIT, TX: $4,487.', rest: 'cov' });
  // The offer itself, with a reaction under it: not a reply.
  assert.equal(splitQuotedOffer('Offer on load #32332720 SARALAND, AL → KERMIT, TX: $4,487.\n🙁\n1').rest, '');
  assert.equal(splitQuotedOffer('SNB (Ivan Lopez): Offer on load #32324375 ANDERSON, SC → FORT MYERS, FL: $3,131.').rest, '');
  assert.equal(splitQuotedOffer('Offer on load #1234567 A → B: $1,000.\nEdited').rest, '');
  // A counter with only a number is still a reply; a message with no offer in it is not a quote.
  assert.equal(splitQuotedOffer('You\nOffer on load #32332720 SARALAND, AL → KERMIT, TX: $4,487.\n4200').rest, '4200');
  assert.equal(splitQuotedOffer('You\nSNB (Ivan Lopez): Offer on load #24738816 LITTLE ROCK, AR → FOREST PARK, GA: $3,000.\nneed 2800\nthanks').rest, 'need 2800\nthanks');
  assert.equal(splitQuotedOffer('covered, thanks'), null);
});

// 12/15, read from the real page (Daniel: "I got this response on the chat but I never see the response on my
// TMS"): [data-message-id] is the sender's NAME, the words are in their own holder, and a quote-reply keeps
// the quoted message in a block of its own. These records are what extractChatMessages returns for such a page.
test('offer replies from the real Chat page: a quote-reply, a counter that names the load, and what is not a reply', () => {
  const { judgeChatMessages } = require('./chat-bot');
  const quotedOffer = offer => `Quoted\nQuoted\nSent by\nYou\n${offer}\nEnd Quote press L to link back to original quote\nEnd Quote\npress L to link back to original quote`;
  const offerA = 'AHP (Rayiabreu Ra): Offer on load #25010051 WINCHESTER, VA → LATHAM, NY: $2,150.';
  const offerB = 'SNB (Ivan Lopez): Offer on load #24999628 LAREDO, TX → LITCHFIELD PARK, AZ: $3,300.';
  const offerC = 'Offer on load #25011924 MONTGOMERY, AL → ATLANTA, GA: $1,400.';
  const row = (key, from, text, extra = {}) => ({ key, topic: key, index: 0, from, sentAt: 1000, text, quoted: '', raw: false, threadLabel: '', ...extra });
  const records = [
    row('m1', 'Pat Rep', 'Load Number: 24996487\nLoad Date: 12/15/2026\nPickup: Frankfort KY, 40601 USA'),
    row('m2', 'Sam Agent', '24996487 rate 1800'),
    row('m3', 'Pat Rep', 'countered at 1500', { quoted: 'Quoted\nQuoted\nSent by\nSam Agent\n24996487 rate 1800\nEnd Quote press L to link back to original quote' }),
    row('m4', 'Dana Owner', offerA),
    row('m5', 'Pat Rep', 'covered', { quoted: quotedOffer(offerA), sentAt: 2000 }),
    row('m6', 'Dana Owner', offerB),
    row('m7', 'Ray Mate', 'ok thank you'),
    row('m8', 'Pat Rep', 'covered', { quoted: quotedOffer(offerB) }),
    row('m9', 'Pat Rep', 'Order # 24996487 Frankfort, KY → Lakeland, FL - countered at 1500'),
    row('m10', 'Dana Owner', offerC),
    row('m11', 'Pat Rep', '950', { quoted: quotedOffer(offerC) }),
    row('m12', 'Pat Rep', 'offer in', { quoted: 'Quoted\nSent by\nRay Mate\nhe said if you can do 1900\nEnd Quote press L to link back to original quote' }),
    // A sticker: no words' holder, so the row was read whole (name, times, reaction count).
    row('m13', 'Sam Agent', 'Sam Agent\n,\n18 min\n,\n1\nAdd reaction\n,\n18 min\n,', { raw: true })
  ];
  const result = judgeChatMessages(records, ['25010051', '24999628', '25011924', '24996487']);
  assert.equal(result.messages.length, 13);
  assert.deepEqual(result.replies.map(reply => `${reply.loadId} ${reply.from}: ${reply.text}`), [
    '24996487 Sam Agent: 24996487 rate 1800',
    '24996487 Pat Rep: countered at 1500',
    '25010051 Pat Rep: covered',
    '24999628 Pat Rep: covered',
    '24996487 Pat Rep: Order # 24996487 Frankfort, KY → Lakeland, FL - countered at 1500',
    '25011924 Pat Rep: 950'
  ]);
  assert.equal(result.replies.find(reply => reply.key === 'm5').sentAt, 2000);
  assert.ok(!result.texts.some(item => /Offer on load|Load Number/.test(item.text)), 'offers and load posts are not anybody\'s answer');
  assert.ok(result.texts.some(item => item.key === 'm7'), 'a message about no load is kept for an open thread, but is no reply here');
  assert.ok(!result.messages.includes(undefined));
  // Loads nobody offered on: nothing.
  assert.deepEqual(judgeChatMessages(records, ['11111111']).replies, []);
  // A load number inside a longer number is not that load.
  assert.deepEqual(judgeChatMessages([row('x', 'Pat Rep', 'ref 925010051777')], ['25010051']).replies, []);
});

test('offer replies: a row read whole (Chat moved the words), an offer with a thread, and only what came after the offer', () => {
  const { judgeChatMessages, repliesAfterOffer } = require('./chat-bot');
  const offer = 'Offer on load #32332720 SARALAND, AL → KERMIT, TX: $4,487.';
  // The whole row: sender, time, Chat's quote labels, the quoted offer and the answer.
  const whole = `Pat Rep\n,\n7 min\n,\nQuoted\nQuoted\nSent by\nYou\n${offer}\nEnd Quote press L to link back to original quote\nEnd Quote\npress L to link back to original quote\ncov\nAdd reaction\n,\n7 min\n,`;
  const records = [
    { key: 'o1', topic: 't1', index: 0, from: 'Dana Owner', sentAt: 5000, text: `You\n,\n9 min\n,\n${offer}\nAdd reaction\n,\n9 min\n,`, quoted: '', raw: true, threadLabel: '2 replies Last reply 3 min' },
    { key: 'r1', topic: 'r1', index: 1, from: 'Pat Rep', sentAt: 6000, text: whole, quoted: '', raw: true, threadLabel: '' },
    // In the offer's own thread: an answer that names nothing.
    { key: 'r2', topic: 't1', index: 2, from: 'Pat Rep', sentAt: 7000, text: 'need it at 4200', quoted: '', raw: false, threadLabel: '' }
  ];
  const result = judgeChatMessages(records, ['32332720']);
  assert.deepEqual(result.threads, [{ loadId: '32332720', topic: 't1', index: 0, label: '2 replies Last reply 3 min' }]);
  assert.deepEqual(result.replies.map(reply => `${reply.key}: ${reply.text}`), ['r1: cov', 'r2: need it at 4200']);
  // Only what was said after the offer went out; an offer he wrote down by hand has no send time to go by.
  const replies = [{ loadId: '32332720', key: 'old', text: 'what do you need on 32332720', sentAt: 1000 }, { loadId: '32332720', key: 'new', text: 'cov', sentAt: 900000 }, { loadId: '32332720', key: 'unknown', text: 'ok', sentAt: 0 }, { loadId: '999', key: 'other', text: 'x', sentAt: 900000 }];
  assert.deepEqual(repliesAfterOffer(replies, { loadId: '32332720', at: 800000, state: 'sent' }).map(reply => reply.key), ['new', 'unknown']);
  assert.deepEqual(repliesAfterOffer(replies, { loadId: '32332720', at: 800000, state: 'manual' }).map(reply => reply.key), ['old', 'new', 'unknown']);
});

// Daniel 2026-12-15: "the delivery address rate confirmation comes in the chats".
test('the load number of a rate confirmation message in the chat', () => {
  const { rateConOrder } = require('./chat-bot');
  assert.equal(rateConOrder('Tyler Cook\nOrder # 24995117 Roanoke, TX → Ponca City, OK\nRateConPreview - 2026-12-15T153049.554.pdf'), '24995117');
  assert.equal(rateConOrder('Driver 1 james Tractor 1 424817 Trailer 1 698878 load#24983530'), '24983530');
  assert.equal(rateConOrder('Load Number: 24996487\nLoad Date: 12/15/2026'), '24996487');
  assert.equal(rateConOrder('good for 2500?'), '');
});
