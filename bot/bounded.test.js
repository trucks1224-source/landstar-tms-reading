const test = require('node:test');
const assert = require('node:assert/strict');
const { capSize, dropOlderThan } = require('./bounded');

test('capSize keeps the newest entries', () => {
  const set = new Set([1, 2, 3, 4, 5]);
  capSize(set, 3);
  assert.deepEqual([...set], [3, 4, 5]);
  const map = new Map([['a', 1], ['b', 2]]);
  capSize(map, 5);
  assert.deepEqual([...map.keys()], ['a', 'b']);
});

test('dropOlderThan removes only old entries', () => {
  const map = new Map([['old', { at: 0 }], ['new', { at: 900 }]]);
  dropOlderThan(map, 500, value => value.at, 1000);
  assert.deepEqual([...map.keys()], ['new']);
});
