import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

// Load the module the way the TMS bundle does (the JSON file imported as data).
const require = createRequire(import.meta.url);
const original = require('zipcodes');
const source = readFileSync(new URL('./zipcodesLite.js', import.meta.url), 'utf8')
  .replace("import data from './zipData.json';", 'const data = __data;')
  .replace("import states from 'zipcodes/lib/states.js';", 'const states = __states;');
const { code } = transformSync(source, { format: 'cjs', loader: 'js' });
const mod = { exports: {} };
new Function('module', 'exports', '__data', '__states', code)(mod, mod.exports, JSON.parse(readFileSync(new URL('./zipData.json', import.meta.url), 'utf8')), require('zipcodes/lib/states.js'));
const lite = mod.exports.default;

test('every place matches the package, in the same order', () => {
  assert.deepEqual(Object.keys(lite.codes), Object.keys(original.codes));
  for (const zip of Object.keys(original.codes)) assert.deepEqual(lite.codes[zip], original.codes[zip], zip);
});

test('lookups by ZIP, state and city match the package', () => {
  for (const zip of ['90058', '01001', 15225, 'M5V 2T6', 'A0A', 'nope', null]) assert.deepEqual(lite.lookup(zip), original.lookup(zip), String(zip));
  for (const state of ['CA', 'tx', 'Texas', 'ON', 'XX']) assert.deepEqual(lite.lookupByState(state), original.lookupByState(state), state);
  for (const [city, state] of [['Los Angeles', 'CA'], ['vernon', 'CA'], ['Mansfield', 'TX'], ['Toronto', 'ON'], ['Nowhere', 'KS']]) {
    assert.deepEqual(lite.lookupByName(city, state), original.lookupByName(city, state), `${city} ${state}`);
  }
});

test('distances match the package', () => {
  const zips = Object.keys(original.codes).filter((zip, index) => index % 997 === 0);
  for (const a of zips) for (const b of zips.slice(0, 12)) assert.equal(lite.distance(a, b), original.distance(a, b), `${a}-${b}`);
  assert.equal(lite.distance('90058', 'nope'), null);
});
