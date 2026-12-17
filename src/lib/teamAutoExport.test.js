import test from 'node:test';
import assert from 'node:assert/strict';
import { getTeamAutoExportAccounts, getLoadsToAutoExport, isPickupPast } from './teamAutoExport.js';

const DANIEL = 'daniel-id';
const IVAN = 'ivan-id';
const sharedCustomers = {
  'R X O 2429200 - SNB': { ownerId: DANIEL, isOwner: false },
  'R X O 2429200 - VAN': { ownerId: DANIEL, isOwner: false },
  'Ivan Shares This': { ownerId: IVAN, isOwner: true },
  'Other Teammate Customer': { ownerId: 'someone-else', isOwner: false }
};
const brokers = ['R X O 2429200 - SNB', 'R X O 2429200 - VAN', 'Ivan Shares This', 'Other Teammate Customer', 'Ivan Own'];

test("a teammate's TMS exports Daniel's shared accounts and the teammate's own accounts", () => {
  const accounts = getTeamAutoExportAccounts({
    userId: IVAN, ownerId: DANIEL, sharedCustomers, brokers,
    ownerExports: name => name === 'R X O 2429200 - VAN'
  });
  assert.deepEqual(accounts, [
    { account: 'R X O 2429200 - SNB', own: false },
    { account: 'Ivan Shares This', own: true },
    { account: 'Ivan Own', own: true }
  ], "not Daniel's own auto-export account, not another teammate's account");
});

test("Daniel's TMS never exports this way", () => {
  assert.deepEqual(getTeamAutoExportAccounts({ userId: DANIEL, ownerId: DANIEL, sharedCustomers, brokers }), []);
  assert.deepEqual(getTeamAutoExportAccounts({ userId: '', ownerId: DANIEL, sharedCustomers, brokers }), [], 'not signed in');
});

test('a pickup window is past only when its last day is before today', () => {
  const now = new Date(2026, 10, 27, 21, 0).getTime();
  assert.equal(isPickupPast({ pickupTime: '11/26/2026 0800 - 1500' }, now), true);
  assert.equal(isPickupPast({ pickupTime: '11/26/2026 0800 - 11/27/2026 1500' }, now), false);
  assert.equal(isPickupPast({ pickupTime: '11/27/26 0800' }, now), false);
  assert.equal(isPickupPast({ pickupTime: '' }, now), false);
});

test('new open loads that were never posted are exported once', () => {
  const now = new Date(2026, 10, 27, 21, 0).getTime();
  const orders = [
    { id: '1', status: 'OPEN', pickupTime: '12/01/2026 0800 - 1500' },
    { id: '2', status: 'OPEN', landstarExportedAt: '2026-11-27T21:00:00Z' },
    { id: '3', status: 'BOOKED' },
    { id: '4', status: 'ENT' },
    { id: '5', status: 'ON HOLD' },
    { id: '6', status: 'OPEN', landstarRemoval: { state: 'queued' } },
    { id: '7', status: 'OPEN' },
    { id: '8', status: 'OPEN', manualEntry: true },
    { id: '9', status: 'OPEN', pickupTime: '11/20/2026 0800 - 1500' }
  ];
  assert.deepEqual(getLoadsToAutoExport(orders, new Set(), { now }).map(load => load.id), ['1', '7', '8']);
  assert.deepEqual(getLoadsToAutoExport(orders, new Set(['1']), { skipHandAdded: true, now }).map(load => load.id), ['7'],
    'a load already tried is not retried; hand-added loads in their own accounts stay manual');
  assert.deepEqual(getLoadsToAutoExport(undefined), []);
});

test('ANP (Olga) never auto-exports, other teammates still do', () => {
  const base = { userId: 'olga', ownerId: 'daniel', sharedCustomers: {}, brokers: ['Her Account'] };
  assert.deepEqual(getTeamAutoExportAccounts({ ...base, postingCode: 'ANP' }), []);
  assert.deepEqual(getTeamAutoExportAccounts({ ...base, postingCode: 'anp ' }), []);
  assert.equal(getTeamAutoExportAccounts({ ...base, postingCode: 'SNB' }).length, 1);
});

