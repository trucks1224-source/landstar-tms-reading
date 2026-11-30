const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { freightFromRows, saveClarityFreight, readClarityFreight } = require('./clarity-freight');

test('Clarity rows give truck and driver per freight bill', () => {
  const rows = [{ orderId: 5679225, tractorId: '0427767', trailerId: 'T12', operator: { firstName: 'Terry', lastName: 'Mcgeachy' }, freight: { billToCustomer: 'R X O Capacity Solutions Llc' } }];
  assert.deepEqual(freightFromRows(rows), { 5679225: { truck: '427767', trailer: 'T12', driver: 'Terry Mcgeachy', billTo: 'R X O Capacity Solutions Llc' } });
});

test('saved bills are kept between reads and read back while fresh', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'clarity-')), 'c.json');
  saveClarityFreight([{ orderId: '1', tractorId: '11', operator: { firstName: 'A' } }], 1000, file);
  saveClarityFreight([{ orderId: '2', tractorId: '22', operator: { firstName: 'B' } }], 2000, file);
  const saved = readClarityFreight(3000, file);
  assert.equal(saved.bills['1'].truck, '11', 'an earlier bill stays');
  assert.equal(saved.bills['2'].driver, 'B');
  assert.equal(readClarityFreight(2000 + 3 * 60 * 60 * 1000, file), null, 'old data is not used');
});
