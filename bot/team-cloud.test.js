const test = require('node:test');
const assert = require('node:assert/strict');

test('asks to connect until approved, then reports and does the work it picks up once', async () => {
  const { syncTeamCloud, resetTeamCloud } = require('./team-cloud');
  resetTeamCloud();
  let saved = {};
  const keyStore = { readTeamKey: () => saved, saveTeamKey: key => { saved = { key }; } };
  let approved = false;
  const sent = [];
  const fetchImpl = async (url, options = {}) => {
    if (url.includes('127.0.0.1')) return { ok: true, json: async () => ({ state: 'logged-in', message: 'Watching for exports' }) };
    const body = JSON.parse(options.body);
    sent.push(body);
    if (body.action === 'request') return { status: 200, json: async () => ({ ok: true }) };
    if (!approved) return { status: 401, json: async () => ({ waiting: true }) };
    return { status: 200, json: async () => ({ jobs: body.ack.length ? [] : [{ id: 'j1', type: 'mass-unpost', payload: { customer: 'AMERI' } }] }) };
  };
  const requested = [];
  const massUnpost = require('./mass-unpost');
  const original = massUnpost.requestMassUnpost;
  massUnpost.requestMassUnpost = customer => requested.push(customer);
  try {
    assert.equal(await syncTeamCloud({ fetchImpl, keyStore, postingCode: 'ATZ', now: 1, log: () => {} }), 'waiting');
    assert.ok(saved.key && saved.key.length >= 40, 'made its own key');
    const ask = sent.find(item => item.action === 'request');
    assert.deepEqual([ask.postingCode, ask.key], ['ATZ', saved.key]);
    assert.equal(await syncTeamCloud({ fetchImpl, keyStore, now: 30 * 1000, log: () => {} }), '', 'once a minute');
    approved = true;
    assert.equal(await syncTeamCloud({ fetchImpl, keyStore, now: 61 * 1000, log: () => {} }), 'connected');
    assert.deepEqual(requested, ['AMERI']);
    assert.equal(sent.filter(item => item.action === 'report').pop().status.state, 'logged-in', 'reports its local status');
    await syncTeamCloud({ fetchImpl, keyStore, now: 122 * 1000, log: () => {} });
    assert.deepEqual(sent.filter(item => item.action === 'report').pop().ack, ['j1'], 'confirms the job');
    assert.deepEqual(requested, ['AMERI'], 'never done twice');
  } finally {
    massUnpost.requestMassUnpost = original;
    resetTeamCloud();
  }
});

test("a tracking job from the teammate's TMS becomes this bot's Clarity watch list (2026-12-08)", async () => {
  const { syncTeamCloud, resetTeamCloud } = require('./team-cloud');
  resetTeamCloud();
  const keyStore = { readTeamKey: () => ({ key: 'k'.repeat(43) }), saveTeamKey: () => {} };
  const loads = [{ key: 'R X O 2429200 - SNB|24900001', customer: 'R X O 2429200 - SNB', loadId: '24900001', truck: '570736', billTo: 'rxo' }];
  const fetchImpl = async url => (url.includes('127.0.0.1')
    ? { ok: true, json: async () => ({ state: 'logged-in' }) }
    : { status: 200, json: async () => ({ jobs: [{ id: 't1', type: 'tracking', payload: { loads } }] }) });
  const statusServer = require('./status-server');
  const original = statusServer.setTrackingWatch;
  const watched = [];
  statusServer.setTrackingWatch = list => { watched.push(list); return list.length; };
  try {
    assert.equal(await syncTeamCloud({ fetchImpl, keyStore, now: 1, log: () => {} }), 'connected');
    assert.deepEqual(watched, [loads]);
  } finally {
    statusServer.setTrackingWatch = original;
    resetTeamCloud();
  }
});

test('the bot says which code it runs: the same fingerprint whatever the line endings (12/13 "make sure they have the last update")', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const make = (ending, extra = '') => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'team-code-'));
    fs.writeFileSync(path.join(dir, 'team-files.json'), JSON.stringify({ files: ['b.js', 'a.js'] }));
    fs.writeFileSync(path.join(dir, 'a.js'), ['const a = 1;', 'module.exports = a;', ''].join(ending));
    fs.writeFileSync(path.join(dir, 'b.js'), ['const b = 2;', extra, ''].join(ending));
    return dir;
  };
  const fresh = () => { delete require.cache[require.resolve('./team-cloud')]; return require('./team-cloud').codeFingerprint; };
  const unix = fresh()(make('\n'));
  const windows = fresh()(make('\r\n'));
  const changed = fresh()(make('\n', '// one more line'));
  assert.match(unix, /^[0-9a-f]{12}$/);
  assert.equal(unix, windows, 'a Windows checkout and a downloaded copy of the same code agree');
  assert.notEqual(unix, changed, 'any changed file changes it');
});

test('the bot also gives a code for each file, the same whatever the line endings (12/14)', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const make = ending => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'team-code-'));
    fs.writeFileSync(path.join(dir, 'team-files.json'), JSON.stringify({ files: ['a.js', 'gone.js'] }));
    fs.writeFileSync(path.join(dir, 'a.js'), ['const a = 1;', ''].join(ending));
    return dir;
  };
  const fresh = () => { delete require.cache[require.resolve('./team-cloud')]; return require('./team-cloud').codeFiles; };
  const unix = fresh()(make('\n'));
  assert.match(unix['a.js'], /^[0-9a-f]{8}$/);
  assert.equal(unix['gone.js'], 'missing');
  assert.deepEqual(fresh()(make('\r\n')), unix);
});
