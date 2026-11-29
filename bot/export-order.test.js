const test = require('node:test');
const assert = require('node:assert/strict');
const { hotFirst, exportParts } = require('./export-order');

const at = {};
const mtime = file => at[file] || 0;

test('exports: hazmat first, then the fewest files, each export in order (Daniel 2026-11-29)', () => {
  const files = [
    'Landstar_Bulk_R_X_O_2429200___REEFER_10of34.xlsx',
    'Landstar_Bulk_R_X_O_2429200___REEFER_2of34.xlsx',
    'Landstar_Bulk_R_X_O_2429200___REEFER_1of34.xlsx',
    'Landstar_Bulk_R_X_O_2429200___Panels_2of2.xlsx',
    'Landstar_Bulk_R_X_O_2429200___Flat.xlsx',
    'Landstar_Bulk_R_X_O_2429200___Panels_1of2.xlsx',
    'Landstar_Bulk_R_X_O_2429200___Haz.xlsx'
  ];
  assert.deepEqual(hotFirst(files, { mtime }), [
    'Landstar_Bulk_R_X_O_2429200___Haz.xlsx',
    'Landstar_Bulk_R_X_O_2429200___Flat.xlsx',
    'Landstar_Bulk_R_X_O_2429200___Panels_1of2.xlsx',
    'Landstar_Bulk_R_X_O_2429200___Panels_2of2.xlsx',
    'Landstar_Bulk_R_X_O_2429200___REEFER_1of34.xlsx',
    'Landstar_Bulk_R_X_O_2429200___REEFER_2of34.xlsx',
    'Landstar_Bulk_R_X_O_2429200___REEFER_10of34.xlsx'
  ]);
});

test('same size: the older export goes first; a re-downloaded copy keeps its place', () => {
  at['Landstar_Bulk_A_1of2.xlsx'] = 2000; at['Landstar_Bulk_A_2of2.xlsx'] = 2000;
  at['Landstar_Bulk_B_1of2 (1).xlsx'] = 1000; at['Landstar_Bulk_B_2of2.xlsx'] = 1000;
  assert.deepEqual(hotFirst(['Landstar_Bulk_A_2of2.xlsx', 'Landstar_Bulk_A_1of2.xlsx', 'Landstar_Bulk_B_2of2.xlsx', 'Landstar_Bulk_B_1of2 (1).xlsx'], { mtime }),
    ['Landstar_Bulk_B_1of2 (1).xlsx', 'Landstar_Bulk_B_2of2.xlsx', 'Landstar_Bulk_A_1of2.xlsx', 'Landstar_Bulk_A_2of2.xlsx']);
  assert.deepEqual(exportParts('C:\\x\\Landstar_Bulk_Para_1522166___HAZ.xlsx'), { group: 'Para_1522166___HAZ', part: 1, of: 1 });
});
