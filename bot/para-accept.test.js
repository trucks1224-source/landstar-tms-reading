const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { cleanRequest, queueParaAccept, readQueue } = require('./para-accept');

const good = { order: '2298548', url: 'https://services.goptls.com/dp/dpeforms?eN=ccldcdcegkcedd', driver: 'Dere', cell: '(404) 405-0821', tractor: '419055', trailer: '', customer: 'Para 1522166 - HAZ', loadId: '2298548' };

test("only Para's own form link, with the driver, cell and tractor, is ever queued (Daniel 12/16)", () => {
  assert.equal(cleanRequest(good).cell, '404-405-0821');
  assert.throws(() => cleanRequest({ ...good, url: 'https://evil.example.com/dp/dpeforms?eN=abc123' }), /not a Para rate confirmation link/);
  assert.throws(() => cleanRequest({ ...good, url: 'https://www.google.com/url?q=https://services.goptls.com/dp/dpeforms?eN=abcd' }), /not a Para/);
  assert.throws(() => cleanRequest({ ...good, tractor: '' }), /tractor/);
  assert.throws(() => cleanRequest({ ...good, cell: '555' }), /driver cell/);
  assert.throws(() => cleanRequest({ ...good, order: '' }), /order number/);
});

test('one request per order: a second click replaces the first', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'para-')), 'queue.json');
  queueParaAccept(good, file);
  queueParaAccept({ ...good, tractor: '999' }, file);
  assert.deepEqual(readQueue(file).map(item => item.tractor), ['999']);
});

test('12/17 Para 2296909: the order number is read from the page picture when the page text has none', async () => {
  const { pageShowsOrder } = require('./para-accept');
  const page = text => ({ locator: () => ({ innerText: async () => text }), screenshot: async () => Buffer.from('png') });
  assert.equal(await pageShowsOrder(page('Load Confirmation 2296909'), '2296909', { readPicture: async () => '' }), true);
  assert.equal(await pageShowsOrder(page('Signature: Driver Name:'), '2296909', { readPicture: async () => 'Load Confirmation 2296 909\nCarrier' }), true);
  assert.equal(await pageShowsOrder(page('Signature: Driver Name:'), '2296909', { readPicture: async () => 'Load Confirmation 2298548' }), false);
});
