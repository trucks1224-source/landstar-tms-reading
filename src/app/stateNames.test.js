import test from 'node:test';
import assert from 'node:assert/strict';
import { matchStates } from './stateNames.js';

test('state picker: a code or part of a name finds the state; states with loads first (12/11)', () => {
  const codes = (list, counts) => matchStates(list, counts).map(item => item.code);
  assert.equal(codes('tx')[0], 'TX');
  assert.equal(codes('tex')[0], 'TX');
  assert.deepEqual(codes('carolina').sort(), ['NC', 'SC']);
  assert.equal(codes('new', { NY: 4, NJ: 9 })[0], 'NJ', 'the one with more loads first');
  assert.deepEqual(codes('', { GA: 3, TX: 12 }).slice(0, 2), ['TX', 'GA'], 'nothing typed: states with loads first');
  assert.deepEqual(codes('zz'), []);
});
