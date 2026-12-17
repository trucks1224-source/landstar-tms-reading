import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { makeLocate } from './locatePlace.js';

const zipcodes = createRequire(import.meta.url)('zipcodes');

test('where a city or ZIP is: the same finder for the website and the TMS page', () => {
  const locate = makeLocate(zipcodes);
  const [dallas] = locate({ city: 'Dallas' });
  assert.ok(Math.abs(dallas.lat - 32.8) < 0.5 && Math.abs(dallas.lon + 96.8) < 0.5, 'no state said: the biggest Dallas (Texas)');
  assert.equal(locate({ city: 'Dallas' }).length, 1);
  assert.ok(Math.abs(locate({ city: 'Memphis', state: 'TN' })[0].lat - 35.1) < 0.5);
  assert.deepEqual(locate({ zip: '75201' }), [{ lat: zipcodes.lookup('75201').latitude, lon: zipcodes.lookup('75201').longitude }]);
  assert.ok(locate({ city: 'St Louis', state: 'MO' }).length >= 1, '"St" is read as Saint');
  assert.deepEqual(locate({ city: 'Nowhereville', state: 'TX' }), []);
  assert.deepEqual(locate({}), []);
  // Any place data with the same two lookups works (the TMS page's compact copy).
  const tiny = makeLocate({ lookup: () => null, lookupByName: (name, state) => (name === 'Testville' && state === 'OH' ? [{ latitude: 40, longitude: -83, state: 'OH' }] : []) });
  assert.deepEqual(tiny({ city: 'Testville' }), [{ lat: 40, lon: -83 }]);
});
