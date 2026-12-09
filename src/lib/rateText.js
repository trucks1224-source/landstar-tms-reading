// A rate box can get words in it from voice typing (Daniel 2026-12-09: "3200 alright that one" on an
// AMERI load exported as $0.00 and Landstar rejected it). The rate is the first number in the text.
//   cleanRateText('3200 alright that one') -> '3200'
//   cleanRateText('$3,200.50 ok')          -> '3200.50'
//   cleanRateText('no rate yet')           -> ''
export function cleanRateText(value) {
  const match = String(value ?? '').match(/(\d{1,3}(?:,\d{3})+|\d+)(\.\d{0,2})?/);
  return match ? `${match[1].replace(/,/g, '')}${match[2] || ''}` : '';
}

// Only text with letters is cleaned while typing, so a normal rate is typed exactly as before.
export const hasRateWords = value => /[a-z]/i.test(String(value ?? ''));

// The rate as a number (0 when there is none), for exports.
export const rateNumber = value => Number(cleanRateText(value)) || 0;
