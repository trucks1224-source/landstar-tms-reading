import test from 'node:test';
import assert from 'node:assert/strict';
import { matchCustomers } from './customerJump.js';

const customers = ['Nolan 965974 - VAN', 'Nolan 965974 - REEFER', 'R X O 2429200 - VAN', 'R X O 2429200 - SNB', 'Para 1522166 - HAZ', 'COOLM 2698845 - VAN'];
test('typing part of a name finds the customer', () => {
  assert.deepEqual(matchCustomers(customers, 'nol van'), ['Nolan 965974 - VAN']);
  assert.equal(matchCustomers(customers, 'nol')[0], 'Nolan 965974 - REEFER');
  assert.deepEqual(matchCustomers(customers, 'rxo snb'), ['R X O 2429200 - SNB']);
  assert.deepEqual(matchCustomers(customers, 'haz'), ['Para 1522166 - HAZ']);
  assert.deepEqual(matchCustomers(customers, ''), []);
});
