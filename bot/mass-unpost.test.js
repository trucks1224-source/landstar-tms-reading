const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { holdWaitingExports, CUSTOMERS } = require('./mass-unpost');

test('waiting RXO export files are set aside, other customers stay', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'mass-unpost-'));
  const held = path.join(folder, 'held');
  for (const name of ['Landstar_Bulk_R_X_O_2429200___REEFER_1of2.xlsx', 'Landstar_Bulk_R_X_O_2429200___REEFER_1of2.xlsx.helper-lock', 'Landstar_Bulk_CH_593772__ATZ_H__.xlsx']) {
    fs.writeFileSync(path.join(folder, name), 'x');
  }
  assert.equal(holdWaitingExports(CUSTOMERS.RXO.exportPrefix, folder, held), 1);
  assert.deepEqual(fs.readdirSync(held), ['Landstar_Bulk_R_X_O_2429200___REEFER_1of2.xlsx']);
  assert.deepEqual(fs.readdirSync(folder).filter(name => name !== 'held'), ['Landstar_Bulk_CH_593772__ATZ_H__.xlsx'], 'the lock goes with it; CH stays');
});

test('RXO is matched by name with or without spaces, or by number', () => {
  assert.ok(CUSTOMERS.RXO.namePattern.test('R X O CAPACITY SOLUTIONS LLC'));
  assert.ok(CUSTOMERS.RXO.namePattern.test('RXO Capacity'));
  assert.equal(CUSTOMERS.RXO.number, '2429200');
});

test('agency unpost only accepts listed agencies, never your own codes', () => {
  const { requestAgencyUnpost, AGENCIES } = require('./mass-unpost');
  assert.deepEqual(AGENCIES, ['ANP']);
  assert.throws(() => requestAgencyUnpost('ANQ'), /only set up for ANP/);
  assert.throws(() => requestAgencyUnpost('ATZ'), /only set up for ANP/);
});

test('cancelPostings codes option limits which agency a full clear may remove', () => {
  const { filterRemovable } = require('./dedupe');
  const postings = new Map([['1', { Agency: 'ANP' }], ['2', { Agency: 'ANQ' }]]);
  const ids = filterRemovable(['1', '2'], { protectedIds: new Set(), postings, confirmedAllOwnAvailable: true, ownCodes: ['ANP'] });
  assert.deepEqual(ids, ['1']);
});
