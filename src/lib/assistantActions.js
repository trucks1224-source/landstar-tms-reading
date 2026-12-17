import { scheduledDelivery, deliveryDayFor, DEFAULT_HOURS } from '../app/datSchedule.js';
import { withAmeriSaturdayPickup } from '../app/laneRates.js';
// 🎤 Talk to the TMS (Daniel 2026-11-28): the loads the assistant may see, and what it may do. The
// assistant (api/assistant.js) only answers and suggests one action; the TMS does it, and anything
// that changes a load waits for Daniel's tap (needsConfirm). Texts only open the phone's Messages
// app with the words filled in, so Daniel still presses Send. Tested in assistantActions.test.js.

// Daniel 2026-11-30: "I want the assistant to be able to do everything I tell her to do: unpost,
// post, book load, remove loads; this is my main search". show_loads = search results (buttons);
// post_load = export to Landstar; unpost_load = take off Landstar, keep in the TMS; delete_load =
// cancel: off Landstar and out of the TMS; mark_booked = the real Book Load (assigns the truck on
// Landstar). The TMS runs post/unpost/delete/book itself (APP_ACTIONS), after Daniel's tap.
// copy_load (Daniel 2026-12-09: "Blytheville AR to Prince George VA, can you post one for every day next
// week"): copies of a load for other pickup days, posted on Landstar when he asks; after his tap.
// change_loads (Daniel 2026-12-09: "set every Blytheville to Dallas load to 2300", "take yesterday's
// COOLM loads off Landstar"): the same change on every load of a search, after his tap. Booked loads
// are never changed this way.
export const ACTION_TYPES = ['none', 'open_load', 'show_loads', 'set_rate', 'mark_booked', 'set_driver', 'add_note', 'text_driver', 'post_load', 'unpost_load', 'delete_load', 'copy_load', 'change_loads', 'create_load', 'send_offer'];
export const BULK_OPS = ['set_rate', 'post', 'unpost', 'delete'];
const CHANGES = new Set(['set_rate', 'set_driver', 'add_note']);
export const APP_ACTIONS = new Set(['send_offer', 'mark_booked', 'post_load', 'unpost_load', 'delete_load', 'copy_load', 'change_loads', 'create_load']);
export const needsConfirm = type => CHANGES.has(type) || APP_ACTIONS.has(type) || type === 'text_driver';

const lastDate = text => {
  const dates = [...String(text || '').matchAll(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/g)];
  if (!dates.length) return null;
  const [, month, day, year] = dates[dates.length - 1];
  return new Date(year.length === 2 ? 2000 + Number(year) : Number(year), Number(month) - 1, Number(day));
};

const postedState = load => {
  if (load.landstarRemoval) return `removal ${load.landstarRemoval.state || 'queued'}`;
  if (load.landstarOffBoardAt) return 'off the board';
  if (load.landstarLoadId) return 'on Landstar';
  if (load.landstarExportedAt) return 'exported';
  return 'not posted';
};

// The numbers a driver may give for a load: its Landstar # (on the board, or the one its truck was
// assigned on: a booked load has left the board but drivers still know it by that number) and its
// freight bill (Daniel 2026-12-10: "the one ending 77777" was not found once the load was booked).
export function landstarNumbers(load) {
  const numbers = [load?.landstarLoadId, load?.landstarAssignment?.landstarLoadId].map(value => String(value || '').replace(/\D/g, '')).filter(Boolean);
  const freightBill = String(load?.paramountTracking?.freightBill || load?.landstarFreightBill || '').replace(/\D/g, '');
  return { landstar: [...new Set(numbers)], freightBill };
}

// A copy the assistant made earlier ("Copied from <id> by the assistant" in its planning comment).
export const isAssistantCopy = load => /Copied from \S+ by the assistant/.test(String(load?.planningComment || ''));

function loadLine(customer, load) {
  const status = String(load.status || '').toUpperCase();
  const { landstar, freightBill } = landstarNumbers(load);
  return [
    `customer=${customer}`, `id=${load.id}`, landstar.length ? `landstar=${landstar.join('/')}` : '', freightBill ? `freightbill=${freightBill}` : '',
    `status=${status || 'OPEN'}`, `posting=${postedState(load)}`, `lane=${load.origCity || ''}, ${load.origSt || ''} -> ${load.destCity || ''}, ${load.destSt || ''}`,
    `pickup=${load.pickupTime || ''}`, `delivery=${load.deliveryTime || ''}`, `equipment=${load.eCode || ''}`,
    load.rateInput ? `rate=${load.rateInput}` : '', load.driver ? `driver=${load.driver}` : '', load.truck ? `truck=${load.truck}` : '',
    load.trackingStage ? `tracking=${load.trackingStage}` : '',
    isAssistantCopy(load) ? 'copy=assistant' : ''
  ].filter(Boolean).join(' | ');
}

// Current loads: open loads with pickup from 3 days ago on, and booked loads delivering from 14
// days ago on.
function currentLoads(customerOrdersMap, now) {
  const out = [];
  for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
    for (const load of loads || []) {
      if (!load?.id) continue;
      const status = String(load.status || '').toUpperCase();
      const last = lastDate(status === 'BOOKED' ? load.deliveryTime || load.pickupTime : load.pickupTime);
      const ageDays = last ? (now - last) / 86400000 : 0;
      if (ageDays > (status === 'BOOKED' ? 14 : 3)) continue;
      out.push({ customer, load });
    }
  }
  return out;
}

// One line per load the assistant may talk about. No phone numbers or emails.
export function compactLoads(customerOrdersMap, now = new Date(), limit = 400) {
  return currentLoads(customerOrdersMap, now).slice(0, limit).map(({ customer, load }) => loadLine(customer, load));
}

export const STATES = { alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', connecticut: 'CT', delaware: 'DE', florida: 'FL', georgia: 'GA',
  idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA', kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD', massachusetts: 'MA', michigan: 'MI',
  minnesota: 'MN', mississippi: 'MS', missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM',
  'new york': 'NY', 'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA', 'rhode island': 'RI',
  'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT', vermont: 'VT', virginia: 'VA', washington: 'WA', 'west virginia': 'WV',
  wisconsin: 'WI', wyoming: 'WY' };
const STOP_WORDS = new Set(['the', 'and', 'for', 'from', 'with', 'load', 'loads', 'what', 'whats', 'show', 'find', 'any', 'all', 'going', 'open', 'booked', 'mark', 'put',
  'that', 'this', 'are', 'was', 'have', 'has', 'can', 'you', 'please', 'off', 'landstar', 'post', 'unpost', 'remove', 'delete', 'cancel', 'book', 'driver', 'truck',
  'rate', 'today', 'tomorrow', 'my', 'me', 'out', 'into', 'there', 'where', 'who', 'how', 'many', 'much', 'some', 'it', 'its', 'covered', 'note', 'add']);

// Little words that are never a driver's name.
const SMALL_WORDS = new Set(['is', 'on', 'to', 'in', 'of', 'at', 'it', 'my', 'me', 'do', 'we', 'or', 'an', 'as', 'be', 'by', 'go', 'he', 'if', 'no', 'so', 'up', 'us', 'am']);

