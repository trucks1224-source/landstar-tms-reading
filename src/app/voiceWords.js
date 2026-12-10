// 🎤 Voice that knows Daniel's words (Daniel 2026-12-09): the phone's or browser's speech typing
// turns his trade words into ordinary ones ("VAT" for DAT, "SMB" for SNB, "landslide" for Landstar,
// "loan" for load). What Talk hears is fixed here before it is sent; the assistant also gets the
// list (api/_lib/tmsAssistant.js) for anything that slips through. Tested in voiceWords.test.js.

const FIXES = [
  [/\bV\.?\s?A\.?\s?T\b/g, 'DAT'],
  [/\bD\s?A\s?T\b/gi, 'DAT'],
  [/\b(?:SMB|S\s?N\s?B|S\s?and\s?B|S\s?&\s?B|SNP)\b/gi, 'SNB'],
  [/\bA\s?N\s?P\b/g, 'ANP'],
  [/\bA\s?H\s?P\b/g, 'AHP'],
  [/\bland\s?slide\b/gi, 'Landstar'],
  [/\bland\s?star\b/gi, 'Landstar'],
  [/\bloans\b/gi, 'loads'],
  [/\bloan\b/gi, 'load'],
  [/\b(?:kool|cool)\s?m\b/gi, 'COOLM'],
  [/\bcoolmore\b/gi, 'Coolmore'],
  [/\bamery\b/gi, 'AMERI'],
  [/\bR\s?X\s?O\b/gi, 'RXO'],
  [/\bpara\s?mount\b/gi, 'Paramount'],
  [/\bflat\s?bed\b/gi, 'flatbed'],
  [/\bstep\s?deck\b/gi, 'step deck'],
  [/\bM\s?C\s?number\b/gi, 'MC number']
];

export function fixVoiceWords(text) {
  return FIXES.reduce((value, [pattern, word]) => value.replace(pattern, word), String(text || ''));
}

// A spoken answer to "Do it?" (Daniel 2026-12-10: he talks to the assistant, tapping is hard):
// 'yes', 'no', or '' when the words are a new request. Only short answers count: "yes and also
// post the Ocala load" is a new request.
const YES = /^(?:yes|yeah|yep|yup|ya|sure|ok|okay|go|go ahead|do it|do that|please do|confirm|correct|right|that's right|that is right|yes please|yes do it|ok do it|okay do it|go ahead and do it|sounds good|perfect)$/;
const NO = /^(?:no|nope|nah|cancel|stop|don't|do not|never mind|nevermind|no thanks|no thank you|don't do it|do not do it|wait)$/;
export function spokenAnswer(text) {
  const words = String(text || '').toLowerCase().replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!words || words.split(' ').length > 6) return '';
  if (YES.test(words)) return 'yes';
  if (NO.test(words)) return 'no';
  return '';
}

// For the assistant: what the speech typing gets wrong.
export const VOICE_GLOSSARY = 'Spoken words can come out wrong: VAT = DAT; SMB, S and B = SNB (agent Ivan); landslide = Landstar; loan = load; Kool M = COOLM (customer Coolmore Logistics); Amery = AMERI; Lowes is a list name (Ivan\'s Lowe\'s list) but "lows" or "lowes" can also mean loads; jack it up = raise the rate; "boost" before a load or lane = post ("boost the rate" = raise it).';
