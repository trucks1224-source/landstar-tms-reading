const test = require('node:test');
const assert = require('node:assert/strict');
const { planAlerts, buildAlertEmail, chatWaitingProblem, unconfirmedProblem, LASTS_MS, GAP_MS, RESEND_MS } = require('./alerts');

// 8 AM: the reminder 4 hours later still falls outside the quiet hours (9 PM - 6 AM).
const NOW = Date.parse('2026-11-27T08:00:00');
const stuck = { key: 'chat-stuck-1', level: 'bad', title: "Google Chat bot can't read the chats (failing for 12 min)", detail: 'Look at the Chat bot window.' };
const signIn = { key: 'upload-signin-2', level: 'bad', title: 'Upload bot needs the Landstar sign-in', detail: '' };

test('a problem is emailed once it has lasted 5 minutes, once, grouped, at most every 10 minutes', () => {
  let { send, state } = planAlerts([stuck], {}, NOW);
  assert.deepEqual(send, [], 'just appeared: wait');
  ({ send, state } = planAlerts([stuck], state, NOW + LASTS_MS));
  assert.deepEqual(send.map(problem => problem.key), ['chat-stuck-1']);
  ({ send, state } = planAlerts([stuck], state, NOW + LASTS_MS + 60000));
  assert.deepEqual(send, [], 'already emailed');
  ({ send, state } = planAlerts([stuck, signIn], state, NOW + LASTS_MS + 2 * 60000));
  assert.deepEqual(send, [], 'a new problem waits its own 5 minutes');
  ({ send, state } = planAlerts([stuck, signIn], state, NOW + LASTS_MS + 7 * 60000));
  assert.deepEqual(send, [], 'but no second email within 10 minutes');
  ({ send, state } = planAlerts([stuck, signIn], state, NOW + LASTS_MS + GAP_MS));
  assert.deepEqual(send.map(problem => problem.key), ['upload-signin-2']);
  ({ send, state } = planAlerts([stuck, signIn], state, NOW + LASTS_MS + RESEND_MS));
  assert.deepEqual(send.map(problem => problem.key), ['chat-stuck-1'], 'still there after 4 hours: reminded');
  ({ send, state } = planAlerts([], state, NOW + LASTS_MS + RESEND_MS + 60000));
  assert.deepEqual(state.seen, {}, 'fixed problems are forgotten');
});

