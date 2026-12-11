// 🕘 Recent loads (RecentLoads.jsx): what is remembered and which chips show. Tested in recentLoads.test.js.
export const RECENT_KEY = 'landstar_recentLoads';
// One short row (12/11: in a narrow sidebar 9 chips stacked into 9 rows): 5 at most in all.
const MAX_OPENED = 5;
const MAX_TOTAL = 5;
const BOOKED_WINDOW_MS = 24 * 60 * 60 * 1000;

// list: [{ customer, id, at }] newest first -> the same with this load first, once.
export function addRecent(list, customer, id, now = Date.now()) {
  const key = `${customer}|${id}`;
  return [{ customer, id: String(id), at: now }, ...(Array.isArray(list) ? list : []).filter(item => `${item.customer}|${item.id}` !== key)].slice(0, MAX_OPENED * 2);
}

export const readRecent = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]') || []; } catch { return []; } };

// The chips: opened loads still in the TMS (newest first), then loads booked in the last day.
export function recentChips(recent, customerOrdersMap, now = Date.now()) {
  const find = (customer, id) => (customerOrdersMap?.[customer] || []).find(load => String(load?.id) === String(id));
  const chips = [];
  const seen = new Set();
  for (const item of recent || []) {
    const load = find(item.customer, item.id);
    if (!load || seen.has(`${item.customer}|${item.id}`) || chips.length >= MAX_OPENED) continue;
    seen.add(`${item.customer}|${item.id}`);
    chips.push({ customer: item.customer, load, kind: 'opened' });
  }
  const booked = [];
  for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
    for (const load of loads || []) {
      const at = Date.parse(load?.bookedAt || '');
      if (String(load?.status || '').toUpperCase() === 'BOOKED' && Number.isFinite(at) && now - at < BOOKED_WINDOW_MS && !seen.has(`${customer}|${load.id}`)) booked.push({ customer, load, at });
    }
  }
  booked.sort((a, b) => b.at - a.at).slice(0, Math.max(0, MAX_TOTAL - chips.length)).forEach(({ customer, load }) => chips.push({ customer, load, kind: 'booked' }));
  return chips;
}

