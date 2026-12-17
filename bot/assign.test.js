const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'assign-lock-'));
process.env.ASSIGN_QUEUE_FILE = path.join(dir, 'queue.json');
const { claimAssignQueue, reserveAssignment, processAssignQueue, reconcileAssignQueue, findTractorOption, judgeAssignCheck, checkUnconfirmedAssign } = require('./assign');

test('team trucks select the first exact tractor match, not a different tractor', () => {
  const options = ['5818301 - LRGR\nOther truck', '581830 - LRGR\nDriver one', '581830 - LRGR\nDriver two'];
  assert.equal(findTractorOption(options, '581830'), 1);
  assert.equal(findTractorOption(options, '999999'), -1);
});

test('only one worker can process capacity assignments, even across processes', () => {
  const release = claimAssignQueue();
  try {
    assert.equal(claimAssignQueue(), null);
    const child = spawnSync(process.execPath, ['-e',
      "const a=require('./assign'); if(a.claimAssignQueue()!==null) process.exit(1);"],
    { cwd: __dirname, env: process.env, encoding: 'utf8' });
    assert.equal(child.status, 0, child.stderr);
  } finally { release(); }
});

test('a lock left by a stopped worker that never reached Assign is taken over', () => {
  const lock = `${process.env.ASSIGN_QUEUE_FILE}.lock`;
  const dead = spawnSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' }).stdout.trim();
  fs.rmSync(`${process.env.ASSIGN_QUEUE_FILE}.attempts`, { recursive: true, force: true });
  fs.writeFileSync(lock, dead);
  const release = claimAssignQueue();
  assert.equal(typeof release, 'function');
  assert.equal(fs.readFileSync(lock, 'utf8'), String(process.pid));
  release();
});

test('a lock left by a stopped worker after an Assign attempt is taken over; that load stays reserved (12/09)', () => {
  const lock = `${process.env.ASSIGN_QUEUE_FILE}.lock`;
  const dead = spawnSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(lock, dead);
  assert.equal(reserveAssignment('555000111', '333333'), true);
  const release = claimAssignQueue();
  assert.equal(typeof release, 'function', 'the queue keeps moving');
  assert.equal(reserveAssignment('555000111', '444444'), false, 'the load it may have clicked is never assigned again');
  release();
  fs.rmSync(`${process.env.ASSIGN_QUEUE_FILE}.attempts`, { recursive: true, force: true });
});

test('a lock older than 15 minutes is taken over even when its process number is in use again (12/09)', () => {
  const lock = `${process.env.ASSIGN_QUEUE_FILE}.lock`;
  fs.writeFileSync(lock, String(process.ppid || 4));
  const old = new Date(Date.now() - 20 * 60 * 1000);
  fs.utimesSync(lock, old, old);
  const release = claimAssignQueue();
  assert.equal(typeof release, 'function');
  assert.equal(fs.readFileSync(lock, 'utf8'), String(process.pid));
  release();
});

test('an empty queue releases its lock without browser access', async () => {
  assert.equal(await processAssignQueue(null), 0);
  assert.equal(fs.existsSync(`${process.env.ASSIGN_QUEUE_FILE}.lock`), false);
});