test('the email says what is wrong in plain words', () => {
  const { subject, text } = buildAlertEmail([stuck, signIn], NOW);
  assert.match(subject, /TMS needs you: 2 things/);
  assert.match(text, /\[!\] Google Chat bot can't read the chats/);
  assert.match(text, /Upload bot needs the Landstar sign-in/);
  assert.match(buildAlertEmail([signIn], NOW).subject, /^TMS needs you: Upload bot needs the Landstar sign-in$/);
});

test('chat files waiting over 15 minutes are one problem', () => {
  const items = [
    { name: 'a.png', type: 'picture', chat: 'Para lists', savedAt: NOW - 20 * 60000 },
    { name: 'b.xlsx', type: 'spreadsheet', chat: 'LANDJA18 (RXO)', label: 'new list', savedAt: NOW - 16 * 60000 },
    { name: 'c.xlsx', type: 'spreadsheet', chat: 'LANDJA18 (RXO)', label: 'big list', savedAt: NOW - 60000 }
  ];
  const problem = chatWaitingProblem(items, NOW);
  assert.match(problem.title, /^2 Google Chat files waiting for you \(oldest 20 min\)$/);
  assert.equal(chatWaitingProblem(items.slice(2), NOW), null);
});

test('loads the TMS marks NOT CONFIRMED are one problem; a stale report is ignored', () => {
  const report = { at: NOW - 60000, loads: [
    { customer: 'R X O 2429200 - VAN', id: '24780975', route: 'GLENDALE, AZ -> ALBANY, OR', exportedAt: new Date(NOW - 4 * 3600000).toISOString() },
    { customer: 'Para 1522166 - HAZ', id: '2291338', route: '', exportedAt: new Date(NOW - 5 * 3600000).toISOString() },
    { customer: 'R X O 2429200 - REEFER', id: '111', route: '', exportedAt: new Date(NOW - 5 * 24 * 3600000).toISOString() }
  ] };
  const problem = unconfirmedProblem(report, NOW);
  assert.equal(problem.title, '2 loads exported 3+ hours ago never reached Landstar');
  assert.match(problem.detail, /R X O 2429200 - VAN #24780975 \(GLENDALE, AZ -> ALBANY, OR\)/);
  assert.equal(unconfirmedProblem({ ...report, at: NOW - 31 * 60000 }, NOW), null, 'the TMS tab stopped reporting');
  assert.equal(unconfirmedProblem({ at: NOW, loads: [] }, NOW), null);
});

test('NOT CONFIRMED: only loads exported in the last day, one email a day', () => {
  const old = { at: NOW, loads: [{ customer: 'R X O 2429200 - REEFER', id: '111', exportedAt: new Date(NOW - 3 * 24 * 3600000).toISOString() }] };
  assert.equal(unconfirmedProblem(old, NOW), null, 'old exports no longer email');
  const fresh = { at: NOW, loads: [{ customer: 'R X O 2429200 - VAN', id: '1', exportedAt: new Date(NOW - 4 * 3600000).toISOString() }] };
  const more = { at: NOW, loads: [...fresh.loads, { customer: 'R X O 2429200 - VAN', id: '2', exportedAt: new Date(NOW - 4 * 3600000).toISOString() }] };
  assert.equal(unconfirmedProblem(fresh, NOW).key, unconfirmedProblem(more, NOW).key, 'a changed list is the same email that day');
  assert.equal(unconfirmedProblem(fresh, NOW).resendMs, 24 * 3600000);
});

test('no emails between 9 PM and 6 AM; they go out at 6 AM', () => {
  const night = Date.parse('2026-11-27T23:00:00');
  let { send, state } = planAlerts([stuck], {}, night);
  ({ send, state } = planAlerts([stuck], state, night + LASTS_MS));
  assert.deepEqual(send, [], 'quiet at night');
  ({ send } = planAlerts([stuck], state, Date.parse('2026-11-28T06:00:00')));
  assert.deepEqual(send.map(problem => problem.key), ['chat-stuck-1'], 'sent in the morning');
});

test('a driver offer from a call is emailed right away, saying nothing was sent to the customer', () => {
  const { callOfferProblems } = require('./alerts');
  const report = { at: NOW, calls: [{ callSid: 'CA1', from: '+15555550100', driverName: 'Mike', truck: '4271', offers: [{ loadId: '24808328', rate: '3000' }], summary: 'Mike wants Laredo to NJ' }] };
  const [problem] = callOfferProblems(report, NOW);
  assert.equal(problem.title, 'Driver offer: $3,000 on load #24808328 (Mike, truck 4271, +15555550100)');
  assert.match(problem.detail, /Not sent to the customer/);
  const { send } = planAlerts([problem], {}, NOW);
  assert.deepEqual(send.map(item => item.key), [], 'no email since 12/12 ("way too many emails"): it is in 📞 Calls');
  assert.deepEqual(callOfferProblems({ ...report, at: NOW - 11 * 60000 }, NOW), [], 'a stale report is ignored');
});

test('a driver issue is emailed right away; an urgent one even at night, alone', () => {
  const { callOfferProblems } = require('./alerts');
  const night = Date.parse('2026-11-27T23:30:00');
  const report = { at: night, calls: [
    { callSid: 'CA8', from: '+15555550100', driverName: 'Rodney', truck: '427767', offers: [], urgent: true,
      issue: { kind: 'breakdown', loadId: '191000777', location: 'I-30 near Texarkana', safe: 'yes', canMove: 'no', newEta: '', charges: '', details: 'Blown tire.' } },
    { callSid: 'CA9', from: '+1', driverName: 'Mike', truck: '', offers: [{ loadId: '1', rate: '900' }], summary: 'offer' }
  ] };
  const problems = callOfferProblems(report, night);
  const issue = problems.find(problem => problem.key === 'call-issue-CA8');
  assert.equal(issue.title, 'URGENT Driver issue: breakdown on load #191000777 (Rodney, truck 427767, +15555550100)');
  assert.match(issue.detail, /Blown tire\. \(at I-30 near Texarkana; safe: yes; truck moves: no\)/);
  const { send } = planAlerts(problems, { lastEmailAt: night - 60000 }, night);
  assert.deepEqual(send.map(problem => problem.key), ['call-issue-CA8'], 'at night only the urgent one, even right after another email');
});

test('a list that has not come in by its usual time is one alert that day', () => {
  const { missingListProblems } = require('./alerts');
  const at = (day, hour, minute) => new Date(2026, 10, day, hour, minute).getTime();
  const items = [
    { kind: 'rxo', type: 'spreadsheet', label: 'big list', savedAt: at(26, 8, 20) },
    { kind: 'rxo', type: 'spreadsheet', label: 'gm guys - big list', savedAt: at(27, 8, 15) },
    { kind: 'rxo', type: 'spreadsheet', label: 'big list', savedAt: at(27, 12, 7) },
    { kind: 'rxo', type: 'spreadsheet', label: 'reefer', savedAt: at(27, 8, 16) }
  ];
  assert.deepEqual(missingListProblems(items, at(28, 9, 30)), [], 'not yet 90 minutes past 8:15');
  const [problem] = missingListProblems(items, at(28, 9, 50));
  assert.equal(problem.title, 'The big list has not come in today (usually by 8:15 AM)');
  assert.equal(missingListProblems(items, at(28, 9, 50)).length, 1, 'reefer was seen on one day only: no alert');
  assert.deepEqual(missingListProblems([...items, { kind: 'rxo', label: 'big list', savedAt: at(28, 9, 0) }], at(28, 9, 50)), [], 'came in today');
  assert.deepEqual(missingListProblems(items, at(28, 18, 30)), [], 'not after 6 PM');
});

test("a teammate's upload bot down 15 minutes with their TMS open is emailed; a closed TMS is not", () => {
  const { teamProblems, planAlerts: plan, LASTS_MS: lasts } = require('./alerts');
  const now = Date.parse('2026-12-05T12:00:00'); // local noon: outside the quiet hours anywhere
  const ago = minutes => new Date(now - minutes * 60 * 1000).toISOString();
  const rows = [
    { user_id: 'ivan', name: 'ivan.lopez', posting_code: 'SNB', bot_state: 'signing-in', bot_message: 'Log in to Landstar in the bot window',
      last_export_at: ago(12), updated_at: ago(1) },
    { user_id: 'olga', name: 'olga.castro', posting_code: 'ANP', bot_state: 'signing-in', bot_message: 'Log in to Landstar in the bot window',
      updated_at: ago(13 * 60) },
    { user_id: 'jorge', name: 'jorge.farinhas', posting_code: 'ATZ', bot_state: 'logged-in', bot_message: '1 submitted export(s) need Landstar review in C:\\x',
      updated_at: ago(2) },
    { user_id: 'ok', name: 'ok', bot_state: 'logged-in', bot_message: 'Watching for exports', updated_at: ago(1) },
    { user_id: '1ad2f272-4490-4fe8-9c7d-bd692e107f8a', name: 'trucks1224', bot_state: 'off', updated_at: ago(1) }
  ];
  const problems = teamProblems(rows, now);
  assert.deepEqual(problems.map(problem => problem.key), ['team-ivan-bot-signing-in', 'team-jorge-review']);
  assert.match(problems[0].title, /ivan\.lopez \(SNB\): upload bot is waiting for the Landstar sign-in/);
  assert.match(problems[0].detail, /last export was at/);
  // Waits 15 minutes (not the usual 5) before emailing.
  let { send, state } = plan([problems[0]], {}, now);
  ({ send, state } = plan([problems[0]], state, now + lasts));
  assert.equal(send.length, 0);
  ({ send } = plan([problems[0]], state, now + 15 * 60 * 1000));
  assert.equal(send.length, 1);
});

test('a stuck-bot restart is emailed right away, only while recent', () => {
  const { stuckRestartProblems } = require('./alerts');
  const event = { label: 'The rate worker', message: 'Rate-checking an export', minutes: 60, at: 1000 };
  const [problem] = stuckRestartProblems([event], 1000 + 60 * 1000);
  assert.equal(problem.immediate, true);
  assert.match(problem.title, /The rate worker was stuck and has been restarted/);
  assert.deepEqual(stuckRestartProblems([event], 1000 + 20 * 60 * 1000), []);
});

test('fewer emails (12/12 "way too many emails"): the same kind of problem once a day, one email an hour at most', () => {
  const t = Date.parse('2026-12-12T10:00:00');
  const fail = at => ({ key: `upload-failing-${at}`, level: 'bad', title: 'Uploads to Landstar are failing', immediate: true });
  let state = {};
  let out = planAlerts([fail(1)], state, t);
  assert.equal(out.send.length, 1);
  state = out.state;
  // A new failure time is the same trouble: no second email today.
  out = planAlerts([fail(2)], state, t + 2 * 3600000);
  assert.equal(out.send.length, 0);
  // Another kind, 30 minutes after the last email: waits for the hour.
  out = planAlerts([fail(2), { key: 'chat-stuck-9', level: 'bad', title: 'Chat stuck', immediate: true }], out.state, t + 30 * 60000);
  assert.equal(out.send.length, 0);
  out = planAlerts([fail(2), { key: 'chat-stuck-9', level: 'bad', title: 'Chat stuck', immediate: true }], out.state, t + 61 * 60000);
  assert.deepEqual(out.send.map(p => p.key), ['chat-stuck-9']);
  // A day later the failing uploads are emailed again if still there.
  out = planAlerts([fail(3)], out.state, t + 25 * 3600000);
  assert.deepEqual(out.send.map(p => p.key), ['upload-failing-3']);
});
