const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  selectDue, leftPaused, pauseAndUnpause, openPortal, AMERI_EXPORT, AMERI_REFRESH_MS, HAZMAT_REFRESH_MS
} = require('./pause-refresh');
const { postingSignature } = require('./bot-postings');

const NOW = Date.parse('2026-11-25T23:00:00Z');
const posting = (id, extra = {}) => ({
  LoadId: id, SourceSystemID: 'PORTAL', Agency: 'ANQ', OriginZipCode: '82710', DestinationZipCode: '52641',
  PickupThruDateForDisplay: '12/04/26 23:00', Weight: 41500, CommodityCode: 'CGAPP',
  OrderDate: `/Date(${NOW - 60 * 60 * 1000})/`, ...extra
});

test('only AMERI postings are paused and unpaused, every 10 minutes since 2026-12-08 (hazmat no longer, 2026-11-27)', () => {
  assert.equal(AMERI_REFRESH_MS, 10 * 60 * 1000);
  assert.equal(HAZMAT_REFRESH_MS, 30 * 60 * 1000);
  const ameri = posting('1');
  const hazmat = posting('2', { OriginZipCode: '45401', CommodityCode: 'HAZMAT' });
  const plain = posting('3', { OriginZipCode: '30301' });
  const ameriSignatures = new Set([postingSignature(ameri)]);
  const state = { 1: { refreshedAt: NOW - 9 * 60 * 1000 }, 2: { refreshedAt: NOW - 29 * 60 * 1000 } };
  const ownCodes = ['ANQ', 'SNB', 'QNX'];
  assert.deepEqual(selectDue([ameri, hazmat, plain], { ameriSignatures, ownCodes, state, now: NOW }), [], 'not yet');
  const later = selectDue([ameri, hazmat, plain], { ameriSignatures, ownCodes, state, now: NOW + 60 * 1000 });
  assert.deepEqual(later.map(d => [d.loadId, d.group]), [['1', 'AMERI']], 'hazmat loads are not paused any more');
  // A fresh posting counts from when it was posted.
  const fresh = posting('4', { OrderDate: `/Date(${NOW - 2 * 60 * 1000})/` });
  assert.deepEqual(selectDue([fresh], { ameriSignatures: new Set([postingSignature(fresh)]), ownCodes, now: NOW }), []);
  // AMERI hazmat loads use the AMERI 10 minutes.
  const ameriHazmat = posting('5', { CommodityCode: 'HAZMAT' });
  assert.equal(selectDue([ameriHazmat], { ameriSignatures, ownCodes, now: NOW })[0].group, 'AMERI');
  // Other agencies' postings and test mode.
  assert.deepEqual(selectDue([posting('6', { Agency: 'ATZ', CommodityCode: 'HAZMAT' })], { ameriSignatures, ownCodes, now: NOW }), []);
  assert.deepEqual(selectDue([ameri, hazmat], { ameriSignatures, ownCodes, now: NOW, onlyLoadId: '1' }).map(d => d.loadId), ['1']);
  assert.deepEqual(selectDue([ameri, hazmat], { ameriSignatures, ownCodes, now: NOW, onlyLoadId: '2' }), [], 'a hazmat load, even in test mode');
});

test('AMERI exports are recognized by file name (exact account)', () => {
  for (const name of ['Landstar_Bulk_AMERI_18347__ATZ.xlsx', 'Landstar_Bulk_AMERI_18347__ATZ__7.xlsx',
    'Landstar_Bulk_AMERI_18347__ATZ_2of3.xlsx', 'Landstar_Bulk_AMERI_18347__ATZ (1).xlsx',
    // Teammates' AMERI accounts (Jorge "americo 18347", AAQ "AMERI 18347"), 2026-12-04.
    'Landstar_Bulk_americo_18347.xlsx', 'Landstar_Bulk_americo_18347_2of2.xlsx', 'Landstar_Bulk_AMERI_18347.xlsx']) {
    assert.equal(AMERI_EXPORT.test(name), true, name);
  }
  assert.equal(AMERI_EXPORT.test('Landstar_Bulk_AMERI_18347__ATZ_H.xlsx'), false);
});

test('a load the bot paused but did not confirm unpaused is found first', () => {
  assert.deepEqual(leftPaused({
    1: { pausedAt: 10, unpausedAt: 20 }, 2: { pausedAt: 30, unpausedAt: 20 }, 3: { pausedAt: 40 }, 4: { refreshedAt: 5 }
  }), ['2', '3']);
});

// Fake Landstar portal for the API-based refresh (12/16): GET status, PUT pause.
function fakePortal({ startStatus = 'Active', unpauseWorks = true, pauseStatus = 204, signedIn = true } = {}) {
  const landstar = { status: startStatus, calls: [] };
  const vm = require('node:vm');
  const session = JSON.stringify({ access_token: 't', profile: { ls_unique_id: 55 } });
  const page = {
    url: () => 'https://portal.landstaronline.com/agent/available-loads',
    title: async () => 'Landstar Consolidated Portal',
    goto: async () => {}, waitForTimeout: async () => {}, waitForLoadState: async () => {}, close: async () => {},
    screenshot: async () => {},
    evaluate: async (fn, arg) => vm.runInNewContext(`(${fn.toString()})(${JSON.stringify(arg)})`, {
      location: { host: 'portal.landstaronline.com' },
      sessionStorage: { length: signedIn ? 1 : 0, key: () => 'oidc.user:x', getItem: () => session },
      localStorage: { length: 0 }, Date, JSON, Number, String,
      fetch: async (url, options = {}) => {
        const method = options.method || 'GET';
        landstar.calls.push(method);
        if (method === 'PUT') {
          const body = JSON.parse(options.body);
          if (pauseStatus === 204) {
            if (body.pause) landstar.status = 'Paused';
            else if (unpauseWorks) landstar.status = 'Active';
          }
          return { status: pauseStatus, text: async () => '' };
        }
        return { status: 200, text: async () => JSON.stringify({ data: { status: landstar.status } }) };
      }
    })
  };
  return { landstar, context: { pages: () => [page], newPage: async () => page } };
}

