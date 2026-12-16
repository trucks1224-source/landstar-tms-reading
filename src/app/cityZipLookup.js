// City + state -> a US place with its ZIP, from the offline ZIP data (src/lib/zipcodesLite.js). Moved out of the
// Landstar export (App.jsx) on 2026-12-16 so Book Load uses the same lookup: CH Offers loads come in with city names only,
// and #CH-PerhamMNVanBurenTownship was booked but never assigned on Landstar for want of its ZIPs.
import { expandDatCity } from './datCities.js';

export function makeCityStateLookup(zipData) {
  return (city, state) => {
    const extraCities = {
      'HAMBERG|ND': { zip: '58145', city: 'Hamberg', state: 'ND' },
      'ROSEMONT|IL': { zip: '60018', city: 'Rosemont', state: 'IL' },
      'MALTA|NY': { zip: '12020', city: 'Malta', state: 'NY' },
      // Delanco's ZIP is filed under neighboring Riverside in the offline data.
      'DELANCO|NJ': { zip: '08075', city: 'Delanco', state: 'NJ' },
      // Pembroke's ZIP 03275 is filed under Suncook (a village in Pembroke) in the offline data.
      'PEMBROKE|NH': { zip: '03275', city: 'Pembroke', state: 'NH' },
      // Broker lists abbreviate North Smithfield; the offline data only has the full name.
      'N SMITHFIELD|RI': { zip: '02896', city: 'North Smithfield', state: 'RI' },
      // Logan Township's ZIPs are filed under Swedesboro/Bridgeport in the offline data.
      'LOGAN TOWNSHIP|NJ': { zip: '08085', city: 'Logan Township', state: 'NJ' },
      // Woolwich Township's ZIP 08085 is also filed under Swedesboro in the offline data.
      'WOOLWICH TOWNSHIP|NJ': { zip: '08085', city: 'Woolwich Township', state: 'NJ' },
      // Trappe's ZIP 19426 is filed under Collegeville in the offline data.
      'TRAPPE|PA': { zip: '19426', city: 'Trappe', state: 'PA' },
      // Westampton's ZIP 08060 is filed under Mount Holly in the offline data.
      'WESTAMPTON|NJ': { zip: '08060', city: 'Westampton', state: 'NJ' },
      // East Windsor's ZIP 08520 is filed under Hightstown in the offline data.
      'EAST WINDSOR|NJ': { zip: '08520', city: 'East Windsor', state: 'NJ' },
      // Brentwood's ZIPs outside NY/MD/TN/CA are filed under neighboring cities in the offline data.
      'BRENTWOOD|MO': { zip: '63144', city: 'Brentwood', state: 'MO' },
      'BRENTWOOD|PA': { zip: '15227', city: 'Brentwood', state: 'PA' },
      'BRENTWOOD|NH': { zip: '03833', city: 'Brentwood', state: 'NH' },
      // Colony, WY (AMERI's bentonite plants) shares ZIP 82710 with Aladdin. Landstar never
      // finished a "Colony, WY 82710" upload (2026-11-25), so the posting goes out as the
      // ZIP's own post office, Aladdin, WY 82710; the TMS still shows Colony.
      'COLONY|WY': { zip: '82710', city: 'Aladdin', state: 'WY' },
      // More AMERI stops whose ZIPs belong to a neighboring post office: posted as that post
      // office (like Colony above) so Landstar's city/ZIP check matches.
      'HOLIDAY CITY|OH': { zip: '43543', city: 'Montpelier', state: 'OH' },
      'FIFE|WA': { zip: '98424', city: 'Tacoma', state: 'WA' },
      // McKenzie, ND (the town in Burleigh County) shares Sterling's ZIP.
      'MCKENZIE|ND': { zip: '58572', city: 'Sterling', state: 'ND' },
      // Oakwood Village, OH (near Cleveland, 12/09 COOLM) is not in the offline data, and dropping
      // "Village" finds the other Oakwood (45873): its ZIP 44146 is posted as Bedford.
      'OAKWOOD VILLAGE|OH': { zip: '44146', city: 'Bedford', state: 'OH' },
      'OAKWOOD VLG|OH': { zip: '44146', city: 'Bedford', state: 'OH' },
      // Van Buren Township, MI (CH, 12/16) is not in the offline data: its ZIP 48111 is posted as Belleville.
      'VAN BUREN TOWNSHIP|MI': { zip: '48111', city: 'Belleville', state: 'MI' },
      'VAN BUREN TWP|MI': { zip: '48111', city: 'Belleville', state: 'MI' }
    };
    const extraKey = `${String(city || '').trim().toUpperCase()}|${String(state || '').trim().toUpperCase()}`;
    if (extraCities[extraKey]) return extraCities[extraKey];
    const rawCity = String(city || '').trim();
    const cityName = rawCity
      .replace(/\bMT\.?\s+/gi, 'Mount ').replace(/\bST\.?\s+/gi, 'Saint ').replace(/\bFT\.?\s+/gi, 'Fort ');
    // Broker lists often abbreviate directions (N/S/E/W) or add suffixes the postal data omits.
    const expandedCity = cityName
      .replace(/^N\.?\s+/i, 'North ').replace(/^S\.?\s+/i, 'South ')
      .replace(/^E\.?\s+/i, 'East ').replace(/^W\.?\s+/i, 'West ');
    const strippedCity = expandedCity
      .replace(/\s+(Township|Twp|Borough|Boro|Village|City)$/i, '');
    const stateCode = String(state || '').trim();
    // DAT's shorthand (MADISON HTS, MARGARETTSVL, PLEASANT PRAIE; Daniel 2026-12-09): src/app/datCities.js.
    const datCity = expandDatCity(expandedCity);
    const exactMatches = [cityName, rawCity, rawCity.replace(/\./g, ''), expandedCity, datCity, strippedCity, datCity.replace(/\s+(Village|Township)$/i, '')]
      .map(name => zipData.lookupByName?.(name, stateCode) || [])
      .find(matches => matches.length) || [];
    const prefixCounts = exactMatches.reduce((counts, location) => {
      const prefix = location.zip.slice(0, 3);
      counts[prefix] = (counts[prefix] || 0) + 1;
      return counts;
    }, {});
    const exactMatch = exactMatches.length > 1
      ? exactMatches.find(location => prefixCounts[location.zip.slice(0, 3)] > 1 && !location.zip.endsWith('00')) || exactMatches[0]
      : exactMatches[0];
    if (exactMatch) return exactMatch;

    const normalizeCity = value => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const normalizedCity = normalizeCity(cityName);
    if (normalizedCity.length < 5) return null;

    const prefixMatches = (zipData.lookupByState?.(stateCode) || [])
      .filter(location => normalizeCity(location.city).startsWith(normalizedCity));
    const matchingCities = Array.from(new Set(prefixMatches.map(location => normalizeCity(location.city))));
    return matchingCities.length === 1 ? prefixMatches[0] || null : null;
  };
}
