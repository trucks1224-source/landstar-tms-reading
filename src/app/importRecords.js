// 📥 List import record (Daniel 2026-12-10: "I didn't see all the list came in from RXO chat" ->
// "Yes, build it"). Every spreadsheet list import (Google Chat or by hand) leaves one record: how many
// rows the file had and where each went (this list, SNB, skipped and why). Quiet chat imports used
// to report this only in a notice that was never shown. Kept 14 days, in app_data
// 'landstar_importRecords' so it can be read from anywhere. Shown in 📅 Today (TodayPanel.jsx).
// Tested in importRecords.test.js.

export const IMPORT_RECORDS_KEY = 'landstar_importRecords';
const KEEP_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_RECORDS = 400;

const count = value => Math.max(0, Math.round(Number(value) || 0));

// The rows of the file that no line of the record explains (0 when everything is accounted for).
export function unaccountedRows(record) {
  const skipped = Object.values(record?.skipped || {}).reduce((sum, value) => sum + count(value), 0);
  return Math.max(0, count(record?.rows) - count(record?.listed) - count(record?.toSnb) - skipped);
}

// rec: { at, account, source ('chat' | 'file'), label, files, rows, listed, toSnb, removed, skipped: { reason: n } }
export function addImportRecord(records, rec, now = Date.now()) {
  const list = (Array.isArray(records) ? records : []).filter(item => now - Date.parse(item?.at || '') < KEEP_MS);
  const clean = {
    at: rec.at || new Date(now).toISOString(),
    account: String(rec.account || ''),
    source: rec.source === 'chat' ? 'chat' : 'file',
    label: String(rec.label || '').slice(0, 80),
    files: (rec.files || []).map(name => String(name).slice(0, 120)).slice(0, 10),
    rows: count(rec.rows),
    listed: count(rec.listed),
    toSnb: count(rec.toSnb),
    removed: count(rec.removed),
    skipped: Object.fromEntries(Object.entries(rec.skipped || {}).map(([reason, value]) => [reason, count(value)]).filter(([, value]) => value > 0))
  };
  return [...list, clean].slice(-MAX_RECORDS);
}

export function readImportRecords(storage = globalThis.localStorage) {
  try { return JSON.parse(storage?.getItem(IMPORT_RECORDS_KEY) || '[]') || []; } catch { return []; }
}

// Today's records, newest first.
export function todaysImports(records, now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return (Array.isArray(records) ? records : []).filter(item => Date.parse(item?.at || '') >= start)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

// One line for the record: "68 rows: 41 in this list, 20 to SNB, 7 skipped (5 Mexico, 2 duplicates)".
export function describeImport(record) {
  const skipped = Object.entries(record?.skipped || {});
  const skippedTotal = skipped.reduce((sum, [, value]) => sum + value, 0);
  const missing = unaccountedRows(record);
  return [
    `${record.rows} row${record.rows === 1 ? '' : 's'}: ${record.listed} in this list`,
    record.toSnb ? `${record.toSnb} to SNB` : '',
    skippedTotal ? `${skippedTotal} skipped (${skipped.map(([reason, value]) => `${value} ${reason}`).join(', ')})` : '',
    record.removed ? `${record.removed} old load${record.removed === 1 ? '' : 's'} came off` : '',
    missing ? `⚠ ${missing} row${missing === 1 ? '' : 's'} not accounted for` : ''
  ].filter(Boolean).join(', ');
}
