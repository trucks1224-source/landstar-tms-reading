// State names and the type-to-find match for StatePicker.jsx. Tested in stateNames.test.js.
export const STATE_NAMES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware',
  DC: 'Washington DC', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas',
  KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi',
  MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York',
  NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island',
  SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington',
  WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming'
};

// The states that fit what was typed: the code itself first, then names that start with it, then the
// rest that contain it; within each, the ones with the most loads first.
export function matchStates(typed, counts = {}, codes = Object.keys(STATE_NAMES)) {
  const text = String(typed || '').trim().toLowerCase();
  const rank = code => {
    if (!text) return 0;
    const name = (STATE_NAMES[code] || code).toLowerCase();
    if (code.toLowerCase() === text) return 0;
    if (name.startsWith(text) || code.toLowerCase().startsWith(text)) return 1;
    if (name.split(' ').some(word => word.startsWith(text))) return 2;
    if (text.length >= 3 && name.includes(text)) return 3;
    return 9;
  };
  return codes.map(code => ({ code, rank: rank(code), count: counts[code] || 0 }))
    .filter(item => item.rank < 9)
    .sort((a, b) => a.rank - b.rank || (b.count > 0) - (a.count > 0) || b.count - a.count || a.code.localeCompare(b.code))
    .map(({ code, count }) => ({ code, count, name: STATE_NAMES[code] || code }));
}