// Numbers the way they are said (Daniel 2026-12-10, "it says the loads are not there"):
//   long:  every number of 4+ digits, and groups said with a pause joined together
//          ("193 877 777" = 193877777), when together they make 6 to 12 digits;
//   short: a 1-3 digit load number said right after "load", "order" or "#" ("load 45").
//   trucks: a truck number of any length said right after "truck" ("truck 520", "truck 132 36").
// A date ("12/11/2026") is not a number.
export function spokenNumbers(text) {
  const value = String(text || '').toLowerCase().replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, ' ');
  const long = new Set([...value.matchAll(/\d{4,}/g)].map(match => match[0]));
  for (const match of value.matchAll(/\d+(?:[\s,.-]+\d+)+/g)) {
    const joined = match[0].replace(/\D/g, '');
    if (joined.length >= 6 && joined.length <= 12) long.add(joined);
  }
  const short = new Set([...value.matchAll(/(?:\bload|\border|(?<!\btruck\s)(?<!\bunit\s)\bnumber|#)\s*(?:number|no\.?|#)?\s*(\d{1,3})(?![\s,.-]*\d)/g)].map(match => match[1]));
  const trucks = new Set([...value.matchAll(/\b(?:truck|unit|tractor)\s*(?:number|no\.?|#)?\s*(\d+(?:[\s-]+\d+)*)/g)]
    .map(match => match[1].replace(/\D/g, '')).filter(number => number.length <= 8));
  return { long: [...long], short: [...short], trucks: [...trucks] };
}

// City names the same way on both sides: "Saint James" = "ST JAMES", "Fort Worth" = "FT WORTH".
export const cityKey = value => String(value || '').toLowerCase().replace(/\bsaint\b/g, 'st').replace(/\bfort\b/g, 'ft')
  .replace(/\bmount\b/g, 'mt').replace(/[^a-z0-9]+/g, ' ').trim();

// Roughly how a city name sounds, for names heard wrong: "blightville" and "Blytheville", "okala"
// and "Ocala" give the same key.
const soundKeys = new Map();
export function soundKey(value) {
  const name = cityKey(value).replace(/[^a-z]/g, '');
  if (soundKeys.has(name)) return soundKeys.get(name);
  const text = name.replace(/ph/g, 'f').replace(/gh/g, '').replace(/ck/g, 'k').replace(/c(?=[eiy])/g, 's').replace(/[cq]/g, 'k')
    .replace(/x/g, 'ks').replace(/z/g, 's').replace(/th/g, 't').replace(/y/g, 'i');
  const key = text ? (text[0] + text.slice(1).replace(/[aeiouhw]/g, '')).replace(/(.)\1+/g, '$1') : '';
  if (soundKeys.size > 20000) soundKeys.clear();
  soundKeys.set(name, key);
  return key;
}

// How many letters differ between two words (insert, drop or change one letter = 1).
export function letterDistance(a, b) {
  const left = String(a || '');
  const right = String(b || '');
  if (Math.abs(left.length - right.length) > 3) return 99;
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= right.length; j += 1) {
      row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1));
    }
    previous = row;
  }
  return previous[right.length];
}

// A said city name against a real one: sounds the same, or one letter off (two for long names).
export function soundsLikeCity(said, city) {
  const a = cityKey(said).replace(/[^a-z]/g, '');
  const b = cityKey(city).replace(/[^a-z]/g, '');
  if (a.length < 4 || b.length < 4) return false;
  if (soundKey(a) === soundKey(b)) return true;
  return letterDistance(a, b) <= (Math.min(a.length, b.length) >= 9 ? 2 : 1);
}

// Account names as they are said (Daniel 2026-12-10: "open CH Robinson loads" found nothing, the
// account is "CH 593772- ATZ H"). An account's words: "R X O 2429200 - VAN" = r, x, o, 2429200, van
// and rxo (letters said one by one, joined).
export function accountWords(name) {
  const words = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  const joined = [];
  let run = '';
  for (const word of [...words, '']) {
    if (word.length === 1 && /[a-z]/.test(word)) run += word;
    else { if (run.length > 1) joined.push(run); run = ''; }
  }
  return [...words, ...joined];
}
// A said word fits an account word when it is the word, or the long form of it ("Coolmore" = COOLM,
// "Paramount" = Para, "Americo" = AMERI, "hazmat" = Haz, "flatbed" = FLAT), or the start of it ("panel").
const accountWordFits = (said, word) => said === word
  || (/^[a-z]{3,}$/.test(word) && said.length > word.length && said.startsWith(word))
  || (said.length >= 4 && word.length > said.length && word.startsWith(said));
// The accounts meant by what was said. Words that fit no account at all ("Robinson", "list",
// "logistics") are left out; the others must all fit. Nothing said = null (every account).
export function accountsNamed(said, accountNames) {
  // RXO's "big list" is the R X O VAN account.
  const wanted = accountWords(String(said || '').replace(/\bbig\s+list\b/gi, 'rxo van'));
  if (!wanted.length) return null;
  const names = [...accountNames].map(name => ({ name, words: accountWords(name) }));
  const fits = (word, account) => account.words.some(have => accountWordFits(word, have));
  const known = wanted.filter(word => names.some(account => fits(word, account)));
  if (!known.length) return new Set();
  return new Set(names.filter(account => known.every(word => fits(word, account))).map(account => account.name));
}

// The account a new load goes in (Daniel 2026-12-14: "COOLM and post that 2700" failed with 'no customer
// named "COOLM 2698845"' because the account is split into VAN / FLAT / REEFER / HAZ sections; it took him
// five tries). The exact name; or the only account the words fit; or, of several sections, the one for
// the load's equipment. -> { account } or { account: '', choices: [names] }.
const SECTION_WORDS = { van: ['van'], flatbed: ['flat', 'flatbed'], reefer: ['reefer'], hazmat: ['haz', 'hazmat', 'h'] };
export function equipmentSection(equipment) {
  const said = String(equipment || '').toLowerCase();
  if (/haz/.test(said)) return 'hazmat';
  if (/reefer|refrigerat|\bref\b/.test(said)) return 'reefer';
  if (/flat|step|deck|conestoga/.test(said)) return 'flatbed';
  return 'van';
}
export function accountForNewLoad(said, accountNames, equipment = '') {
  const names = [...(accountNames || [])];
  const text = String(said || '').trim();
  const exact = names.find(name => name === text) || names.find(name => name.toLowerCase() === text.toLowerCase());
  if (exact) return { account: exact, choices: [] };
  const fits = [...(accountsNamed(text, names) || [])];
  if (fits.length === 1) return { account: fits[0], choices: [] };
  if (!fits.length) return { account: '', choices: [] };
  const section = equipmentSection(equipment);
  const sectionOf = name => {
    const words = accountWords(name);
    return Object.keys(SECTION_WORDS).find(key => SECTION_WORDS[key].some(word => words.includes(word))) || '';
  };
  const inSection = fits.filter(name => sectionOf(name) === section);
  if (inSection.length === 1) return { account: inSection[0], choices: [] };
  // A van load and no VAN section: the plain account (no section word) when there is exactly one.
  const plain = fits.filter(name => !sectionOf(name));
  if (section === 'van' && !inSection.length && plain.length === 1) return { account: plain[0], choices: [] };
  return { account: '', choices: (inSection.length ? inSection : fits).slice(0, 6) };
}

// Daniel 2026-11-30 ("this is my main search"): the assistant can only read a few hundred lines,
// and the TMS has thousands of loads. The loads matching what was said (load / Landstar #,
// cities, states, driver, truck, customer) go first; then other current loads up to the limit.
// totals: open / booked / offer counts per customer, so "how many" questions are right.
// earlier: the last few messages. Their words count much less than the question's (Daniel 2026-12-10:
// after "Lebanon TN to San Antonio TX", "post my Blytheville to Grapeland every day next week" got 80
// San Antonio lines and no Blytheville one, and the assistant said there was no such load).
export function relevantLoads(customerOrdersMap, question, now = new Date(), limit = 400, earlier = '') {
  const current = currentLoads(customerOrdersMap, now);
  const text = `${question || ''} ${earlier || ''}`;
  const words = String(text || '').toLowerCase();
  const questionWords = new Set(String(question || '').toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean));
  const { long: numbers, short: shortIds, trucks: truckNumbers } = spokenNumbers(words);
  // Order ids with letters, typed or said in one piece ("1214HER1", "45-ALTA", "debbie").
  const idWords = new Set(String(text || '').toUpperCase().split(/[\s,;:!?()"']+/).map(word => word.replace(/^[#.]+|[.]+$/g, '')).filter(word => word.length >= 3));
  // Driver names are compared with every word said, also the ones skipped as command words (a driver
  // named Mark: "mark" is skipped because of "mark it booked").
  const nameWords = new Set(words.replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(word => word.length >= 2 && !SMALL_WORDS.has(word)));
  const stateCodes = new Set([
    ...Object.entries(STATES).filter(([name]) => new RegExp(`\\b${name}\\b`).test(words)).map(([, code]) => code),
    ...[...String(text || '').matchAll(/\b([A-Z]{2})\b/g)].map(match => match[1]).filter(code => Object.values(STATES).includes(code))
  ]);
  const terms = [...new Set(words.replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(word => word.length >= 3 && !STOP_WORDS.has(word)))];
  // A city that was heard wrong still brings its loads to the top: words of 5+ letters that are no
  // city or state name as said are also compared by sound.
  const stateNames = new Set(Object.keys(STATES).flatMap(name => name.split(' ')));
  const soundTerms = terms.filter(term => term.length >= 5 && !stateNames.has(term));
  const accountHits = new Map();
  const accountScore = customer => {
    if (!accountHits.has(customer)) {
      const have = accountWords(customer);
      accountHits.set(customer, terms.filter(term => have.some(word => accountWordFits(term, word))).length * 4);
    }
    return accountHits.get(customer);
  };
  const scored = current.map(item => {
    const { customer, load } = item;
    let score = accountScore(customer);
    const known = landstarNumbers(load);
    const orderDigits = String(load.id || '').replace(/\D/g, '');
    const ids = [orderDigits, ...known.landstar, known.freightBill].filter(Boolean);
    // The whole number first; then a number ending with what was said ("the one ending 7777"); then one
    // that only holds it (5+ digits: four digits are too often a rate or a time; four digits still
    // count at the start of an order number, "1214" for 1214HER1).
    let numberScore = 0;
    for (const number of numbers) {
      for (const id of ids) {
        if (id === number) numberScore = Math.max(numberScore, 200);
        else if (id.endsWith(number)) numberScore = Math.max(numberScore, 150);
        else if (number.length >= 5 ? id.includes(number) : id === orderDigits && id.startsWith(number)) numberScore = Math.max(numberScore, 100);
      }
    }
    score += numberScore;
    // An order id with letters, said or typed whole.
    const idText = String(load.id || '').trim().toUpperCase();
    if (idText.length >= 3 && /[A-Z]/.test(idText) && idWords.has(idText)) score += 200;
    const truck = String(load.truck || '').replace(/\D/g, '');
    if (truck && (numbers.includes(truck) || truckNumbers.includes(truck))) score += 60;
    // "load 45": a short load number, matched whole.
    if (shortIds.length && shortIds.includes(String(load.id || '').trim())) score += 100;
    const orig = String(load.origCity || '').toLowerCase();
    const dest = String(load.destCity || '').toLowerCase();
    const driverWords = String(load.driver || '').toLowerCase().split(/[^a-z]+/).filter(word => word.length >= 2);
    if (driverWords.some(word => nameWords.has(word))) score += 20;
    // A name heard wrong ("Lazarick" for LAZERICK).
    else if (driverWords.length && soundTerms.some(term => driverWords.some(word => soundsLikeCity(term, word)))) score += 12;
    // Both ends of the lane named in the question itself: that lane first.
    let origNow = false;
    let destNow = false;
    for (const term of terms) {
      const weight = questionWords.has(term) ? 1 : 0.25;
      const origHit = orig && (orig === term || orig.split(/\s+/).includes(term));
      const destHit = dest && (dest === term || dest.split(/\s+/).includes(term));
      if (origHit) score += 10 * weight;
      if (destHit) score += 10 * weight;
      let origSound = false;
      let destSound = false;
      if (!origHit && !destHit && soundTerms.includes(term)) {
        origSound = Boolean(orig && soundsLikeCity(term, orig));
        destSound = Boolean(dest && soundsLikeCity(term, dest));
        if (origSound) score += 8 * weight;
        if (destSound) score += 8 * weight;
      }
      if (weight === 1 && (origHit || origSound)) origNow = true;
      if (weight === 1 && (destHit || destSound)) destNow = true;
    }
    if (origNow && destNow) score += 60;
    if (stateCodes.has(String(load.origSt || '').toUpperCase())) score += 3;
    if (stateCodes.has(String(load.destSt || '').toUpperCase())) score += 3;
    return { ...item, score };
  });
  const matched = scored.filter(item => item.score > 0).sort((a, b) => b.score - a.score);
  const rest = scored.filter(item => item.score === 0);
  const picked = [...matched, ...rest].slice(0, limit);
  const totals = {};
  for (const { customer, load } of current) {
    const status = String(load.status || 'OPEN').toUpperCase();
    totals[customer] = totals[customer] || {};
    totals[customer][status] = (totals[customer][status] || 0) + 1;
  }
  // Places for the states that were said (Daniel 2026-12-10: speech typing wrote "boost my livelihood
  // Arkansas to gravel Texas" for "post my Blytheville, Arkansas to Grapeland, Texas", and the assistant
  // only searched Arkansas to Texas). With the real lanes between those states in front of it, with a
  // load to act on for each, the assistant picks the lane that sounds like what was said. One state
  // said: the cities of that state.
  const places = [];
  if (stateCodes.size) {
    const title = value => String(value || '').toLowerCase().replace(/\b[a-z]/g, letter => letter.toUpperCase());
    const lanes = new Map();
    const cities = new Map();
    for (const { customer, load } of current) {
      const from = String(load.origSt || '').toUpperCase().trim();
      const to = String(load.destSt || '').toUpperCase().trim();
      if (stateCodes.has(from) && load.origCity) cities.set(title(load.origCity) + ', ' + from, (cities.get(title(load.origCity) + ', ' + from) || 0) + 1);
      if (stateCodes.has(to) && load.destCity) cities.set(title(load.destCity) + ', ' + to, (cities.get(title(load.destCity) + ', ' + to) || 0) + 1);
      if (stateCodes.size < 2 || from === to || !stateCodes.has(from) || !stateCodes.has(to)) continue;
      const lane = title(load.origCity) + ', ' + from + ' -> ' + title(load.destCity) + ', ' + to;
      const info = lanes.get(lane) || { count: 0, first: null, day: Infinity };
      info.count += 1;
      // A load to act on: open, not an assistant copy, the soonest pickup.
      const day = pickupDays(load)?.[0] ?? Infinity;
      if (String(load.status || 'OPEN').toUpperCase() === 'OPEN' && !isAssistantCopy(load) && (!info.first || day < info.day)) {
        info.first = { customer, id: load.id };
        info.day = day;
      }
      lanes.set(lane, info);
    }
    if (lanes.size) {
      places.push('Lanes between the states said (loads; a load to act on): ' + [...lanes.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 60)
        .map(([lane, info]) => lane + ' (' + info.count + (info.first ? '; customer=' + info.first.customer + ' id=' + info.first.id : '') + ')').join(' | '));
    } else if (cities.size) {
      places.push('Cities in the states said: ' + [...cities.entries()].sort((a, b) => b[1] - a[1]).slice(0, 150).map(([name]) => name).join('; '));
    }
  }
  return {
    places,
    lines: picked.map(({ customer, load }) => loadLine(customer, load)),
    matched: matched.length,
    total: current.length,
    totals: Object.entries(totals).map(([customer, counts]) => `${customer}: ${Object.entries(counts).map(([status, count]) => `${count} ${status}`).join(', ')}`)
  };
}

// Exact search (audit 2026-11-30: reading a few hundred load lines, the AI miscounted: "38" open
// loads to Texas tomorrow when there were 72, and called non-hazmat loads hazmat). The AI now only
// turns the question into these filters; the TMS applies them to every current load, so the count
// and the list are always right. Empty filter = no limit.
export const SEARCH_STATUSES = ['OPEN', 'BOOKED', 'OFFER', 'ENT', 'ON HOLD'];
export const SEARCH_EQUIPMENT = ['', 'van', 'reefer', 'flatbed', 'hazmat', 'power only'];
const equipmentTokens = load => String(load?.eCode || '').toUpperCase().split(/[,:\s]+/).filter(Boolean);
export function isHazmatLoadForSearch(load) {
  return ['VZ', 'RZ', 'FV'].some(code => equipmentTokens(load).includes(code)) || String(load?.hazmat ?? '').toLowerCase() === 'true';
}
function hasEquipment(load, kind) {
  const tokens = equipmentTokens(load);
  const text = tokens.join(' ');
  if (kind === 'hazmat') return isHazmatLoadForSearch(load);
  if (kind === 'reefer') return tokens.some(code => ['R', 'RZ', 'RE', 'VR'].includes(code));
  if (kind === 'flatbed') return tokens.some(code => ['F', 'SD', 'FLCS', 'FV', 'FH'].includes(code));
  if (kind === 'van') return tokens.some(code => ['V', 'VZ', 'VE', 'VR', 'VAN', 'VT'].includes(code));
  if (kind === 'power only') return /POWER/.test(text);
  return true;
}
const dayNumber = (month, day, year) => Date.UTC(year.length === 2 ? 2000 + Number(year) : Number(year), Number(month) - 1, Number(day)) / 86400000;
// The pickup window as day numbers [first, last].
function pickupDays(load) {
  const dates = [...String(load?.pickupTime || '').matchAll(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/g)];
  if (!dates.length) return null;
  const first = dayNumber(dates[0][1], dates[0][2], dates[0][3]);
  const last = dayNumber(dates[dates.length - 1][1], dates[dates.length - 1][2], dates[dates.length - 1][3]);
  return [Math.min(first, last), Math.max(first, last)];
}
const rateOf = load => Number(String(load?.rateInput || '').replace(/[$,]/g, '').match(/^\s*(\d+(?:\.\d+)?)/)?.[1]) || 0;
const cityMatch = (city, wanted) => !wanted.length || wanted.some(name => { const key = cityKey(name); return Boolean(key) && cityKey(city).includes(key); });
const stateMatch = (state, wanted) => !wanted.length || wanted.map(code => String(code).toUpperCase().trim()).includes(String(state || '').toUpperCase().trim());

// search: { statuses, originStates, destStates, originCities, destCities, pickupDates ("12/01/2026"),
// equipment, customer (part of the account name), posted ("posted" / "not posted"), minRate,
// maxRate, driver, sort ("rate_high" / "rate_low" / "pickup_soon") } -> { results: [{customer, load}], count }
// 📍 Near a city (Daniel 2026-12-11: "find loads nearby the cities that I asked for"): straight-line
// miles between two points.
export function milesBetween(a, b) {
  const rad = value => (value * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(h));
}
// When no load is in the city itself, the search looks this far around it.
// 150 since 12/16 (Daniel: "Do 150 radius"; it was 75).
export const NEARBY_MILES = 150;

// locate (server only, api/_lib/nearby.js): ({ city, state, zip }) -> [{ lat, lon }]. With it,
// search.radiusMiles finds loads within that many miles of the named cities; and a city search that
// finds nothing looks NEARBY_MILES around it (nearby: what was used, for the reply).
export function searchLoads(customerOrdersMap, search = {}, now = new Date(), { locate = null } = {}) {
  const list = value => (Array.isArray(value) ? value.filter(item => String(item ?? '').trim()) : []);
  const statuses = list(search.statuses).map(status => String(status).toUpperCase());
  const days = list(search.pickupDates).map(text => String(text).match(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/)).filter(Boolean)
    .map(match => dayNumber(match[1], match[2], match[3]));
  // null = every account
  const accounts = accountsNamed(search.customer, Object.keys(customerOrdersMap || {}));
  const minRate = Number(String(search.minRate || '').replace(/[^\d.]/g, '')) || 0;
  const maxRate = Number(String(search.maxRate || '').replace(/[^\d.]/g, '')) || 0;
  const driver = String(search.driver || '').toLowerCase().trim();
  const current = currentLoads(customerOrdersMap, now);
  const run = (originCities, destCities) => current.filter(({ customer: account, load }) => {
    const status = String(load.status || 'OPEN').toUpperCase();
    if (statuses.length && !statuses.includes(status)) return false;
    if (!stateMatch(load.origSt, list(search.originStates)) || !stateMatch(load.destSt, list(search.destStates))) return false;
    if (!cityMatch(load.origCity, originCities) || !cityMatch(load.destCity, destCities)) return false;
    if (days.length) {
      const window = pickupDays(load);
      if (!window || !days.some(day => day >= window[0] && day <= window[1])) return false;
    }
    if (search.equipment && !hasEquipment(load, search.equipment)) return false;
    if (accounts && !accounts.has(account)) return false;
    if (search.posted === 'posted' && !(load.landstarLoadId && !load.landstarOffBoardAt && !load.landstarRemoval)) return false;
    if (search.posted === 'not posted' && load.landstarLoadId && !load.landstarOffBoardAt && !load.landstarRemoval) return false;
    const rate = rateOf(load);
    if (minRate && rate < minRate) return false;
    if (maxRate && (!rate || rate > maxRate)) return false;
    if (driver && !String(load.driver || '').toLowerCase().includes(driver) && String(load.truck || '') !== driver) return false;
    return true;
  });
  let results = run(list(search.originCities), list(search.destCities));
  // Nothing found and a city was named: it may have been heard wrong ("blightville"). The search runs
  // again with the real city names that sound like it; cityFix says which ones (for the reply).
  const cityFix = [];
  if (!results.length && (list(search.originCities).length || list(search.destCities).length)) {
    const real = field => [...new Set(current.map(({ load }) => String(load[field] || '').trim()).filter(Boolean).map(name => name.toUpperCase()))];
    const closest = (wanted, names) => wanted.map(said => {
      if (names.some(name => cityKey(name).includes(cityKey(said)))) return { said, used: [said], exact: true };
      const used = names.filter(name => soundsLikeCity(said, name)).slice(0, 4);
      return { said, used, exact: false };
    });
    const origins = closest(list(search.originCities), real('origCity'));
    const dests = closest(list(search.destCities), real('destCity'));
    const changed = [...origins, ...dests].filter(item => !item.exact && item.used.length);
    if (changed.length) {
      results = run(origins.flatMap(item => (item.used.length ? item.used : [item.said])), dests.flatMap(item => (item.used.length ? item.used : [item.said])));
      if (results.length) cityFix.push(...changed.map(({ said, used }) => ({ said, used: used.map(name => name.toLowerCase().replace(/\b\w/g, letter => letter.toUpperCase())) })));
    }
  }
  // Nearby: the loads within the miles asked for ("near Dallas", "within 50 miles of Memphis"), or within
  // NEARBY_MILES when the cities themselves have none.
  const asked = Number(String(search.radiusMiles || '').replace(/[^\d.]/g, '')) || 0;
  const nearby = [];
  const named = list(search.originCities).length || list(search.destCities).length;
  if (locate && named && (asked > 0 || !results.length)) {
    const radius = Math.min(asked > 0 ? asked : NEARBY_MILES, 500);
    const centers = (cities, states) => cities.flatMap(city => {
      const inState = states.length ? states.flatMap(state => locate({ city, state })) : [];
      return inState.length ? inState : locate({ city });
    });
    const originCenters = centers(list(search.originCities), list(search.originStates));
    const destCenters = centers(list(search.destCities), list(search.destStates));
    const pointCache = new Map();
    const pointOf = (city, state, zip) => {
      const key = `${zip}|${city}|${state}`;
      if (!pointCache.has(key)) pointCache.set(key, (locate({ zip }) || [])[0] || (locate({ city, state }) || [])[0] || null);
      return pointCache.get(key);
    };
    const closest = (centersList, point) => (point ? Math.min(...centersList.map(center => milesBetween(center, point))) : Infinity);
    const wide = { ...search, originCities: [], destCities: [], originStates: originCenters.length ? [] : search.originStates, destStates: destCenters.length ? [] : search.destStates };
    const candidates = searchLoads(customerOrdersMap, { ...wide, sort: '' }, now).results;
    const within = [];
    for (const item of candidates) {
      const { load } = item;
      const fromMiles = originCenters.length ? closest(originCenters, pointOf(load.origCity, load.origSt, load.origZip)) : 0;
      if (fromMiles > radius) continue;
      const toMiles = destCenters.length ? closest(destCenters, pointOf(load.destCity, load.destSt, load.destZip)) : 0;
      if (toMiles > radius) continue;
      within.push({ ...item, miles: Math.round(fromMiles + toMiles) });
    }
    if ((originCenters.length || destCenters.length) && within.length) {
      within.sort((a, b) => a.miles - b.miles);
      results = within.map(({ miles, ...item }) => item);
      nearby.push({ miles: radius, asked: asked > 0, cities: [...list(search.originCities), ...list(search.destCities)] });
    }
  }
  if (search.sort === 'rate_high') results.sort((a, b) => rateOf(b.load) - rateOf(a.load));
  else if (search.sort === 'rate_low') results.sort((a, b) => rateOf(a.load) - rateOf(b.load));
  else if (search.sort === 'pickup_soon') results.sort((a, b) => (pickupDays(a.load)?.[0] ?? Infinity) - (pickupDays(b.load)?.[0] ?? Infinity));
  return { results, count: results.length, ...(cityFix.length ? { cityFix } : {}), ...(nearby.length ? { nearby: nearby[0] } : {}) };
}

// show_loads / change_loads: the TMS runs the AI's search on every current load (audit 2026-11-30: the
// AI's own counts were wrong), puts the real number in the reply and returns the loads, best first.
// Runs on the website (api/assistant.js) or, since 2026-12-11, in the TMS page itself, which already
// has every load (AssistantPanel.jsx: the website no longer reads 12,000 loads for each question).
export const MAX_RESULTS = 100;
export function withSearchResults(answer, orders, now = new Date(), { locate = null } = {}) {
  // change_loads (12/09) finds its loads the same way; the TMS asks before changing them.
  if (!['show_loads', 'change_loads'].includes(answer?.action?.type)) {
    const { search, ...rest } = answer || {};
    return { ...rest, reply: String(rest.reply || '').replace(/\{count\}/g, '').trim() };
  }
  const { results, count, cityFix = [], nearby = null } = searchLoads(orders, answer.search || {}, now, { locate });
  const shown = results.slice(0, MAX_RESULTS);
  const number = String(count);
  let reply = String(answer.reply || '');
  reply = reply.includes('{count}') ? reply.replace(/\{count\}/g, number) : `${number} load${count === 1 ? '' : 's'} found. ${reply}`;
  // A city that was heard wrong ("blightville"): say which city the search used instead.
  if (nearby) reply = `${reply.trim()} (${nearby.asked ? '' : `None in ${nearby.cities.join(' or ')} itself, so `}within about ${nearby.miles} miles${nearby.asked ? ` of ${nearby.cities.join(' / ')}` : ''}, closest first.)`;
  if (cityFix.length) reply = `${reply.trim()} ${cityFix.map(fix => `(Nothing for "${fix.said}", so I searched ${fix.used.join(' and ')}.)`).join(' ')}`;
  if (count > MAX_RESULTS) reply = `${reply.trim()} Showing the first ${MAX_RESULTS}.`;
  const { search, ...rest } = answer;
  return {
    ...rest,
    reply: reply.trim(),
    action: {
      ...answer.action,
      loadIds: shown.map(({ load }) => String(load.id)),
      results: shown.map(({ customer, load }) => ({ customer, loadId: String(load.id) })),
      count
    }
  };
}

// The load an action points at: customer + id, or a Landstar # / order # anywhere.
// Review 2026-11-30: the exact id wins ("12345-ALTA" is another pickup day of 12345, a different
// load); digits-only matching is used only when it finds exactly one load; a named customer is
// searched alone (another account can have the same RXO order number).
export function findActionLoad(customerOrdersMap, action) {
  const raw = String(action?.loadId || '').trim();
  const id = raw.replace(/\D/g, '');
  if (!raw) return null;
  const named = action?.customer && customerOrdersMap?.[action.customer];
  const accounts = named ? [[action.customer, customerOrdersMap[action.customer]]] : Object.entries(customerOrdersMap || {});
  const all = accounts.flatMap(([customer, loads]) => (loads || []).filter(Boolean).map(load => ({ customer, load })));
  const sameId = all.find(({ load }) => String(load.id) === raw);
  if (sameId) return sameId;
  // An order id with letters, in any case ("1214her1", "debbie"): ids without digits were never found.
  if (/[a-z]/i.test(raw)) {
    const lettered = all.find(({ load }) => String(load.id || '').trim().toUpperCase() === raw.toUpperCase());
    if (lettered) return lettered;
  }
  if (!id) return null;
  // Two loads can carry one Landstar # (the same lane and day): the one still on the board first.
  const live = list => list.find(({ load }) => !load.landstarOffBoardAt && String(load.status || '').toUpperCase() !== 'ENT') || list[0] || null;
  const posted = all.filter(({ load }) => String(load.landstarLoadId || '') === id);
  if (posted.length) return live(posted);
  // ...or the Landstar # its truck was assigned on, or its freight bill (a booked load).
  const assigned = all.filter(({ load }) => landstarNumbers(load).landstar.includes(id));
  if (assigned.length) return live(assigned);
  const billed = all.find(({ load }) => landstarNumbers(load).freightBill === id);
  if (billed) return billed;
  const loose = all.filter(({ load }) => String(load.id || '').replace(/\D/g, '') === id);
  // Several copies (other pickup days): the plain load number itself.
  const plain = loose.length === 1 ? loose[0] : loose.find(({ load }) => String(load.id) === id) || null;
  if (plain || id.length < 4) return plain;
  // Only the last digits were said ("the one ending 7777", Daniel 2026-12-10). Drivers say Landstar
  // numbers, so those are looked at first: the load whose Landstar # ends with the digits, when one
  // number does. Then the order numbers, when exactly one ends with them.
  const ending = number => number.length > id.length && number.endsWith(id);
  const landstarTails = all.filter(({ load }) => landstarNumbers(load).landstar.some(ending));
  const numbers = new Set(landstarTails.flatMap(({ load }) => landstarNumbers(load).landstar.filter(ending)));
  if (numbers.size === 1) return live(landstarTails);
  if (numbers.size > 1) return null;
  const orderTails = all.filter(({ load }) => ending(String(load.id || '').replace(/\D/g, '')));
  return orderTails.length === 1 ? orderTails[0] : null;
}

const money = value => String(value ?? '').replace(/[^\d.]/g, '');

// What Daniel sees on the confirm card.
export function describeAction(action, found) {
  const which = found ? `load ${found.load.id} (${found.load.origCity || ''} → ${found.load.destCity || ''})` : `load ${action?.loadId}`;
  switch (action?.type) {
    case 'open_load': return `Open ${which}`;
    case 'set_rate': return `Set the rate on ${which} to $${money(action.rate)}`;
    case 'mark_booked': return `Book ${which}${action.driver ? ` with ${action.driver}` : ''}${action.truck ? `, truck ${action.truck}` : ''}${money(action.rate) ? ` at $${money(action.rate)}` : ''}`;
    case 'set_driver': return `Put ${action.driver || 'the driver'}${action.truck ? ` (truck ${action.truck})` : ''} on ${which}`;
    case 'add_note': return `Add a note to ${which}: "${action.note}"`;
    case 'post_load': return `Post ${which} on Landstar`;
    case 'unpost_load': return `Take ${which} off Landstar (it stays in the TMS)`;
    // 💬 (12/11 "let my assistant put in offers for me"): the driver's rate; the TMS adds the margin.
    case 'send_offer': return `Send an offer on ${which}${money(action.rate) ? ` for the driver's $${money(action.rate)} plus your margin` : ' at the posted rate plus your margin'}${action.driver ? ` (${action.driver}${action.truck ? `, truck ${action.truck}` : ''})` : ''}`;
    case 'delete_load': return `Cancel ${which}: take it off Landstar and delete it from the TMS`;
    case 'text_driver': return `Open a text to ${found?.load?.driver || 'the driver'} on ${which}: "${action.note}"`;
    case 'create_load': {
      const load = action.newLoad || {};
      const dates = (action.dates || []).filter(Boolean);
      const after = /^\d{1,2}$/.test(String(action.deliveryDays ?? '').trim()) ? Number(action.deliveryDays) : 1;
      const delivering = after === 0 ? ', delivering the same day' : after === 1 ? ', delivering the next day' : `, delivering ${after} days later`;
      const lane = `${load.origCity || '?'}, ${load.origSt || '?'} → ${load.destCity || '?'}, ${load.destSt || '?'}`;
      return `Create ${dates.length} new load${dates.length === 1 ? '' : 's'} in ${action.customer || '?'}: ${lane}, ${load.equipment || 'van'}${money(action.rate) ? ` at $${money(action.rate)}` : ', no rate'}, pickup ${dates.map(shortDay).join(', ')}${delivering}${action.post ? ', and post them on Landstar' : ''}`;
    }
    case 'copy_load': {
      const dates = (action.dates || []).filter(Boolean);
      const after = /^\d{1,2}$/.test(String(action.deliveryDays ?? '').trim()) ? Number(action.deliveryDays) : null;
      const delivering = after === null ? '' : after === 0 ? ', delivering the same day' : after === 1 ? ', delivering the next day' : `, delivering ${after} days later`;
      return `Copy ${which} to ${dates.length} pickup day${dates.length === 1 ? '' : 's'} (${dates.map(shortDay).join(', ')})${delivering}${action.post ? ' and post them on Landstar' : ''}`;
    }
    default: return '';
  }
}

// "12/15/2026" -> "Tue 12/15": the card names the weekday (Daniel 2026-12-14, with a copy card waiting:
// "what is Monday the 21st is what day").
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const shortDay = text => {
  const match = String(text || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!match) return String(text || '');
  const date = new Date(match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]), Number(match[1]) - 1, Number(match[2]));
  return `${Number.isNaN(date.getTime()) ? '' : `${DAY_NAMES[date.getDay()]} `}${match[1]}/${match[2]}`;
};

// ---------- copy_load: the same load on other pickup days ----------
// Fields a copy keeps (like the order editor's Copy Load): lane, schedule, weight, miles, equipment,
// rate and comments. Never the driver, truck, tracking or Landstar posting.
export const COPY_FIELDS = [
  'eCode', 'route', 'puDate', 'delDate', 'pickupTime', 'origCity', 'origSt', 'origZip',
  'weight', 'deliveryTime', 'destCity', 'destSt', 'destZip', 'miles', 'rateInput',
  'rateSource', 'brokerable', 'postingCode', 'landstarComment', 'datComment', 'planningComment',
  'notes', 'team', 'hazmat', 'tanker', 'commodity', 'equipment2', 'equipment3'
];
const DAY_MS = 86400000;
const pad2 = value => String(value).padStart(2, '0');
const parseDay = text => {
  const match = String(text || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/);
  if (!match) return null;
  const year = match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]);
  const date = new Date(year, Number(match[1]) - 1, Number(match[2]));
  return Number.isNaN(date.getTime()) ? null : date;
};
const dayKey = date => `${pad2(date.getMonth() + 1)}/${pad2(date.getDate())}/${date.getFullYear()}`;
// Every date in the text moved by the same number of days, so the transit time stays the same.
export function shiftDates(text, days) {
  return String(text ?? '').replace(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/g, (all, month, day, year) => {
    const fullYear = year.length === 2 ? 2000 + Number(year) : Number(year);
    const moved = new Date(fullYear, Number(month) - 1, Number(day) + days);
    return dayKey(moved);
  });
}
const laneOf = load => `${String(load?.origCity || '').toUpperCase()}|${String(load?.origSt || '').toUpperCase()}|${String(load?.destCity || '').toUpperCase()}|${String(load?.destSt || '').toUpperCase()}`;

