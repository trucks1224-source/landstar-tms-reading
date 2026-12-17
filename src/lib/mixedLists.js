// RXO lists that mix two kinds in one file (Daniel 2026-12-14: Pete posted "reefr/fb", one spreadsheet with the
// reefers and the flatbeds; "Yes, split it"). The rows are split by their Equipment column: reefers go to the
// Reefer list, everything else to the Flat list, each imported as that list's new full list.
// Tested in mixedLists.test.js.

const REEFER_WORDS = new Set(['reefer', 'reefers', 'reefr', 'refer', 'refers', 'rf', 'rfr', 'r']);
const FLAT_WORDS = new Set(['fb', 'fbs', 'flat', 'flats', 'flatbed', 'flatbeds', 'f']);

// "reefr/fb", "Reefer + FB", "fb & reefers" -> the two lists; anything else -> null.
export function mixedListKinds(label) {
  const words = String(label || '').toLowerCase().split(/[^a-z]+/).filter(Boolean);
  const reefer = words.some(word => REEFER_WORDS.has(word));
  const flat = words.some(word => FLAT_WORDS.has(word));
  return reefer && flat && words.length >= 2 ? { reefer: 'R X O 2429200 - ATZ R', flat: 'R X O 2429200 - ATZ F' } : null;
}

// Reefer equipment: "Reefer - 53 Ft", "R", "Refrigerated", "Temp controlled".
export const isReeferEquipment = text => /reefer|refrig|temp\w*\s*control|^\s*r\s*$|^\s*r\s*[,:-]/i.test(String(text || ''));

// rows: the sheet as rows of cells (first rows may be titles). -> { reefer, flat }: the same header rows on top
// of each, then that kind's rows. null when the sheet has no Equipment column.
export function splitRowsByEquipment(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const headerAt = list.slice(0, 10).findIndex(row => (row || []).some(cell => /equipment/i.test(String(cell ?? ''))));
  if (headerAt < 0) return null;
  const column = list[headerAt].findIndex(cell => /equipment/i.test(String(cell ?? '')));
  const top = list.slice(0, headerAt + 1);
  const body = list.slice(headerAt + 1).filter(row => (row || []).some(cell => String(cell ?? '').trim()));
  return {
    reefer: [...top, ...body.filter(row => isReeferEquipment(row[column]))],
    flat: [...top, ...body.filter(row => !isReeferEquipment(row[column]))],
    reeferCount: body.filter(row => isReeferEquipment(row[column])).length,
    flatCount: body.filter(row => !isReeferEquipment(row[column])).length
  };
}

// RXO's list files are all named "allLoadsSearch_Export - <date>.xlsx". Such a file belongs in an RXO account
// only (Daniel 2026-12-14: an RXO hazmat list imported into AMERI put 30 hazmat loads there and marked 11 of
// AMERI's own loads covered, which took one of them off Landstar). -> the first such file's name, or ''.
export function rxoListFileName(fileNames) {
  return (fileNames || []).map(name => String(name || '')).find(name => /^allLoadsSearch_Export\b/i.test(name.trim())) || '';
}

// The spreadsheet split into two files ready to import (XLSX = the SheetJS library the TMS loads).
export function splitSheetFile(XLSX, bytes, fileName = 'list.xlsx') {
  const book = XLSX.read(bytes, { type: 'array' });
  const sheet = book.Sheets[book.SheetNames[0]];
  const parts = splitRowsByEquipment(XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '' }));
  if (!parts) return null;
  const toFile = (rows, kind) => {
    const out = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(out, XLSX.utils.aoa_to_sheet(rows), book.SheetNames[0] || 'Sheet1');
    const data = XLSX.write(out, { type: 'array', bookType: 'xlsx' });
    return new File([data], String(fileName).replace(/\.xlsx?$/i, '') + ` (${kind}).xlsx`, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  };
  return {
    reefer: parts.reeferCount ? toFile(parts.reefer, 'reefer') : null,
    flat: parts.flatCount ? toFile(parts.flat, 'flat') : null,
    reeferCount: parts.reeferCount,
    flatCount: parts.flatCount
  };
}