test('AMERI accounts never export by themselves in a teammate\'s TMS (Daniel 2026-12-04)', async () => {
  const { getTeamAutoExportAccounts } = await import('./teamAutoExport.js');
  const accounts = getTeamAutoExportAccounts({ userId: 'jorge', ownerId: 'daniel', sharedCustomers: {},
    brokers: ['americo 18347', 'AMERI 18347', 'R X O 2429200 - ATZ'], postingCode: 'ATZ' });
  assert.deepEqual(accounts.map(item => item.account), ['R X O 2429200 - ATZ']);
});

test('Coolmore: a teammate exports only the VAN section by itself (12/13, "only vans")', () => {
  const names = ['COOLM 2698845 - VAN', 'COOLM 2698845 - FLAT', 'COOLM 2698845 - REEFER', 'COOLM 2698845 - HAZ', 'R X O 2429200 - SNB'];
  const sharedCustomers = Object.fromEntries(names.map(name => [name, { ownerId: 'owner', isOwner: false }]));
  const got = getTeamAutoExportAccounts({ userId: 'ivan', ownerId: 'owner', sharedCustomers, brokers: names, postingCode: 'SNB' }).map(item => item.account);
  assert.deepEqual(got, ['COOLM 2698845 - VAN', 'R X O 2429200 - SNB']);
});

test('a teammate export waits while the bot is off, only where the TMS has seen its bot before (12/14 AHP: 2,400 loads marked exported, bot off)', async () => {
  const { holdTeamExport } = await import('./teamAutoExport.js');
  assert.equal(holdTeamExport({ state: 'off', everOn: true }), true);
  assert.equal(holdTeamExport({ state: 'off', everOn: false }), false, 'a browser that never reaches its bot keeps exporting as before');
  assert.equal(holdTeamExport({ state: 'logged-in', everOn: true }), false);
  assert.equal(holdTeamExport({ state: 'uploading', everOn: true }), false);
  assert.equal(holdTeamExport({ state: 'signing-in', everOn: true }), false, 'the bot runs: the file waits for the sign-in');
  assert.equal(holdTeamExport({ state: '', everOn: true }), false, 'not checked yet');
  assert.equal(holdTeamExport(), false);
});

test('an export from an earlier day that Landstar never confirmed goes out again; today\'s and confirmed ones do not (12/14)', async () => {
  const { getLoadsToAutoExport, isStaleUnconfirmedExport } = await import('./teamAutoExport.js');
  const now = new Date(2026, 11, 14, 8, 0).getTime();
  const lastNight = new Date(2026, 11, 13, 22, 33).toISOString();
  const thisMorning = new Date(2026, 11, 14, 7, 31).toISOString();
  const base = { status: 'OPEN', pickupTime: '12/15/2026 0800 - 1600' };
  const loads = [
    { ...base, id: 'never' },
    { ...base, id: 'stale', landstarExportedAt: lastNight },
    { ...base, id: 'today', landstarExportedAt: thisMorning },
    { ...base, id: 'confirmed', landstarExportedAt: lastNight, landstarConfirmedAt: lastNight },
    { ...base, id: 'numbered', landstarExportedAt: lastNight, landstarLoadId: '194277836' },
    { ...base, id: 'refused', landstarExportedAt: lastNight, landstarError: { message: 'bad ZIP' } },
    { ...base, id: 'offboard', landstarExportedAt: lastNight, landstarOffBoardAt: thisMorning },
    { ...base, id: 'removed', landstarExportedAt: lastNight, landstarRemoval: { state: 'done' } },
    { ...base, id: 'covered', status: 'ENT', landstarExportedAt: lastNight }
  ];
  assert.deepEqual(getLoadsToAutoExport(loads, new Set(), { now }).map(load => load.id), ['never', 'stale']);
  assert.equal(isStaleUnconfirmedExport(loads[1], now), true);
  assert.equal(isStaleUnconfirmedExport(loads[2], now), false);
  assert.deepEqual(getLoadsToAutoExport(loads, new Set(['stale']), { now }).map(load => load.id), ['never'], 'once per session');
});

