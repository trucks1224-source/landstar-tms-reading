const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { checkRxoCounters, readCounters } = require('./rxo-counters');

const body = 'Offer on Order 24894478 has been Countered\nOrder #\n24894478\nSales Rep\nZach Abston\nCarrier Code\nLANDJA18\nCustomer Counter\n$2,800.00';

test('routes each counter once: teammate emailed, Daniel only noted', async () => {
  const lib = await import('../src/lib/rxoCounters.js');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'counters-')), 'c.json');
  const sent = [];
  const gmail = async request => {
    if (request.action === 'rxoCounters') {
      return { status: 200, body: { messages: [
        { id: 'a', at: 10, subject: 'FW: Offer on Order 24894478 has been Countered', text: body },
        { id: 'b', at: 11, subject: 'Lunch?', text: 'hi' }
      ] } };
    }
    sent.push(request);
    return { status: 200, body: { ok: true } };
  };
  const map = {
    'R X O 2429200 - Flat': [{ id: '24894478', offer: { rate: 3572 } }],
    'R X O 2429200 - SNB': [{ id: '24894478', offer: { rate: 3600, text: 'SNB (Ivan Lopez): Offer on load #24894478' } }]
  };
  const summary = await checkRxoCounters({ gmail, lib, readMap: async () => map, ownerId: 'daniel', file, now: 100 });
  assert.equal(summary, '1 RXO counter(s) routed.');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].action, 'rxoCounterForward');
  assert.equal(sent[0].to, lib.IVAN_COUNTER_EMAIL);
  const saved = readCounters(file);
  assert.deepEqual(Object.keys(saved.seen).sort(), ['a', 'b']);
  assert.equal(saved.counters[0].counter, 2800);
  assert.deepEqual(saved.counters[0].forwardedTo, [lib.IVAN_COUNTER_EMAIL]);
  assert.equal(await checkRxoCounters({ gmail, lib, readMap: async () => map, ownerId: 'daniel', file, now: 200 }), '');
  assert.equal(sent.length, 1, 'never forwarded twice');
});
