import test from 'node:test';
import assert from 'node:assert/strict';
import { fixReadLoadNumber } from './screenshotTable.js';

test('a load number read with one digit too many or too few is the account\'s load one digit away (12/11 "22096422")', () => {
  const known = ['2296422', '2295603', '2296950'];
  assert.equal(fixReadLoadNumber('22096422', known), '2296422');
  assert.equal(fixReadLoadNumber('229642', known), '2296422');
  assert.equal(fixReadLoadNumber('2296422', known), '2296422');
  assert.equal(fixReadLoadNumber('22096499', known), '22096499', 'no load one digit away: still unreadable');
  assert.equal(fixReadLoadNumber('229695', ['2296950', '2296951']), '229695', 'two loads fit: still unreadable');
  assert.equal(fixReadLoadNumber('', known), '');
});

test('a mostly read number far from every load here is a new load (it does not block removals)', async () => {
  const { isNewLoadNumber } = await import('./screenshotTable.js');
  const known = ['2296297', '2296899', '2295053', '2296950'];
  assert.equal(isNewLoadNumber('22096422', known), true);
  assert.equal(isNewLoadNumber('22962970', known), false, 'one digit from 2296297: maybe that load');
  assert.equal(isNewLoadNumber('22', known), false, 'too little read to tell');
});
