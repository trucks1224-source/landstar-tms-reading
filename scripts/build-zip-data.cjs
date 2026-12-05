// Writes src/lib/zipData.json, a compact copy of the zipcodes package's US + Canada data
// (Daniel 2026-12-05: the package is 5 MB of JavaScript the TMS loads the first time a city
// field is used). src/lib/zipcodesLite.js turns it back into the same places, in the same order.
// Run again after updating the zipcodes package:  node scripts/build-zip-data.cjs
const fs = require('fs');
const path = require('path');
const us = require('zipcodes/lib/codes');
const canada = require('zipcodes/lib/codesCanada');

const all = Object.assign({}, us.codes, canada.codes);
const cities = [], states = [], countries = [];
const index = (list, value) => { let at = list.indexOf(value); if (at < 0) { at = list.length; list.push(value); } return at; };
const cityIndex = new Map();
const rows = Object.keys(all).map(key => {
  const place = all[key];
  if (place.zip !== key) throw new Error(`Place ${key} has zip ${place.zip}`);
  if (!cityIndex.has(place.city)) { cityIndex.set(place.city, cities.length); cities.push(place.city); }
  return [key, place.latitude, place.longitude, cityIndex.get(place.city), index(states, place.state), index(countries, place.country)].join(',');
});
const out = path.join(__dirname, '..', 'src', 'lib', 'zipData.json');
fs.writeFileSync(out, JSON.stringify({ source: `zipcodes ${require('zipcodes/package.json').version}`, cities, states, countries, rows: rows.join(';') }));
console.log(`Wrote ${out}: ${rows.length} places, ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
