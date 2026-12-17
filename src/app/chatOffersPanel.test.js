import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// ChatOffersPanel.jsx cannot be imported here (a .jsx file); its rules live in src/lib/chatReplies.js
// (tested there). This keeps the screen using them (Daniel 2026-12-15: "let me send offers from my offer
// page and remove offers that are already covered").
const source = await readFile(new URL('./ChatOffersPanel.jsx', import.meta.url), 'utf8');

test('the offer list: a new offer from a row, covered offers left out, big buttons', () => {
  assert.match(source, /showCovered \|\| !coveredReply\(item\)/, 'covered offers leave the list at once (12/15)');
  assert.match(source, /✕ Remove/, 'any offer can be taken off the list');
  assert.match(source, /!hidden\?\.has\(offerId\(item\)\)/, 'and stays off');
  assert.match(source, /Show covered/, 'and can be brought back');
  assert.match(source, />New offer</, 'a new offer is sent from the row');
  assert.match(source, /onSend\(\{ kind: item\.kind, loadId: number, rate: newRate/, 'through the same Send as the box at the top');
  assert.match(source, /canOfferAgain = !covered && item\.state !== 'queued'/, 'never on a covered offer or one still going out');
  assert.match(source, /findOfferLoad \? findOfferLoad\(item\) : null/, 'the load is found from the offer itself (a DAT load has no number)');
  const buttons = source.match(/<button[\s\S]*?<\/button>/g) || [];
  assert.ok(buttons.length >= 7);
  for (const button of buttons) assert.match(button, /minHeight: 38/, `a 38px control: ${button.slice(0, 80)}`);
  assert.doesNotMatch(source, /placeholder="24950817"|placeholder="2800"/, 'no example values that look typed in');
});