const tempState = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pause-')), 'state.json');

test('pause then unpause through Landstar: the load ends active and the refresh is recorded', async () => {
  const { landstar, context } = fakePortal();
  const statePath = tempState();
  assert.equal(await pauseAndUnpause(context, '190923604', { statePath, settleMs: 0, log() {} }), 'refreshed');
  assert.equal(landstar.status, 'Active');
  assert.deepEqual(landstar.calls, ['GET', 'PUT', 'PUT', 'GET']);
  const state = JSON.parse(fs.readFileSync(statePath, 'utf8'))['190923604'];
  assert.ok(state.pausedAt && state.unpausedAt >= state.pausedAt && state.refreshedAt);
  assert.deepEqual(leftPaused(JSON.parse(fs.readFileSync(statePath, 'utf8'))), []);
});

test('a load already paused (maybe by Daniel) is never touched', async () => {
  const { landstar, context } = fakePortal({ startStatus: 'Paused' });
  assert.equal(await pauseAndUnpause(context, '1', { statePath: tempState(), settleMs: 0, log() {} }), 'skipped');
  assert.deepEqual(landstar.calls, ['GET']);
  assert.equal(landstar.status, 'Paused');
});

test('a load that will not unpause is reported and stays on the list to unpause first', async () => {
  const { landstar, context } = fakePortal({ unpauseWorks: false });
  const statePath = tempState();
  await assert.rejects(pauseAndUnpause(context, '7', { statePath, settleMs: 0, log() {} }), /PAUSED on Landstar and would not unpause.*midnight/);
  assert.equal(landstar.status, 'Paused');
  assert.deepEqual(leftPaused(JSON.parse(fs.readFileSync(statePath, 'utf8'))), ['7']);
});

test('a pause Landstar refuses (4xx) changes nothing and is not unpaused blindly', async () => {
  const { landstar, context } = fakePortal({ pauseStatus: 400 });
  const statePath = tempState();
  assert.equal(await pauseAndUnpause(context, '8', { statePath, settleMs: 0, log() {} }), 'unanswered');
  assert.deepEqual(landstar.calls, ['GET', 'PUT']);
  assert.deepEqual(leftPaused(JSON.parse(fs.readFileSync(statePath, 'utf8'))), []);
});

test('a pause with no clear answer (504) is still unpaused and checked', async () => {
  const { landstar, context } = fakePortal({ pauseStatus: 504 });
  const statePath = tempState();
  assert.equal(await pauseAndUnpause(context, '9', { statePath, settleMs: 0, log() {} }), 'unanswered');
  assert.ok(landstar.calls.filter(c => c === 'PUT').length >= 2, 'unpause sent');
});

test('a portal that never signs in gives one clear message', async () => {
  const { context } = fakePortal({ signedIn: false });
  await assert.rejects(openPortal(context, { waitMs: 2000, log() {} }), /did not sign the bot in/);
});

test('the refresh bot writes and reads its own status file', () => {
  const { execFileSync } = require('node:child_process');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-status-')), 'refresh-status.json');
  const env = { ...process.env, BOT_ROLE: 'refresh', REFRESH_STATUS_FILE: file };
  execFileSync(process.execPath, ['-e', "require('./status-server').setStatus('working', 'Refreshing AMERI and hazmat postings (pause/unpause)')"], { cwd: __dirname, env });
  const status = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(status.state, 'working');
  const read = JSON.parse(execFileSync(process.execPath, ['-e', "console.log(JSON.stringify(require('./status-server').readRefreshStatus()))"], { cwd: __dirname, env }).toString());
  assert.equal(read.message, 'Refreshing AMERI and hazmat postings (pause/unpause)');
});

test('a Colony (82710) posting is AMERI even when its export file is gone (Jorge 2026-12-07)', () => {
  const colony = posting('9', { OrderDate: '/Date(0)/' });
  const due = selectDue([colony], { ameriSignatures: new Set(), ownCodes: ['ANQ'], now: Date.now() });
  assert.equal(due.length, 1);
  assert.equal(due[0].group, 'AMERI');
});

test('a load left paused over midnight is gone: no more "unpause it by hand" on every pass (12/14)', () => {
  const { isGonePaused } = require('./pause-refresh');
  const now = new Date(2026, 11, 14, 9, 0).getTime();
  const lastNight = new Date(2026, 11, 13, 22, 0).getTime();
  const thisMorning = new Date(2026, 11, 14, 8, 50).getTime();
  assert.equal(isGonePaused({ pausedAt: lastNight }, 'unknown', now), true, 'paused before midnight and its page is gone');
  assert.equal(isGonePaused({ pausedAt: thisMorning }, 'unknown', now), false, 'paused today: try again');
  assert.equal(isGonePaused({ pausedAt: thisMorning, missingTries: 2 }, 'unknown', now), true, 'three passes with no page');
  assert.equal(isGonePaused({ pausedAt: lastNight }, 'paused', now), false, 'still there and paused: keep trying to unpause');
});
