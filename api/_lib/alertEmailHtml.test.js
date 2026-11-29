import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAlertHtml, parseAlertText, phoneIn } from './alertEmailHtml.js';

const TEXT = [
  'As of Sun 1:36 PM, your TMS computer reports:',
  '',
  '[!] Driver offer: no rate yet on load #191162544 (Daniel, +14845756486)',
  '    Caller interested in Ashtabula OH to Salem VA. Not sent to the customer. In the TMS: 📞 Calls -> Prepare offer, check it, then Send.',
  '',
  '[ ] The big list has not come in today (usually by 9:05 AM)',
  '    Check the customer chat.',
  '',
  'Open the TMS (Today panel) to see more.'
].join('\n');

test('alert text -> problems: [!] needs you, [ ] heads-up, details and footer', () => {
  const { intro, problems, footer } = parseAlertText(TEXT);
  assert.match(intro, /As of Sun 1:36 PM/);
  assert.equal(problems.length, 2);
  assert.equal(problems[0].bad, true);
  assert.equal(problems[1].bad, false);
  assert.match(problems[0].detail, /Not sent to the customer/);
  assert.deepEqual(footer, ['Open the TMS (Today panel) to see more.']);
});

test('the styled email: a card per problem, the next step, Call back and Open the TMS buttons, safe HTML', () => {
  const html = buildAlertHtml(TEXT);
  assert.match(html, /2 things need a look/);
  assert.match(html, /Needs you/);
  assert.match(html, /Heads-up/);
  assert.match(html, /Next: 📞 Calls -&gt; Prepare offer/);
  assert.match(html, /href="tel:\+14845756486"/);
  assert.match(html, /Call back \(484\) 575-6486/);
  assert.match(html, /href="https:\/\/landstar-tms-reading-cffe\.vercel\.app"/);
  assert.match(buildAlertHtml('[!] <b>x</b>'), /&lt;b&gt;x&lt;\/b&gt;/);
  assert.equal(buildAlertHtml('nothing to report'), '', 'no problems: plain text only');
  assert.deepEqual(phoneIn('call 484.575.6486 now'), { digits: '4845756486', pretty: '(484) 575-6486' });
});
