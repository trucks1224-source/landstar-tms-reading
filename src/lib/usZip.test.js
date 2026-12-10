import assert from 'node:assert/strict';
import test from 'node:test';
import { restoreZipZero } from './usZip.js';

const places = { '02766': { state: 'MA' }, '01581': { state: 'MA' }, '08085': { state: 'NJ' }, '06390': { state: 'NY' }, '00601': { state: 'PR' } };
const lookup = zip => places[zip] || null;

test('a ZIP that lost its leading zero in Excel gets it back', () => {
  assert.equal(restoreZipZero('2766', 'MA'), '02766');
  assert.equal(restoreZipZero(1581, 'MA'), '01581', 'a number cell');
  assert.equal(restoreZipZero('8085.0', 'NJ'), '08085', 'a number written with decimals');
  assert.equal(restoreZipZero(' 2766 ', ''), '02766', 'no state on the load: four digits can only be a ZIP without its zero');
  assert.equal(restoreZipZero('601', 'PR'), '00601');
});

test('anything else stays as it was', () => {
  assert.equal(restoreZipZero('02766', 'MA'), '02766');
  assert.equal(restoreZipZero('75844', 'TX'), '75844');
  assert.equal(restoreZipZero('02766-1234', 'MA'), '02766-1234');
  assert.equal(restoreZipZero('T9E 0V6', 'AB'), 'T9E 0V6', 'Canadian postal code');
  assert.equal(restoreZipZero('2766', 'TX'), '2766', 'Texas ZIP codes do not start with 0: left for the city lookup');
  assert.equal(restoreZipZero('601', 'MA'), '601', 'three digits only for Puerto Rico and the Virgin Islands');
  assert.equal(restoreZipZero('', 'MA'), '');
  assert.equal(restoreZipZero(null, 'MA'), '');
  assert.equal(restoreZipZero('00000', ''), '00000', 'the import placeholder');
});

test('with the ZIP data, the zero comes back only when that ZIP is in the load\'s state', () => {
  assert.equal(restoreZipZero('2766', 'MA', lookup), '02766');
  assert.equal(restoreZipZero('6390', 'NY', lookup), '06390', 'Fishers Island, NY: a New York ZIP that starts with 0');
  assert.equal(restoreZipZero('2766', 'NJ', lookup), '2766', 'that ZIP is in another state');
  assert.equal(restoreZipZero('9999', 'MA', lookup), '9999', 'no such ZIP');
  assert.equal(restoreZipZero('8085', '', lookup), '08085');
});
