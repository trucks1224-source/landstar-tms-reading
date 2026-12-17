// 📍 Where a city or ZIP is, for the assistant's "near" searches (Daniel 2026-12-11: "Make my assistant
// find loads nearby the cities that I asked for"). The same finder for the website (api/_lib/nearby.js,
// the full `zipcodes` package) and for the TMS page (src/lib/zipcodesLite.js, loaded only when a search
// names a city; 12/11: searches run in the page so the assistant answers faster).
// Tested in locatePlace.test.js.

const STATES = 'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ');

// zipcodes: anything with lookup(zip) and lookupByName(city, state) like the `zipcodes` package.
// -> locate({ city, state, zip }) -> [{ lat, lon }] for a city (every state when none is given), or for a ZIP.
export function makeLocate(zipcodes) {
  const byName = new Map();
  return function locate({ city = '', state = '', zip = '' } = {}) {
    const five = String(zip || '').replace(/\D/g, '').slice(0, 5);
    if (five.length === 5) {
      const place = zipcodes.lookup(five);
      if (place?.latitude) return [{ lat: place.latitude, lon: place.longitude }];
    }
    const name = String(city || '').trim();
    if (!name) return [];
    const st = String(state || '').trim().toUpperCase().slice(0, 2);
    const key = `${name.toUpperCase()}|${st}`;
    if (!byName.has(key)) {
      const spelled = name.replace(/\bST\.?\s/i, 'Saint ').replace(/\bFT\.?\s/i, 'Fort ').replace(/\bMT\.?\s/i, 'Mount ');
      // No state said: every state ("near Dallas" = Dallas, TX, Dallas, GA ...; the loads decide).
      const states = st ? [st] : STATES;
      const found = states.flatMap(code => [...(zipcodes.lookupByName(name, code) || []), ...(spelled !== name ? zipcodes.lookupByName(spelled, code) || [] : [])])
        .filter(place => place?.latitude);
      // One point per city and state (a city has many ZIPs a few miles apart). No state said: only the
      // biggest city of that name (most ZIP codes), so "near Dallas" is Dallas, TX, not Dallas, NC.
      const points = new Map();
      const zipsPerState = new Map();
      found.forEach(place => {
        zipsPerState.set(place.state, (zipsPerState.get(place.state) || 0) + 1);
        if (!points.has(place.state)) points.set(place.state, { lat: place.latitude, lon: place.longitude });
      });
      const biggest = [...zipsPerState.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
      if (byName.size > 5000) byName.clear();
      byName.set(key, st || !biggest ? [...points.values()] : [points.get(biggest)]);
    }
    return byName.get(key);
  };
}
