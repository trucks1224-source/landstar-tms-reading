// Splits an export's Landstar rows into upload files (up to `size` loads each).
//
// A load that picks up and delivers in the same ZIP code goes in a file by itself (Daniel
// 2026-12-08: "make the imports and exports faster ... less errors"). Landstar's bulk-upload
// check crashed on one ("validateBatch -> 500: Attempted to divide by zero", RXO REEFER #24923214
// Goodyear 85395 -> Goodyear 85395) and that sank all 25 loads of its file. Alone, only that load
// can fail.
const zipOf = value => String(value ?? '').trim().replace(/\s+/g, '').toUpperCase().slice(0, 5);

export function isSameZipRecord(record) {
  const from = zipOf(record?.['Origin Zipcode(Required)']);
  const to = zipOf(record?.['Destination Zipcode(Required)']);
  return Boolean(from) && from === to;
}

export function landstarExportChunks(records, size = 25) {
  const list = Array.isArray(records) ? records : [];
  const regular = list.filter(record => !isSameZipRecord(record));
  const alone = list.filter(isSameZipRecord);
  const chunks = [];
  for (let start = 0; start < regular.length; start += size) chunks.push(regular.slice(start, start + size));
  alone.forEach(record => chunks.push([record]));
  return chunks;
}
