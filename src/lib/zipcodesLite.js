// The zipcodes package's lookups, from a compact copy of its data (src/lib/zipData.json, made
// by scripts/build-zip-data.cjs; Daniel 2026-12-05: 1.7 MB instead of 5 MB the first time a city
// field is used). Same places, same order, same results as the package for what the TMS uses:
// codes, lookup, lookupByName, lookupByState, distance, states. zipcodesLite.test.js checks every
// place against the package.
import data from './zipData.json';
import states from 'zipcodes/lib/states.js';

const codes = {};
const stateMap = {};
for (const row of data.rows.split(';')) {
  const [zip, latitude, longitude, city, state, country] = row.split(',');
  const place = {
    zip, latitude: latitude === '' ? null : Number(latitude), longitude: longitude === '' ? null : Number(longitude), // a few places have none
    city: data.cities[city], state: data.states[state], country: data.countries[country]
  };
  codes[zip] = place;
  (stateMap[place.state] || (stateMap[place.state] = [])).push(zip);
}

function lookup(zip) {
  if (zip != null && typeof zip === 'string' && isNaN(zip.charAt(0))) return codes[zip.slice(0, 3)];
  return codes[zip];
}

function lookupByState(state) {
  const mapping = stateMap[states.normalize(state.toUpperCase())] || stateMap[state];
  return mapping ? mapping.map(zip => codes[zip]) : [];
}

function lookupByName(city, state) {
  const wanted = city.toUpperCase();
  return lookupByState(state).filter(place => place.city.toUpperCase() === wanted);
}

const deg2rad = value => value * 0.017453292519943295;
function distance(zipA, zipB) {
  const a = lookup(zipA);
  const b = lookup(zipB);
  if (!a || !b) return null;
  const latA = deg2rad(a.latitude);
  const latB = deg2rad(b.latitude);
  const cosine = Math.sin(latA) * Math.sin(latB) + Math.cos(latA) * Math.cos(latB) * Math.cos(deg2rad(a.longitude - b.longitude));
  return Math.round(Math.acos(cosine) * 3958.56540656);
}

const zipcodes = { codes, states, lookup, lookupByName, lookupByState, distance };
export { codes, states, lookup, lookupByName, lookupByState, distance };
export default zipcodes;
