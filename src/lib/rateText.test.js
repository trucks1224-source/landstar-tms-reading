import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanRateText, hasRateWords, rateNumber } from './rateText.js';

test('words from voice typing are dropped; the first number is the rate', () => {
  assert.equal(cleanRateText('3200 alright that one'), '3200');
  assert.equal(cleanRateText("3000 Yeah it's Robin hey Robin daniel answer you call me"), '3000');
  assert.equal(cleanRateText('$3,200.50 ok'), '3200.50');
  assert.equal(cleanRateText('no rate yet'), '');
  assert.equal(rateNumber('3200 alright that one'), 3200);
  assert.equal(rateNumber(''), 0);
  assert.equal(rateNumber('$1,560'), 1560);
});

test('a normal rate is left exactly as typed', () => {
  assert.equal(hasRateWords('3200'), false);
  assert.equal(hasRateWords('$3,200.'), false, 'typing a decimal point is not cleaned away');
  assert.equal(hasRateWords('3200 ok'), true);
});
