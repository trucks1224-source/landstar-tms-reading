// 🎤 Talk to the TMS (Daniel 2026-11-28): the loads the assistant may see, and what it may do. The
// assistant (api/assistant.js) only answers and suggests one action; the TMS does it, and anything
// that changes a load waits for Daniel's tap (needsConfirm). Texts only open the phone's Messages
// app with the words filled in, so Daniel still presses Send. Tested in assistantActions.test.js.

// Daniel 2026-11-30: "I want the assistant to be able to do everything I tell her to do: unpost,
// post, book load, remove loads; this is my main search". show_loads = search results (buttons);
// post_load = export to Landstar; unpost_load = take off Landstar, keep in the TMS; delete_load =
// cancel: off Landstar and out of the TMS; mark_booked = the real Book Load (assigns the truck on
// Landstar). The TMS runs post/unpost/delete/book itself (APP_ACTIONS), after Daniel's tap.
export const ACTION_TYPES = ['none', 'open_load', 'show_loads', 'set_rate', 'mark_booked', 'set_driver', 'add_note', 'text_driver', 'post_load', 'unpost_load', 'delete_load'];
const CHANGES = new Set(['set_rate', 'set_driver', 'add_note']);
export const APP_ACTIONS = new Set(['mark_booked', 'post_load', 'unpost_load', 'delete_load']);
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

function loadLine(customer, load) {
  const status = String(load.status || '').toUpperCase();
  return [
    `customer=${customer}`, `id=${load.id}`, load.landstarLoadId && !load.landstarOffBoardAt ? `landstar=${load.landstarLoadId}` : '',
    `status=${status || 'OPEN'}`, `posting=${postedState(load)}`, `lane=${load.origCity || ''}, ${load.origSt || ''} -> ${load.destCity || ''}, ${load.destSt || ''}`,
    `pickup=${load.pickupTime || ''}`, `delivery=${load.deliveryTime || ''}`, `equipment=${load.eCode || ''}`,
    load.rateInput ? `rate=${load.rateInput}` : '', load.driver ? `driver=${load.driver}` : '', load.truck ? `truck=${load.truck}` : '',
    load.trackingStage ? `tracking=${load.trackingStage}` : ''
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

const STATES = { alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', connecticut: 'CT', delaware: 'DE', florida: 'FL', georgia: 'GA',
  idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA', kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD', massachusetts: 'MA', michigan: 'MI',
  minnesota: 'MN', mississippi: 'MS', missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM',
  'new york': 'NY', 'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA', 'rhode island': 'RI',
  'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT', vermont: 'VT', virginia: 'VA', washington: 'WA', 'west virginia': 'WV',
  wisconsin: 'WI', wyoming: 'WY' };
const STOP_WORDS = new Set(['the', 'and', 'for', 'from', 'with', 'load', 'loads', 'what', 'whats', 'show', 'find', 'any', 'all', 'going', 'open', 'booked', 'mark', 'put',
  'that', 'this', 'are', 'was', 'have', 'has', 'can', 'you', 'please', 'off', 'landstar', 'post', 'unpost', 'remove', 'delete', 'cancel', 'book', 'driver', 'truck',
  'rate', 'today', 'tomorrow', 'my', 'me', 'out', 'into', 'there', 'where', 'who', 'how', 'many', 'much', 'some', 'it', 'its', 'covered', 'note', 'add']);

// Daniel 2026-11-30 ("this is my main search"): the assistant can only read a few hundred lines,
// and the TMS has thousands of loads. The loads matching what was said (load / Landstar #,
// cities, states, driver, truck, customer) go first; then other current loads up to the limit.
// totals: open / booked / offer counts per customer, so "how many" questions are right.
export function relevantLoads(customerOrdersMap, text, now = new Date(), limit = 400) {
  const current = currentLoads(customerOrdersMap, now);
  const words = String(text || '').toLowerCase();
  const numbers = [...words.matchAll(/\d{4,}/g)].map(match => match[0]);
  const stateCodes = new Set([
    ...Object.entries(STATES).filter(([name]) => new RegExp(`\\b${name}\\b`).test(words)).map(([, code]) => code),
    ...[...String(text || '').matchAll(/\b([A-Z]{2})\b/g)].map(match => match[1]).filter(code => Object.values(STATES).includes(code))
  ]);
  const terms = [...new Set(words.replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(word => word.length >= 3 && !STOP_WORDS.has(word)))];
  const scored = current.map(item => {
    const { customer, load } = item;
    let score = 0;
    const ids = [String(load.id || ''), String(load.landstarLoadId || ''), String(load.landstarFreightBill || '')].map(id => id.replace(/\D/g, ''));
    if (numbers.some(number => ids.some(id => id && (id === number || id.includes(number))))) score += 100;
    if (numbers.some(number => String(load.truck || '').replace(/\D/g, '') === number)) score += 40;
    const orig = String(load.origCity || '').toLowerCase();
    const dest = String(load.destCity || '').toLowerCase();
    const driver = String(load.driver || '').toLowerCase();
    const account = customer.toLowerCase();
    for (const term of terms) {
      if (orig && (orig === term || orig.split(/\s+/).includes(term))) score += 10;
      if (dest && (dest === term || dest.split(/\s+/).includes(term))) score += 10;
      if (driver && driver.split(/\s+/).includes(term)) score += 20;
      if (account.split(/[^a-z]+/).includes(term)) score += 4;
    }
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
  return {
    lines: picked.map(({ customer, load }) => loadLine(customer, load)),
    matched: matched.length,
    total: current.length,
    totals: Object.entries(totals).map(([customer, counts]) => `${customer}: ${Object.entries(counts).map(([status, count]) => `${count} ${status}`).join(', ')}`)
  };
}

// The load an action points at: customer + id, or a Landstar # / order # anywhere.
export function findActionLoad(customerOrdersMap, action) {
  const id = String(action?.loadId || '').replace(/\D/g, '');
  if (!id) return null;
  const preferred = action?.customer && customerOrdersMap?.[action.customer] ? [[action.customer, customerOrdersMap[action.customer]]] : [];
  for (const [customer, loads] of [...preferred, ...Object.entries(customerOrdersMap || {})]) {
    const load = (loads || []).find(item => String(item?.id || '').replace(/\D/g, '') === id || String(item?.landstarLoadId || '') === id);
    if (load) return { customer, load };
  }
  return null;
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
    case 'delete_load': return `Cancel ${which}: take it off Landstar and delete it from the TMS`;
    case 'text_driver': return `Open a text to ${found?.load?.driver || 'the driver'} on ${which}: "${action.note}"`;
    default: return '';
  }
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
