const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const XLSX = require('xlsx');
const { readLoads, writeRates } = require('./rate-check');

const header = ['Customer ID(Required)', 'Origin City', 'Origin Zipcode(Required)', 'Origin Country(Required)', 'Destination City',
  'Destination Zipcode(Required)', 'Destination Country(Required)', 'Pickup Date (From)(Required)', 'Load Posting Code',
  'Equipment 1(Required)', 'Rate(Required)', 'Carrier Amt', 'Fuel Surcharge Rate Type', 'Fuel Surcharge'];

test('rate check with flat fuel: compares the total, writes back linehaul = total - fuel, Carrier Amt = 78% of the total', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-fuel-'));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([header,
    ['1522166', 'Bartow', '33830', 'US', 'Madisonville', '37354', 'US', 46365, 'ANQ', 'VZ', 657.78, 1106, 'Flat Rate', 448.22],
    ['1522166', 'Augusta', '30901', 'US', 'Atlanta', '30301', 'US', 46365, 'ANQ', 'V', 900, 900, '', '']]), 'Loads');
  const file = path.join(dir, 'Landstar_Bulk_Para.xlsx');
  XLSX.writeFile(workbook, file);

  const { loads, rateColumn, carrierAmtColumn } = readLoads(file);
  assert.deepEqual(loads.map(load => [load.rate, load.fuel]), [[1106, 448.22], [900, 0]], 'the bot compares totals');

  // A raise to $1,200 total (another agency pays more).
  await writeRates(file, rateColumn, carrierAmtColumn, [{ rowNumber: 2, newRate: 1200, fuel: 448.22 }, { rowNumber: 3, newRate: 950, fuel: 0 }]);
  const sheet = XLSX.read(fs.readFileSync(file)).Sheets.Loads;
  assert.equal(sheet.K2.v, 751.78, 'linehaul');
  assert.equal(sheet.L2.v, 936, 'Carrier Amt 78% of the total');
  assert.equal(sheet.N2.v, 448.22, 'fuel unchanged');
  assert.deepEqual([sheet.K3.v, sheet.L3.v], [950, 741], 'no fuel: rate as before, Carrier Amt 78%');
});
