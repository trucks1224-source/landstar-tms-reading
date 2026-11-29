// 📞 Calls the AI phone helper took (api/voice.js): match the lanes drivers asked for to open
// loads, and find the loads they offered on. Tested in callLeads.test.js.

export const STATE_NAMES = {
  alabama: 'AL', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', connecticut: 'CT', delaware: 'DE',
  florida: 'FL', georgia: 'GA', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA', kansas: 'KS', kentucky: 'KY',
  louisiana: 'LA', maine: 'ME', maryland: 'MD', massachusetts: 'MA', michigan: 'MI', minnesota: 'MN', mississippi: 'MS',
  missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM',
  'new york': 'NY', 'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA',
  'rhode island': 'RI', 'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT', vermont: 'VT',
  virginia: 'VA', washington: 'WA', 'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY'
};

// "Laredo, TX" / "Texas" / "laredo texas" -> { city, state } (state '' when none was said).
export function parsePlace(text) {
  const raw = String(text || '').trim().toLowerCase();
  if (!raw || /^(any|anywhere|open|wherever)/.test(raw)) return { city: '', state: '' };
  const code = raw.match(/(?:,|\s)\s*([a-z]{2})\.?$/);
  if (code && Object.values(STATE_NAMES).includes(code[1].toUpperCase())) {
    return { city: raw.slice(0, code.index).replace(/,$/, '').trim(), state: code[1].toUpperCase() };
  }
  const name = Object.keys(STATE_NAMES).sort((a, b) => b.length - a.length).find(state => raw === state || raw.endsWith(` ${state}`) || raw.endsWith(`,${state}`) || raw.endsWith(`, ${state}`));
  if (name) return { city: raw.slice(0, raw.length - name.length).replace(/[,\s]+$/, '').trim(), state: STATE_NAMES[name] };
  if (/^[a-z]{2}$/.test(raw) && Object.values(STATE_NAMES).includes(raw.toUpperCase())) return { city: '', state: raw.toUpperCase() };
  return { city: raw, state: '' };
}

// Open loads that fit a lane: same pickup state (and city when given), and the destination state
// when the driver named one. Best fits first, at most `limit`.
// isOpen: which loads count (default: OPEN only). The phone line passes onBoard: any load live on the
// Landstar board that is not booked or on hold (Daniel 2026-11-29: a load marked OFFER was not found).
export function matchLaneToLoads(lane, customerOrdersMap, limit = 5, isOpen = load => String(load?.status || '').toUpperCase() === 'OPEN') {
  const origin = parsePlace(lane?.origin);
  const destination = parsePlace(lane?.destination);
  if (!origin.state && !origin.city) return [];
  const matches = [];
  for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
    for (const load of loads || []) {
      if (!isOpen(load)) continue;
      const origState = String(load.origSt || '').toUpperCase();
      const origCity = String(load.origCity || '').toLowerCase();
      if (origin.state && origState !== origin.state) continue;
      if (!origin.state && origin.city && !origCity.includes(origin.city)) continue;
      if (destination.state && String(load.destSt || '').toUpperCase() !== destination.state) continue;
      const score = (origin.city && origCity.includes(origin.city) ? 2 : 0)
        + (destination.city && String(load.destCity || '').toLowerCase().includes(destination.city) ? 1 : 0);
      // Loads live on Landstar first: drivers can find those on the board.
      matches.push({ customer, load, score: score + (load.landstarLoadId && !load.landstarOffBoardAt ? 4 : 0) });
    }
  }
  return matches.sort((a, b) => b.score - a.score).slice(0, limit);
}

// The note added to a load when its driver called about a problem (Daniel 2026-11-28).
export function issueNote(call, when = new Date()) {
  const issue = call?.issue || {};
  const time = new Date(call?.created_at || when).toLocaleString('en-US', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const facts = [issue.location && `at ${issue.location}`, issue.safe && `safe: ${issue.safe}`, issue.canMove && `truck moves: ${issue.canMove}`,
    issue.newEta && `new ETA ${issue.newEta}`, issue.charges && `charges: ${issue.charges}`].filter(Boolean).join('; ');
  return `📞 ${time} driver called (${issue.kind || 'issue'}${call?.urgent ? ', URGENT' : ''}): ${issue.details || call?.summary || ''}${facts ? ` (${facts})` : ''}`.trim();
}

// The load a caller offered on, across all customers. Drivers see Landstar's load number on the
// board (Daniel 2026-11-28), so that matches first; the customer's order # (an -ALT copy counts) too.
export function findOfferedLoad(loadId, customerOrdersMap) {
  const id = String(loadId || '').replace(/\D/g, '');
  if (!id) return null;
  const entries = Object.entries(customerOrdersMap || {});
  for (const [customer, loads] of entries) {
    const load = (loads || []).find(item => String(item?.landstarLoadId || '') === id);
    if (load) return { customer, load };
  }
  for (const [customer, loads] of entries) {
    const load = (loads || []).find(item => String(item?.id || '').replace(/-ALT[A-Z]+$/i, '').replace(/\D/g, '') === id);
    if (load) return { customer, load };
  }
  return null;
}

// A load drivers can still take on the Landstar board: it has a Landstar #, is not off the board,
// and is not booked or on hold (OPEN, ENT and OFFER all count).
export function isOnBoard(load) {
  const status = String(load?.status || '').toUpperCase();
  return Boolean(load?.landstarLoadId) && !load?.landstarOffBoardAt && !['BOOKED', 'ON HOLD', 'HOLD'].includes(status) && load?.tag !== 'HOLD';
}
