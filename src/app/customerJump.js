// (12/16 10:3x: pushed again so the bot computer rebuilds the TMS screen; its 10:31 rebuild did not take.)
// 🔎 Jump to a customer by typing part of its name (Daniel 2026-12-16: "easier for our workflow"): "nol" -> Nolan 965974 - VAN,
// "lowes" or "snb" -> R X O 2429200 - SNB. Enter or a click opens the best match; the list shows the first 8.
const key = value => String(value || '').toUpperCase().replace(/[^A-Z0-9$]/g, '');

export function matchCustomers(customers, text, limit = 8) {
  const wanted = key(text);
  if (!wanted) return [];
  const words = String(text).toUpperCase().split(/\s+/).map(key).filter(Boolean);
  return (customers || [])
    .map(name => ({ name, k: key(name) }))
    .filter(({ k }) => words.every(word => k.includes(word)))
    .sort((a, b) => (a.k.startsWith(wanted) ? 0 : 1) - (b.k.startsWith(wanted) ? 0 : 1) || a.name.localeCompare(b.name))
    .slice(0, limit)
    .map(({ name }) => name);
}

