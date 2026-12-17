// DAT shortens city names to fit its columns (Daniel 2026-12-09: COOLM loads from DAT screenshots were
// skipped at export with no ZIP: MADISON HTS, OAKWOOD VLG, MARGARETTSVL, ST FRANCISVL, PLEASANT PRAIE).
// The full name, so the offline ZIP data finds the city. Tested in datCities.test.js.
const WORDS = {
  HTS: 'Heights', HGTS: 'Heights', VLG: 'Village', VILL: 'Village', VLY: 'Valley', SPGS: 'Springs', SPG: 'Spring',
  JCT: 'Junction', PRAIE: 'Prairie', PRAIRE: 'Prairie', PRARIE: 'Prairie', CTR: 'Center', MTN: 'Mountain',
  PT: 'Point', BCH: 'Beach', BLF: 'Bluff', BLFS: 'Bluffs', HBR: 'Harbor', LK: 'Lake', LKS: 'Lakes', PK: 'Park',
  CRK: 'Creek', GRV: 'Grove', HLS: 'Hills', FLS: 'Falls', IS: 'Island', ISL: 'Island', STA: 'Station',
  CY: 'City', TWP: 'Township', BR: 'Bridge', MLS: 'Mills', CRSG: 'Crossing', XING: 'Crossing'
};

export function expandDatCity(city) {
  const words = String(city || '').trim().split(/\s+/).filter(Boolean);
  return words.map((word, index) => {
    const upper = word.toUpperCase().replace(/\.$/, '');
    // "WASHINGTON CH" (Daniel 2026-12-14: AMERI's Washington Court House, OH came in twice, once from DAT).
    if (upper === 'CH' && index === words.length - 1 && index > 0) return 'Court House';
    if (WORDS[upper]) return WORDS[upper];
    // "MARGARETTSVL", "FRANCISVL", "HUNTSVL": -ville.
    if (/^[A-Z]{3,}VL$/.test(upper)) return `${upper.slice(0, -2)}ville`;
    if (/^[A-Z]{3,}BG$/.test(upper)) return `${upper.slice(0, -2)}burg`;
    return word;
  }).join(' ');
}
