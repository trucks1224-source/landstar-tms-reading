import test from 'node:test';
import assert from 'node:assert/strict';
import { createGmailMeter, createThreadCache, gmailUnits, runAs, LISTED_FRESH_MS } from './_lib/gmailUsage.js';

const G = 'https://gmail.googleapis.com/gmail/v1/users/me';

test('Gmail units: lists and threads 10, messages 5, sends 100', () => {
  assert.equal(gmailUnits(`${G}/threads?q=x`), 10);
  assert.equal(gmailUnits(`${G}/threads/abc?format=full`), 10);
  assert.equal(gmailUnits(`${G}/messages/abc?format=full`), 5);
  assert.equal(gmailUnits(`${G}/messages/abc/attachments/def`), 5);
  assert.equal(gmailUnits('/messages/send', 'POST'), 100);
});

test('an unchanged thread is served from its copy; a changed one is downloaded again', () => {
  let clock = 1_000_000;
  const cache = createThreadCache({ now: () => clock });
  const url = `${G}/threads/t1?format=full`;
  assert.equal(cache.get(url), null, 'nothing downloaded yet');
  cache.noteList(`${G}/threads?q=a`, { threads: [{ id: 't1', historyId: '100' }] });
  cache.noteThread(url, { id: 't1', historyId: '100', messages: [{ id: 'm1' }] });
  cache.noteList(`${G}/threads?q=a`, { threads: [{ id: 't1', historyId: '100' }] });
  assert.deepEqual(cache.get(url), { id: 't1', historyId: '100', messages: [{ id: 'm1' }] });
  // A copy: changing it does not change the next one.
  cache.get(url).messages.push({ id: 'x' });
  assert.equal(cache.get(url).messages.length, 1);
  // A new message: the list shows a new historyId.
  cache.noteList(`${G}/threads?q=a`, { threads: [{ id: 't1', historyId: '105' }] });
  assert.equal(cache.get(url), null);
});

test('without a list moments ago the thread is downloaded again', () => {
  let clock = 1_000_000;
  const cache = createThreadCache({ now: () => clock });
  const url = `${G}/threads/t1?format=metadata`;
  cache.noteList(`${G}/threads?q=a`, { threads: [{ id: 't1', historyId: '7' }] });
  cache.noteThread(url, { id: 't1', historyId: '7' });
  clock += LISTED_FRESH_MS + 1;
  assert.equal(cache.get(url), null);
});

test('the meter adds up each check by minute and names the biggest', async () => {
  let clock = 0;
  const meter = createGmailMeter({ now: () => clock });
  await runAs('carrierInquiries', async () => {
    meter.request(`${G}/threads?q=x`);
    meter.request(`${G}/threads/a?format=full`);
    meter.cached(`${G}/threads/b?format=full`);
  });
  meter.request('/messages/send', 'POST', 'rxoSend');
  meter.quota();
  const report = meter.report();
  assert.equal(report.minutes.length, 1);
  assert.deepEqual(report.minutes[0], { at: new Date(0).toISOString(), requests: 3, units: 120, cached: 1, quota: 1 });
  assert.deepEqual(report.checks.map(item => [item.label, item.units, item.cached]), [['rxoSend', 100, 0], ['carrierInquiries', 20, 1]]);
});
