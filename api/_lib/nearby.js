// 📍 Where a city or ZIP is, for the assistant's "near" searches on the website (Daniel 2026-12-11:
// "Make my assistant find loads nearby the cities that I asked for"). The finder itself is shared with
// the TMS page (src/lib/locatePlace.js); here it reads the full zipcodes package.
// Used by api/assistant.js -> searchLoads(..., { locate }) in src/lib/assistantActions.js.
import zipcodes from 'zipcodes';
import { makeLocate } from '../../src/lib/locatePlace.js';

// -> [{ lat, lon }] for a city (every state when none is given), or for a ZIP.
export const locate = makeLocate(zipcodes);