test('the shared accounts a teammate exports by itself: SNB, AHP and the Coolmore vans; not AMERI, Daniel\'s chat lists or other Coolmore sections', async () => {
  const { isTeammateAutoExported } = await import('./teamAutoExport.js');
  const ownerExports = name => name === 'R X O 2429200 - VAN';
  assert.equal(isTeammateAutoExported('R X O 2429200 - SNB', { ownerExports }), true);
  assert.equal(isTeammateAutoExported('R X O 2429200 - AHP', { ownerExports }), false, 'Daniel posts AHP list for now (12/14)');
  assert.equal(isTeammateAutoExported('COOLM 2698845 - VAN', { ownerExports }), true);
  assert.equal(isTeammateAutoExported('COOLM 2698845 - FLAT', { ownerExports }), false);
  assert.equal(isTeammateAutoExported('AMERI 18347- ATZ', { ownerExports }), false);
  assert.equal(isTeammateAutoExported('R X O 2429200 - VAN', { ownerExports }), false);
});

test("AHP's list is posted by Daniel for now: AHP's own TMS exports nothing from it; Daniel takes what is not under his code (12/14)", async () => {
  const { ownerPostsFor, getOwnerPostLoads, isTeammateAutoExported } = await import('./teamAutoExport.js');
  assert.equal(ownerPostsFor('R X O 2429200 - AHP'), true);
  assert.equal(ownerPostsFor('R X O 2429200 - SNB'), false);
  assert.equal(isTeammateAutoExported('R X O 2429200 - AHP'), false);
  const accounts = getTeamAutoExportAccounts({
    userId: 'ahp-id', ownerId: DANIEL, brokers: ['R X O 2429200 - AHP', 'My own account'],
    sharedCustomers: { 'R X O 2429200 - AHP': { ownerId: DANIEL, isOwner: false } }
  });
  assert.deepEqual(accounts.map(item => item.account), ['My own account']);
  const now = new Date(2026, 11, 14, 13).getTime();
  const base = { status: 'OPEN', pickupTime: '12/15/2026 0800 - 1600' };
  const loads = [
    { ...base, id: 'new' },
    { ...base, id: 'ahp-marked', landstarExportedAt: '2026-12-14T12:54:54Z', landstarPosting: { originZip: '1', destZip: '2' } },
    { ...base, id: 'mine', landstarExportedAt: '2026-12-14T17:00:00Z', landstarPosting: { code: 'ANQ' } },
    { ...base, id: 'covered', status: 'ENT' },
    { ...base, id: 'old', pickupTime: '12/12/2026 0800' },
    { ...base, id: 'removed', landstarRemoval: { state: 'gone' } }
  ];
  assert.deepEqual(getOwnerPostLoads(loads, ['anq'], new Set(), now).map(load => load.id), ['new', 'ahp-marked']);
  assert.deepEqual(getOwnerPostLoads(loads, ['ANQ'], new Set(['new']), now).map(load => load.id), ['ahp-marked']);
  // 12/15: fell off Landstar, the repost check cleared its export marks (the old ANQ posting record stays): post it again.
  const reposted = { ...base, id: 'reposted', repostCheckedAt: '2026-12-14T21:33:01Z', landstarPosting: { code: 'ANQ' } };
  // Posted under ANQ the day before and never confirmed: the bot set that file aside, so it goes again.
  const staleMine = { ...base, id: 'stale-mine', landstarExportedAt: '2026-12-13T17:00:00Z', landstarPosting: { code: 'ANQ' } };
  // Confirmed under ANQ: still up, left alone.
  const confirmed = { ...base, id: 'confirmed', landstarExportedAt: '2026-12-13T17:00:00Z', landstarConfirmedAt: '2026-12-13T17:20:00Z', landstarLoadId: '194300000', landstarPosting: { code: 'ANQ' } };
  assert.deepEqual(getOwnerPostLoads([reposted, staleMine, confirmed], ['ANQ'], new Set(), now).map(load => load.id), ['reposted', 'stale-mine']);
});

