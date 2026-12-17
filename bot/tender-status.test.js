const test = require('node:test');
const assert = require('node:assert/strict');
const { routeStatuses, tenderVerdict } = require('./tender-status');

test('MercuryGate status: Booked / Handoff to CorpAdmin = accepted; Tendered / Waiting On Carrier Response = waiting', () => {
  assert.equal(tenderVerdict(routeStatuses({ oid: 1, status: 'Booked', nextActivity: { description: 'Handoff to CorpAdmin' } })), 'accepted');
  assert.equal(tenderVerdict(routeStatuses({ oid: 1, statusName: 'Tendered', nextActivityName: 'Waiting On Carrier Response' })), 'waiting');
  assert.equal(tenderVerdict(routeStatuses({ oid: 1, status: 'In Transit' })), 'accepted');
  assert.equal(tenderVerdict(routeStatuses({ oid: 1, carrier: 'Booked Logistics' })), 'unknown', 'only status and activity fields count');
});
