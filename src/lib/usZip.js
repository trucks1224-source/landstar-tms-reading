// A US ZIP code that lost its leading zero gets it back. Excel lists give ZIP codes as numbers,
// which drops the zero of New England, New Jersey and Puerto Rico ZIP codes: "2766" for Norton,
// MA 02766 (Daniel 2026-12-10: RXO load 24940032 to Westboro, MA "1581" was posted three times
// with a guessed ZIP that Landstar rejected; 441 stops of his open loads had such ZIP codes, 64 of
// them posting with another ZIP of the same city). Four digits can only be a five-digit ZIP
// without its zero.
//   lookup(zip) -> { state } (the ZIP data): the zero is put back only when that ZIP is in the
//     load's state (any state when the load has none).
//   no lookup: only for the states whose ZIP codes start with 0.
// Anything else (five digits, ZIP+4, Canadian postal codes, text) comes back as it was, trimmed.
const ZERO_ZIP_STATES = new Set(['CT', 'MA', 'ME', 'NH', 'NJ', 'RI', 'VT', 'PR', 'VI']);

export function restoreZipZero(value, state = '', lookup = null) {
  const text = String(value ?? '').trim();
  // "2766", and "2766.0" as some sheets write numbers.
  const short = text.match(/^(\d{3,4})(?:\.0+)?$/);
  if (!short) return text;
  const padded = short[1].padStart(5, '0');
  const wanted = String(state || '').trim().toUpperCase();
  if (typeof lookup === 'function') {
    const place = lookup(padded);
    return place && (!wanted || String(place.state || '').toUpperCase() === wanted) ? padded : text;
  }
  const zeroState = short[1].length === 4 ? !wanted || ZERO_ZIP_STATES.has(wanted) : ['PR', 'VI'].includes(wanted);
  return zeroState ? padded : text;
}
