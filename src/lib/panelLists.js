// R X O 2429200 - Panels is filled from two different lists Tyler sends: "panels" and "solar"
// (audit 2026-11-30: 307 and 67 loads, only 44 on both). Both are full lists for the account, so
// each one wiped the other's loads (and loads posted from one were dropped by the other). Daniel
// 2026-11-30: "keep both lists". Each load now remembers the lists it is on (panelLists), and a list
// replaces only its own loads: the other list's current loads count as still on the list.
// Tested in panelLists.test.js.

export const PANELS_ACCOUNT_KEY = 'RXO2429200ATZP';
export const PANEL_LISTS = ['panels', 'solar'];

// The chat label -> which Panels list it is ('' when it is neither).
export function panelListOf(label) {
  const text = String(label || '');
  if (/solar/i.test(text)) return 'solar';
  if (/panel/i.test(text)) return 'panels';
  return '';
}

const keyOf = load => String(load?.id ?? load?.sourceLoadId ?? '').trim().replace(/-ALT[A-Z]+$/i, '');
const listsOf = load => (Array.isArray(load?.panelLists) ? load.panelLists : []);

// The account's live loads that belong to the OTHER list (or to no list yet, from before lists were
// remembered) and are not on this new list: they are handed to the full-list import as if they
// were on it, so this import keeps them. Covered/finished (ENT) and booked loads are left to the
// import's own rules.
export function otherListLoads(existing, incoming, list) {
  const incomingKeys = new Set((incoming || []).map(keyOf).filter(Boolean));
  return (existing || []).filter(load => {
    if (!load || incomingKeys.has(keyOf(load))) return false;
    if (!['OPEN', 'OFFER', 'ON HOLD'].includes(String(load.status || '').toUpperCase())) return false;
    const lists = listsOf(load);
    return !lists.length || lists.some(name => name !== list);
  });
}

// After the import: loads on the new list get this list's name; loads that were on this list and
// are not on it any more lose it (and keep the other list's name).
// A load from before lists were remembered that this list does not have was kept for the other
// list: it is tagged with the other list now, so that list's next import removes it if it is not
// there either (review 2026-11-30: untagged loads otherwise stayed forever).
export function tagPanelLists(loads, incoming, list) {
  const incomingKeys = new Set((incoming || []).map(keyOf).filter(Boolean));
  const other = PANEL_LISTS.find(name => name !== list);
  return (loads || []).map(load => {
    const lists = listsOf(load);
    if (incomingKeys.has(keyOf(load))) return lists.includes(list) ? load : { ...load, panelLists: [...lists, list] };
    if (!lists.length && ['OPEN', 'OFFER', 'ON HOLD'].includes(String(load?.status || '').toUpperCase())) return { ...load, panelLists: [other] };
    if (!lists.includes(list)) return load;
    return { ...load, panelLists: lists.filter(name => name !== list) };
  });
}
