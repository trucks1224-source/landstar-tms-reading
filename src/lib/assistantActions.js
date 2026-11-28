// 🎤 Talk to the TMS (Daniel 2026-11-28): the loads the assistant may see, and what it may do. The
// assistant (api/assistant.js) only answers and suggests one action; the TMS does it, and anything
// that changes a load waits for Daniel's tap (needsConfirm). Texts only open the phone's Messages
// app with the words filled in, so Daniel still presses Send. Tested in assistantActions.test.js.

export const ACTION_TYPES = ['none', 'open_load', 'set_rate', 'mark_booked', 'set_driver', 'add_note', 'text_driver'];
const CHANGES = new Set(['set_rate', 'mark_booked', 'set_driver', 'add_note']);
export const needsConfirm = type => CHANGES.has(type) || type === 'text_driver';

const lastDate = text => {
  const dates = [...String(text || '').matchAll(/(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/g)];
  if (!dates.length) return null;
  const [, month, day, year] = dates[dates.length - 1];
  return new Date(year.length === 2 ? 2000 + Number(year) : Number(year), Number(month) - 1, Number(day));
};

// One line per load the assistant may talk about: open loads with pickup from 3 days ago on, and
// booked loads delivering from 14 days ago on. No phone numbers or emails.
export function compactLoads(customerOrdersMap, now = new Date(), limit = 400) {
  const lines = [];
  for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
    for (const load of loads || []) {
      if (!load?.id) continue;
      const status = String(load.status || '').toUpperCase();
      const last = lastDate(status === 'BOOKED' ? load.deliveryTime || load.pickupTime : load.pickupTime);
      const ageDays = last ? (now - last) / 86400000 : 0;
      if (ageDays > (status === 'BOOKED' ? 14 : 3)) continue;
      lines.push([
        `customer=${customer}`, `id=${load.id}`, load.landstarLoadId && !load.landstarOffBoardAt ? `landstar=${load.landstarLoadId}` : '',
        `status=${status || 'OPEN'}`, `lane=${load.origCity || ''}, ${load.origSt || ''} -> ${load.destCity || ''}, ${load.destSt || ''}`,
        `pickup=${load.pickupTime || ''}`, `delivery=${load.deliveryTime || ''}`, `equipment=${load.eCode || ''}`,
        load.rateInput ? `rate=${load.rateInput}` : '', load.driver ? `driver=${load.driver}` : '', load.truck ? `truck=${load.truck}` : '',
        load.trackingStage ? `tracking=${load.trackingStage}` : ''
      ].filter(Boolean).join(' | '));
      if (lines.length >= limit) return lines;
    }
  }
  return lines;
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
    case 'mark_booked': return `Mark ${which} BOOKED${action.driver ? ` with ${action.driver}` : ''}${action.truck ? `, truck ${action.truck}` : ''}${money(action.rate) ? ` at $${money(action.rate)}` : ''}`;
    case 'set_driver': return `Put ${action.driver || 'the driver'}${action.truck ? ` (truck ${action.truck})` : ''} on ${which}`;
    case 'add_note': return `Add a note to ${which}: "${action.note}"`;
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
