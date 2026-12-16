import test from 'node:test';
import assert from 'node:assert/strict';
import zipcodes from 'zipcodes';
import { makeCityStateLookup } from './cityZipLookup.js';

// Daniel 2026-12-16: CH #CH-PerhamMNVanBurenTownship had no ZIPs, so Book Load could not assign it on Landstar.
test('city and state give the ZIP Book Load and the export use', () => {
  const lookup = makeCityStateLookup(zipcodes);
  assert.equal(lookup('PERHAM', 'MN').zip, '56573');
  assert.equal(lookup('VAN BUREN TOWNSHIP', 'MI').zip, '48111');
  assert.equal(lookup('MT PLEASANT', 'MI')?.state, 'MI');
  assert.equal(lookup('NOWHERE PLACE', 'MN'), null);
});