// -> { copies: [{ date, fields }], skipped: [{ date, reason }] }. Days already past, the load's own day
// and days that already have a load on this lane are skipped.
//
// Daniel 2026-12-10 ("post my Blytheville to Grapeland for next week every day to deliver next day": the
// five copies came out with a five-day pickup window each and delivery a week later):
//   - several days asked for ("every day") and the load's pickup window runs over more than one day
//     (DAT's available-from / available-to): each copy picks up on its own day, with the window's hours;
//   - deliveryDays ("deliver next day" = 1): the delivery is that many days after the copy's pickup
//     (a weekend delivery moves to Monday, like the miles rule); not said = by the miles, as before;
//   - a day that has an untouched copy the assistant made earlier is not skipped: the copy is replaced
//     (replaces: its ids), so saying the request again with other details corrects it.
export function planLoadCopies(customerOrdersMap, found, dates, now = Date.now(), { deliveryDays = '' } = {}) {
  const load = found?.load;
  const base = parseDay(load?.pickupTime) || parseDay(load?.puDate);
  if (!load || !base) return { copies: [], skipped: [{ date: '', reason: 'the load has no pickup date' }] };
  const today = new Date(new Date(now).getFullYear(), new Date(now).getMonth(), new Date(now).getDate());
  const sameLane = (customerOrdersMap?.[found.customer] || []).filter(item => item && laneOf(item) === laneOf(load));
  const dayOf = item => { const day = parseDay(item.pickupTime) || parseDay(item.puDate); return day ? dayKey(day) : ''; };
  const replaceable = item => item !== load && isAssistantCopy(item) && String(item.status || 'OPEN').toUpperCase() === 'OPEN' && !item.offer
    && !['driver', 'truck', 'carrier', 'carrierMc', 'needsCapacity'].some(field => String(item[field] || '').trim());
  const takenDays = new Set(sameLane.filter(item => !replaceable(item)).map(dayOf).filter(Boolean));
  const earlier = new Map();
  sameLane.filter(replaceable).forEach(item => {
    const key = dayOf(item);
    if (key && !takenDays.has(key)) earlier.set(key, [...(earlier.get(key) || []), item]);
  });
  const allDates = /(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/g;
  const windowDays = [...String(load.pickupTime || '').matchAll(allDates)].map(match => parseDay(match[0])).filter(Boolean).map(dayKey);
  const wanted = new Set((dates || []).map(parseDay).filter(Boolean).map(dayKey));
  const oneDayEach = wanted.size > 1 && new Set(windowDays).size > 1;
  const asked = String(deliveryDays ?? '').trim();
  const deliverAfter = /^\d{1,2}$/.test(asked) && Number(asked) <= 14 ? Number(asked) : null;
  const copies = [];
  const skipped = [];
  const seen = new Set();
  for (const raw of dates || []) {
    const date = parseDay(raw);
    if (!date) { skipped.push({ date: String(raw), reason: 'not a date' }); continue; }
    const key = dayKey(date);
    if (seen.has(key)) continue;
    seen.add(key);
    if (date < today) { skipped.push({ date: key, reason: 'already past' }); continue; }
    if (takenDays.has(key)) { skipped.push({ date: key, reason: 'a load on this lane already picks up that day' }); continue; }
    const prior = earlier.get(key) || [];
    const days = Math.round((date - base) / DAY_MS);
    const fields = {};
    COPY_FIELDS.forEach(field => {
      if (load[field] !== undefined && load[field] !== '') fields[field] = load[field];
    });
    ['pickupTime', 'deliveryTime', 'puDate', 'delDate'].forEach(field => {
      if (fields[field]) fields[field] = shiftDates(fields[field], days);
    });
    // The customer's rate, not a raise (Daniel 2026-12-10: "It also posted on my 2725, they only paid
    // 2300": the source load had been raised from $2,300 to $2,725 to match the board, and every copy
    // was posted at the raised rate).
    const raisedFrom = Number(load.rateRaise?.from);
    if (raisedFrom > 0) { fields.rateInput = String(Math.round(raisedFrom)); fields.rateSource = 'user-entered'; }
    // "PU: Today" has no date to move (12/09 Memphis copies): write the copy's own day.
    if (!parseDay(fields.puDate)) fields.puDate = `PU: ${key}`;
    // One pickup day per copy: its own day, from the window's first hour to its last.
    if (oneDayEach && fields.pickupTime) {
      const times = [...String(load.pickupTime).replace(allDates, ' ').matchAll(/\b(\d{4})\b/g)].map(match => match[1]);
      fields.pickupTime = times.length > 1 ? `${key} ${times[0]} - ${times[times.length - 1]}` : times.length ? `${key} ${times[0]}` : key;
      fields.puDate = `PU: ${key}`;
    }
    // Delivery by the miles (Daniel 2026-12-09): under 700 next day, 700-1200 two days, 1200+ three;
    // the weekend counts as transit, but a Saturday or Sunday delivery moves to Monday. The
    // original delivery hours stay. Without miles the delivery moves with the pickup, as before.
    const pickupDays = [...String(fields.pickupTime || '').matchAll(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/g)].map(match => parseDay(match[0]));
    const hoursText = String(load.deliveryTime || '').replace(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/g, '').replace(/\s+/g, ' ').trim();
    const hours = /^\d{4}( - \d{4})?$/.test(hoursText) ? hoursText : DEFAULT_HOURS;
    const lastPickup = pickupDays[pickupDays.length - 1] || date;
    const saidDay = deliverAfter === null ? null : deliveryDayFor(lastPickup, deliverAfter);
    const delivery = saidDay ? { day: dayKey(saidDay), text: `${dayKey(saidDay)} ${hours}` } : scheduledDelivery(lastPickup, load.miles, hours);
    if (delivery) {
      fields.deliveryTime = delivery.text;
      fields.delDate = `DFL: ${delivery.day}`;
    }
    // AMERI Colony on a Saturday: 0800 - 1200 (Daniel 2026-12-17).
    if (fields.pickupTime) fields.pickupTime = withAmeriSaturdayPickup(found.customer, { ...load, ...fields }).pickupTime;
    if (prior.length === 1 && prior[0].pickupTime === fields.pickupTime && prior[0].deliveryTime === fields.deliveryTime && String(prior[0].rateInput || '') === String(fields.rateInput || '')) {
      skipped.push({ date: key, reason: 'that copy is already there' });
      continue;
    }
    copies.push({ date: key, fields, ...(prior.length ? { replaces: prior.map(item => String(item.id)) } : {}) });
  }
  return { copies, skipped };
}

// ---------- create_load: a new load from what was said (Daniel 2026-12-10: "Instead of copying the load,
// just create a load if I tell it to") ----------
// action: { customer, rate, dates, deliveryDays, post, newLoad: { origCity, origSt, destCity, destSt,
// equipment, weight, pickupHours, commodity } } -> { loads: [{ date, fields }], problem }. One load per
// pickup day; delivery the next day unless said; ZIPs and miles are filled in by the TMS (App.jsx).
const EQUIPMENT_CODES = { van: 'V', 'dry van': 'V', reefer: 'R', flatbed: 'F', flat: 'F', 'step deck': 'SD', stepdeck: 'SD', hazmat: 'VZ', 'hazmat van': 'VZ',
  'hazmat reefer': 'RZ', 'hazmat flatbed': 'FV', conestoga: 'FLCS', 'power only': 'POWR', 'van or flatbed': 'VF' };
export function planNewLoads(action, now = Date.now()) {
  const spec = action?.newLoad || {};
  const city = value => String(value || '').trim().toUpperCase();
  const state = value => String(value || '').trim().toUpperCase().slice(0, 2);
  const fields = { origCity: city(spec.origCity), origSt: state(spec.origSt), destCity: city(spec.destCity), destSt: state(spec.destSt) };
  if (!fields.origCity || !fields.origSt || !fields.destCity || !fields.destSt) return { loads: [], problem: 'I need the pickup and delivery city and state.' };
  if (!String(action?.customer || '').trim()) return { loads: [], problem: 'Which customer is this load for?' };
  const today = new Date(new Date(now).getFullYear(), new Date(now).getMonth(), new Date(now).getDate());
  const days = [...new Set((action?.dates || []).map(parseDay).filter(Boolean).map(dayKey))].map(parseDay).filter(date => date >= today);
  if (!days.length) return { loads: [], problem: 'Which pickup day? (today or later)' };
  const equipment = String(spec.equipment || 'van').trim().toLowerCase();
  const eCode = EQUIPMENT_CODES[equipment] || 'V';
  const hours = /^\d{4}( - \d{4})?$/.test(String(spec.pickupHours || '').trim()) ? String(spec.pickupHours).trim() : DEFAULT_HOURS;
  const rate = money(action?.rate);
  const weightValue = Number(String(spec.weight || '').replace(/[^\d]/g, '')) || 0;
  const asked = String(action?.deliveryDays ?? '').trim();
  const after = /^\d{1,2}$/.test(asked) && Number(asked) <= 14 ? Number(asked) : 1;
  const loads = days.map(date => {
    const key = dayKey(date);
    const delivery = dayKey(deliveryDayFor(date, after));
    return {
      date: key,
      fields: {
        ...fields, eCode, route: `${fields.origCity}, ${fields.origSt} → ${fields.destCity}, ${fields.destSt}`,
        pickupTime: `${key} ${hours}`, puDate: `PU: ${key}`, deliveryTime: `${delivery} ${DEFAULT_HOURS}`, delDate: `DFL: ${delivery}`,
        weight: `${weightValue || 45000} lbs`, rateInput: rate, ...(rate ? { rateSource: 'user-entered' } : {}),
        ...(eCode.includes('Z') || eCode === 'FV' ? { hazmat: 'true' } : {}),
        ...(spec.commodity ? { commodity: String(spec.commodity).trim() } : {}),
        planningComment: 'Created by the assistant'
      }
    };
  }).map(item => ({ ...item, fields: withAmeriSaturdayPickup(action.customer, item.fields) }));
  return { loads, problem: '' };
}

// A free order # for a copy: AMERI's day+letters numbers get the new day ("1209BLY1" -> "1215BLY1"),
// others the usual "-ALTA", "-ALTB" ... of another pickup day. taken: ids already used (normalized).
export function nextCopyId(load, date, taken, normalize = id => String(id).toUpperCase()) {
  const id = String(load?.id || '');
  const day = parseDay(date);
  const ameri = id.match(/^\d{4}([A-Z]{3})\d+$/i);
  if (ameri && day) {
    for (let n = 1; n < 1000; n += 1) {
      const candidate = `${pad2(day.getMonth() + 1)}${pad2(day.getDate())}${ameri[1].toUpperCase()}${n}`;
      if (!taken.has(normalize(candidate))) return candidate;
    }
  }
  const base = id.replace(/-ALT[A-Z]+$/i, '');
  for (let n = 0; n < 702; n += 1) {
    const letters = n < 26 ? String.fromCharCode(65 + n) : String.fromCharCode(64 + Math.floor(n / 26)) + String.fromCharCode(65 + (n % 26));
    const candidate = `${base}-ALT${letters}`;
    if (!taken.has(normalize(candidate))) return candidate;
  }
  for (let n = 1; ; n += 1) {
    const candidate = `${base}-COPY${n}`;
    if (!taken.has(normalize(candidate))) return candidate;
  }
}

// The confirm card for change_loads: what happens, to how many loads, and the first few lanes.
export function describeBulkAction(action, found = []) {
  const count = found.length;
  const booked = found.filter(({ load }) => String(load?.status || '').toUpperCase() === 'BOOKED').length;
  const loads = `${count - booked} load${count - booked === 1 ? '' : 's'}`;
  const what = {
    set_rate: `Set the rate to $${money(action?.rate)} on ${loads}`,
    post: `Post ${loads} on Landstar`,
    unpost: `Take ${loads} off Landstar (they stay in the TMS)`,
    delete: `Delete ${loads}: off Landstar and out of the TMS`
  }[action?.bulk] || `Change ${loads}`;
  const lanes = found.filter(({ load }) => String(load?.status || '').toUpperCase() !== 'BOOKED').slice(0, 5)
    .map(({ load }) => `${load.origCity || '?'} → ${load.destCity || '?'}${load.pickupTime ? ` ${String(load.pickupTime).slice(0, 5)}` : ''}`);
  const more = count - booked > 5 ? `, and ${count - booked - 5} more` : '';
  return `${what}: ${lanes.join('; ')}${more}${booked ? `. ${booked} booked load${booked === 1 ? '' : 's'} left as is` : ''}`;
}

// Daniel tapped Do it: the orders after a change action, or { error }.
export function applyAssistantAction(customerOrdersMap, action, now = Date.now()) {
  if (!CHANGES.has(action?.type)) return { error: 'Nothing to change.' };
  const found = findActionLoad(customerOrdersMap, action);
  if (!found) return { error: `Load ${action?.loadId || ''} was not found.` };
  const stamp = new Date(now).toISOString();
  const patch = {};
  if (action.type === 'set_rate' || (action.type === 'mark_booked' && money(action.rate))) {
    if (!(Number(money(action.rate)) > 0)) return { error: 'No rate was given.' };
    Object.assign(patch, { rateInput: money(action.rate), rateSource: 'user-entered' });
  }
  if (action.type === 'mark_booked') Object.assign(patch, { status: 'BOOKED', tag: 'BOOKED', bookedAt: found.load.bookedAt || stamp });
  if (action.type === 'mark_booked' || action.type === 'set_driver') {
    if (action.driver) patch.driver = String(action.driver).trim();
    if (action.truck) patch.truck = String(action.truck).trim();
    if (action.type === 'set_driver' && !patch.driver && !patch.truck) return { error: 'No driver or truck was given.' };
  }
  if (action.type === 'add_note') {
    if (!String(action.note || '').trim()) return { error: 'The note is empty.' };
    patch.notes = [found.load.notes, `🎤 ${String(action.note).trim()}`].filter(Boolean).join('\n');
  }
  const orders = {
    ...customerOrdersMap,
    [found.customer]: customerOrdersMap[found.customer].map(load => (load === found.load ? { ...load, ...patch } : load))
  };
  return { orders, customer: found.customer, id: String(found.load.id) };
}