test('posting reservations survive a worker restart and block another truck too', () => {
  assert.equal(reserveAssignment('123456789', '111111'), true);
  assert.equal(reserveAssignment('123456789', '222222'), false);
  const child = spawnSync(process.execPath, ['-e',
    "const a=require('./assign'); if(a.reserveAssignment('123456789','111111')) process.exit(1);"],
  { cwd: __dirname, env: process.env, encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr);
});

test('a different posting for the same order cannot be assigned again', () => {
  assert.equal(reserveAssignment('123456790', '111111', 'order-1'), true);
  assert.equal(reserveAssignment('123456791', '222222', 'order-1'), false);
});

test('new truck requests are not removed or retried as an older request', () => {
  const original = { customer: 'RXO', loadId: '1', truck: '111111', attempts: 0 };
  const changed = { ...original, truck: '222222' };
  for (const state of ['done', 'retry']) {
    const done = new Map([['RXO|1', { request: JSON.stringify(original), state }]]);
    assert.deepEqual(reconcileAssignQueue([changed], done), [changed]);
    assert.deepEqual(reconcileAssignQueue([original], done),
      state === 'done' ? [] : [{ ...original, attempts: 1 }]);
  }
});

test('browser errors release the exclusive lock', async () => {
  fs.writeFileSync(process.env.ASSIGN_QUEUE_FILE, JSON.stringify([{ customer: 'RXO', loadId: '1' }]));
  await assert.rejects(processAssignQueue({ newPage: async () => { throw new Error('test browser unavailable'); } }, { log: () => {} }));
  assert.equal(fs.existsSync(`${process.env.ASSIGN_QUEUE_FILE}.lock`), false);
  fs.unlinkSync(process.env.ASSIGN_QUEUE_FILE);
});

test.after(() => {
  for (const name of fs.readdirSync(`${process.env.ASSIGN_QUEUE_FILE}.attempts`)) {
    fs.unlinkSync(path.join(`${process.env.ASSIGN_QUEUE_FILE}.attempts`, name));
  }
  fs.rmdirSync(`${process.env.ASSIGN_QUEUE_FILE}.attempts`);
  fs.rmdirSync(dir);
});

test('an unconfirmed Assign is judged from the Landstar record, never guessed', () => {
  const rec = obj => ({ httpStatus: 200, body: JSON.stringify(obj) });
  assert.equal(judgeAssignCheck(rec({ status: 'Covered', capacity: { tractorNumber: '540514' } }), '540514').state, 'assigned');
  assert.equal(judgeAssignCheck(rec({ loadStatus: 'Assigned', tractor: '999999' }), '540514').state, 'probably');
  assert.equal(judgeAssignCheck(rec({ loadStatus: 'Available' }), '540514').state, 'available');
  assert.equal(judgeAssignCheck(rec({ weight: 540514 }), '540514').state, 'unknown');
  assert.equal(judgeAssignCheck({ httpStatus: 404, body: '' }, '540514').state, 'probably');
  assert.equal(judgeAssignCheck({ httpStatus: 401, body: '' }, '540514').state, 'unknown');
  assert.equal(judgeAssignCheck(null, '540514').state, 'unknown');
  assert.equal(judgeAssignCheck({ httpStatus: 200, body: '<html>' }, '540514').state, 'unknown');
});

test('a record naming the truck, or Promoted, turns an unconfirmed Assign into assigned', async () => {
  const pageWith = answer => ({ waitForTimeout: async () => {}, evaluate: async () => answer });
  const logs = [];
  const yes = await checkUnconfirmedAssign(pageWith({ httpStatus: 200, body: JSON.stringify({ status: 'Covered', bcoTractor: '540514 - LRGR' }) }),
    '190318597', '540514', '540514 - LRGR / Carrier', m => logs.push(m), 'fallback', 0);
  assert.equal(yes.ok, true);
  assert.match(yes.message, /confirmed on the board/);
  const maybe = await checkUnconfirmedAssign(pageWith({ httpStatus: 404, body: '' }), '190318597', '540514', '', () => {}, 'fallback', 0);
  assert.equal(maybe.ok, false);
  assert.equal(maybe.retry, false);
  assert.equal(maybe.unconfirmed, true);
  assert.match(maybe.message, /probably assigned/);
  const promoted = await checkUnconfirmedAssign(pageWith({ httpStatus: 200, body: JSON.stringify({ status: 'Promoted', carrierLoadAlerts: false }) }), '190318597', '540514', '', () => {}, 'fallback', 0);
  assert.equal(promoted.ok, true, 'Promoted right after our Assign means the truck took it (Daniel 2026-12-02)');
  const unknown = await checkUnconfirmedAssign(pageWith(null), '190318597', '540514', '', () => {}, 'fallback', 0);
  assert.equal(unknown.retry, false);
  assert.match(unknown.message, /^fallback/);
  fs.rmSync(path.join(__dirname, 'logs', 'assign-check-190318597.json'), { force: true });
});

test('approved carrier (MC #): only one Qualified carrier in the search is ever picked', () => {
  const { pickCarrierOption } = require('./assign');
  assert.equal(pickCarrierOption(['CP*6022 - Toast, NC\nDude Smith Trucking LLC - Qualified']).index, 0);
  assert.match(pickCarrierOption([]).reason, /no carrier found/);
  assert.match(pickCarrierOption(['CP*1 - A - Qualified', 'CP*2 - B - Qualified']).reason, /2 carriers matched.*by hand/);
  assert.match(pickCarrierOption(['CP*1 - X, NC\nY LLC - Not Qualified']).reason, /not Qualified/);
  assert.match(pickCarrierOption(['CP*1 - X, NC\nY LLC']).reason, /not Qualified/, 'no Qualified label');
  // 12/10 MC 318168: two carriers; the load's carrier name picks one.
  const two = ['CP*5781 - Bethalto, IL\nFerando Trucking & Produce - Disqualified', 'CP*1790 - Belle Fourche, SD\nHabeck Trucking Inc - Qualified'];
  assert.equal(pickCarrierOption(two, 'Habeck Trucking Inc').index, 1);
  assert.equal(pickCarrierOption(two, 'HABECK TRUCKING').index, 1, 'case and LLC/Inc do not matter');
  assert.match(pickCarrierOption(two, 'Ferando Trucking & Produce').reason, /not Qualified/, 'the named one must be Qualified');
  assert.match(pickCarrierOption(two, 'Smith Trucking').reason, /none is named Smith Trucking.*by hand/);
  assert.match(pickCarrierOption(two).reason, /no carrier name on the load.*by hand/);
  assert.match(pickCarrierOption(['CP*1 - A, TX\nHabeck Trucking - Qualified', 'CP*2 - B, SD\nHabeck Trucking Inc - Qualified'], 'Habeck Trucking').reason, /2 of them are named/);
});

// Daniel 2026-12-08: Ivan's truck 570736 on #193253442 got a 504 on Assign and the one check 20
// seconds later also got a 504, so the load stayed unassigned with "check it yourself".
test('an unconfirmed Assign keeps checking while Landstar cannot answer, then asks for one more try if still Available', async () => {
  const answers = [{ httpStatus: 504, body: '' }, { httpStatus: 504, body: '' }, { httpStatus: 200, body: JSON.stringify({ status: 'Available' }) }];
  let reads = 0;
  const page = { waitForTimeout: async () => {}, evaluate: async () => answers[Math.min(reads++, answers.length - 1)] };
  const result = await checkUnconfirmedAssign(page, '193253442', '570736', '', () => {}, 'fallback', [0, 0, 0, 0, 0]);
  // 12/14: "still Available" is believed only at the last check (the board can be minutes behind).
  assert.equal(reads, 5, 'keeps looking until the last check');
  assert.equal(result.tryAgainOnce, true);
  assert.equal(result.ok, false);
  // 12/14 6:52 PM, #194473980: Active 90 seconds after the click, Promoted a minute later. No second click.
  const late = [{ httpStatus: 200, body: JSON.stringify({ status: 'Active' }) }, { httpStatus: 200, body: JSON.stringify({ status: 'Active' }) }, { httpStatus: 200, body: JSON.stringify({ status: 'Promoted', carrierLoadAlerts: false }) }];
  let lateReads = 0;
  const latePage = { waitForTimeout: async () => {}, evaluate: async () => late[Math.min(lateReads++, late.length - 1)] };
  const caughtUp = await checkUnconfirmedAssign(latePage, '193253442', '433754', '', () => {}, 'fallback', [0, 0, 0, 0, 0]);
  assert.equal(lateReads, 3, 'stops as soon as Landstar shows the truck took it');
  assert.equal(caughtUp.tryAgainOnce, undefined, 'never assigned a second time');
  const stillDown = await checkUnconfirmedAssign({ waitForTimeout: async () => {}, evaluate: async () => ({ httpStatus: 504, body: '' }) },
    '193253442', '570736', '', () => {}, 'fallback', [0, 0]);
  assert.equal(stillDown.tryAgainOnce, undefined, 'no answer at all: never a second click');
  assert.match(stillDown.message, /^fallback/);
  fs.rmSync(path.join(__dirname, 'logs', 'assign-check-193253442.json'), { force: true });
});

test('the extra Assign happens once per Landstar load, and only when Landstar still lists it Available', async () => {
  const { assignOnLandstar, reserveSecondTry } = require('./assign');
  const calls = [];
  const available = { ok: false, retry: false, unconfirmed: true, tryAgainOnce: true, message: 'Landstar did not take it' };
  const once = results => async (context, id, truck, log, loadId, options = {}) => { calls.push(options.secondTry ? 'second' : 'first'); return results.shift(); };
  // Still Available, then the second click works.
  let result = await assignOnLandstar({}, '900000001', '570736', () => {}, 'X1', { assignOnce: once([available, { ok: true, message: 'Assigned' }]) });
  assert.deepEqual(calls, ['first', 'second']);
  assert.equal(result.ok, true);
  // The same load never gets a third click.
  calls.length = 0;
  result = await assignOnLandstar({}, '900000001', '570736', () => {}, 'X1', { assignOnce: once([{ ...available }]) });
  assert.deepEqual(calls, ['first']);
  assert.equal(result.tryAgainOnce, undefined);
  assert.equal(reserveSecondTry('900000001'), false);
  // Second click also not taken: a person checks it.
  calls.length = 0;
  result = await assignOnLandstar({}, '900000002', '570736', () => {}, 'X2', { assignOnce: once([{ ...available }, { ...available }]) });
  assert.deepEqual(calls, ['first', 'second']);
  assert.match(result.message, /tried twice/);
  // Anything other than "still Available" (assigned, probably assigned, no answer): no second click.
  calls.length = 0;
  result = await assignOnLandstar({}, '900000003', '570736', () => {}, 'X3', { assignOnce: once([{ ok: false, retry: false, unconfirmed: true, message: 'probably assigned' }]) });
  assert.deepEqual(calls, ['first']);
});

test('"Active" on Landstar is a posting still on the board, not an assigned load (12/11 #194017365)', () => {
  const { judgeAssignCheck } = require('./assign');
  if (!judgeAssignCheck) return;
  const verdict = judgeAssignCheck({ httpStatus: 200, body: JSON.stringify({ loadStatus: 'Active', tractor: '' }) }, '581311');
  assert.equal(verdict.state, 'available');
  assert.equal(judgeAssignCheck({ httpStatus: 200, body: JSON.stringify({ loadStatus: 'Promoted' }) }, '581311').state, 'assigned');
});

test('a refused second assignment says when the bot tried before, that nothing was clicked, and what to do (12/14)', () => {
  const { alreadyAttemptedMessage, reserveAssignment } = require('./assign');
  const order = `TEST-${Date.now()}`;
  assert.equal(reserveAssignment('990000001', '433754', order), true);
  assert.equal(reserveAssignment('990000002', '433754', order), false, 'the same order on another posting is still refused');
  const message = alreadyAttemptedMessage('990000002', '433754', order);
  assert.match(message, /The bot already tried this order on \d+\/\d+, .* on Landstar load #990000001, so it did NOT click Assign on #990000002 now\./);
  assert.match(message, /If you deleted it, assign truck 433754 by hand on #990000002, once\./);
  assert.match(alreadyAttemptedMessage('990000009', 'MC 215020', 'never-seen'), /nothing was clicked now.*assign MC 215020 by hand/);
});

test('12/17 RXO 25021572: a refused order whose first try assigned the truck reports the new posting as a duplicate', () => {
  const { reserveAssignment, markAssignmentOk, duplicatePostingFor } = require('./assign');
  const order = 'dup-25021572';
  assert.equal(reserveAssignment('990000101', '581822', order), true);
  // First try not known to have worked: no duplicate claimed (the person may have to assign by hand).
  assert.equal(duplicatePostingFor('990000102', order), null);
  markAssignmentOk('990000101', order);
  assert.deepEqual(duplicatePostingFor('990000102', order), { kept: '990000101', duplicate: '990000102' });
  // The same posting refused again is not a duplicate of itself.
  assert.equal(duplicatePostingFor('990000101', order), null);
});