// Daniel 2026-12-16: Nolan VAN is shared with AHP but posted by Daniel's TMS under ANQ with AHP's phone.
test('a teammate\'s TMS never exports Nolan VAN by itself', async () => {
  const { getTeamAutoExportAccounts, isTeammateAutoExported } = await import('./teamAutoExport.js');
  const accounts = getTeamAutoExportAccounts({ userId: 'ahp', ownerId: 'daniel', brokers: ['Nolan 965974 - VAN', 'R X O 2429200 - SNB'], sharedCustomers: { 'Nolan 965974 - VAN': { ownerId: 'daniel' }, 'R X O 2429200 - SNB': { ownerId: 'daniel' } }, postingCode: 'AHP' });
  assert.deepEqual(accounts.map(item => item.account), ['R X O 2429200 - SNB']);
  assert.equal(isTeammateAutoExported('Nolan 965974 - VAN'), false);
});

test('the owner TMS exports every account but UPS and teammates\' lists, only new loads with a rate (Daniel 12/16)', async () => {
  const { ownerAutoExportAccounts, ownerAutoExportLoads, ameriLoadsWithoutRate } = await import('./teamAutoExport.js');
  const day = new Date(2026, 11, 16, 10, 0).getTime();
  const night = new Date(2026, 11, 16, 20, 0).getTime();
  const brokers = ['R X O 2429200 - VAN', 'R X O 2429200 - UPS', 'R X O 2429200 - SNB', 'Para 1522166 - VAN', 'AMERI 18347- ATZ', 'Nolan 965974 - VAN'];
  const options = { isUps: name => / - UPS$/.test(name), postedByOthers: name => / - SNB$/.test(name), paused: ['Para 1522166 - VAN'] };
  assert.deepEqual(ownerAutoExportAccounts(brokers, { ...options, now: day }), ['R X O 2429200 - VAN', 'AMERI 18347- ATZ', 'Nolan 965974 - VAN']);
  assert.deepEqual(ownerAutoExportAccounts(brokers, { ...options, now: night }), ['AMERI 18347- ATZ'], '7 PM - 6 AM: AMERI only');
  assert.deepEqual(ownerAutoExportAccounts(brokers, { ...options, away: true, now: day }), [], 'away from the office: nothing');
  const loads = [
    { id: '1', status: 'OPEN', rateInput: '2000', pickupTime: '12/18/2026 0800' },
    { id: '2', status: 'OPEN', rateInput: '', pickupTime: '12/18/2026 0800' },
    { id: '3', status: 'OPEN', rateInput: '1500', pickupTime: '12/18/2026 0800', landstarExportedAt: new Date(day).toISOString(), landstarPosting: { code: 'ANQ' } }
  ];
  assert.deepEqual(ownerAutoExportLoads(loads, ['ANQ'], new Set(), day).map(load => load.id), ['1'], 'no rate and already up: left out');
  const noRate = ameriLoadsWithoutRate({ 'AMERI 18347- ATZ': loads, 'R X O 2429200 - VAN': loads }, new Set(), day);
  assert.deepEqual(noRate.map(item => `${item.customer}|${item.load.id}`), ['AMERI 18347- ATZ|2']);
  assert.deepEqual(ameriLoadsWithoutRate({ 'AMERI 18347- ATZ': loads }, new Set(['AMERI 18347- ATZ|2']), day), [], 'told once');
});
