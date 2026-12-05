const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const XLSX = require('xlsx');
const { fillLandstarMiles, readMilesRows } = require('./landstar-miles');

const header = ['Customer ID(Required)', 'Origin City', 'Origin Zipcode(Required)', 'Origin State', 'Origin Country(Required)',
  'Destination City', 'Destination Zipcode(Required)', 'Destination State', 'Destination Country(Required)', 'Bill as Miles', 'Rate(Required)'];

function makeExport(dir, rows) {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([header, ...rows]), 'Loads');
  const file = path.join(dir, 'Landstar_Bulk_Para_1522166___HAZ.xlsx');
  XLSX.writeFile(workbook, file);
  return file;
}

test('Bill as Miles takes Landstar\'s miles; each lane is asked once and remembered', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-miles-'));
  const file = makeExport(dir, [
    ['1522166', 'Bartow', '33830', 'FL', 'US', 'Madisonville', '37354', 'TN', 'US', 614, 1106],
    ['1522166', 'Bartow', '33830', 'FL', 'US', 'Madisonville', '37354', 'TN', 'US', 614, 1150],
    ['1522166', 'Augusta', '30901', 'GA', 'US', 'Atlanta', '30301', 'GA', 'US', 150, 900]
  ]);
  const cacheFile = path.join(dir, 'miles.json');
  const asked = [];
  const ask = async (_page, questions) => {
    asked.push(...questions);
    return questions.map(q => (q.to.city === 'Madisonville' ? 611.6 : 150));
  };
  const result = await fillLandstarMiles(null, file, { ask, cacheFile });
  assert.equal(asked.length, 2, 'one question per lane');
  assert.deepEqual(asked[0], { customer: '1522166', from: { city: 'Bartow', state: 'FL', country: 'US', postal: '33830' }, to: { city: 'Madisonville', state: 'TN', country: 'US', postal: '37354' } });
  assert.deepEqual(result.changed.map(c => [c.rowNumber, c.before, c.miles]), [[2, 614, 612], [3, 614, 612]], 'only loads whose miles differ change');
  const after = readMilesRows(fs.readFileSync(file)).rows;
  assert.deepEqual(after.map(row => row.miles), [612, 612, 150]);
  assert.equal(XLSX.read(fs.readFileSync(file)).Sheets.Loads.K2.v, 1106, 'everything else stays');

  // The next file with the same lanes asks Landstar nothing.
  const again = makeExport(dir, [['1522166', 'Bartow', '33830', 'FL', 'US', 'Madisonville', '37354', 'TN', 'US', 614, 1106]]);
  asked.length = 0;
  await fillLandstarMiles(null, again, { ask, cacheFile });
  assert.equal(asked.length, 0);
  assert.equal(readMilesRows(fs.readFileSync(again)).rows[0].miles, 612);
});

test('when Landstar cannot answer, the file keeps its miles and the upload goes on', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-miles-'));
  const file = makeExport(dir, [['1522166', 'Bartow', '33830', 'FL', 'US', 'Madisonville', '37354', 'TN', 'US', 614, 1106]]);
  const before = fs.readFileSync(file);
  const failing = await fillLandstarMiles(null, file, { ask: async () => { throw new Error('signed out'); }, cacheFile: path.join(dir, 'a.json'), log: () => {} });
  assert.deepEqual(failing.changed, []);
  const noAnswer = await fillLandstarMiles(null, file, { ask: async questions => questions.map(() => null), cacheFile: path.join(dir, 'b.json') });
  assert.deepEqual(noAnswer.changed, []);
  assert.ok(fs.readFileSync(file).equals(before), 'file untouched');
});
