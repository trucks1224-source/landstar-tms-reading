import test from 'node:test';
import assert from 'node:assert/strict';
import { fixReadLoadNumber } from './screenshotTable.js';

test('a load number read with one digit too many or too few is the account\'s load one digit away (12/11 "22096422")', () => {
  const known = ['2296422', '2295603', '2296950'];
  assert.equal(fixReadLoadNumber('22096422', known), '2296422');
  assert.equal(fixReadLoadNumber('229642', known), '2296422');
  assert.equal(fixReadLoadNumber('2296422', known), '2296422');
  assert.equal(fixReadLoadNumber('22096499', known), '22096499', 'no load one digit away: still unreadable');
  assert.equal(fixReadLoadNumber('229695', ['2296950', '2296951']), '229695', 'two loads fit: still unreadable');
  assert.equal(fixReadLoadNumber('', known), '');
});

test('a mostly read number far from every load here is a new load (it does not block removals)', async () => {
  const { isNewLoadNumber } = await import('./screenshotTable.js');
  const known = ['2296297', '2296899', '2295053', '2296950'];
  assert.equal(isNewLoadNumber('22096422', known), true);
  assert.equal(isNewLoadNumber('22962970', known), false, 'one digit from 2296297: maybe that load');
  assert.equal(isNewLoadNumber('22', known), false, 'too little read to tell');
});

test('second reader: a row the picture reader cannot make out is taken only when the two readings agree (12/11 Para #2296422)', async () => {
  const { acceptRescuedRow, commonNumberPrefix, rowStripInstructions } = await import('./screenshotTable.js');
  const taken = new Set(['2295053', '2296766', '2296089', '2297012']);
  const prefix = commonNumberPrefix(taken);
  assert.equal(prefix, '22');
  // "22096422" was read; the second reader says 2296422 (one digit away): taken.
  assert.deepEqual(acceptRescuedRow({ ocrDigits: '22096422', answer: { loadId: '2296422', equipment: 'RE' }, takenIds: taken, prefix }), { id: '2296422', equipment: 'RE' });
  // Far from what was read: not taken.
  assert.equal(acceptRescuedRow({ ocrDigits: '22096422', answer: { loadId: '2291111', equipment: 'RE' }, takenIds: taken, prefix }), null);
  // Already on another row, not 7 digits, or no equipment: not taken.
  assert.equal(acceptRescuedRow({ ocrDigits: '', answer: { loadId: '2295053', equipment: 'VZ' }, takenIds: taken, prefix }), null);
  assert.equal(acceptRescuedRow({ ocrDigits: '', answer: { loadId: '229642', equipment: 'VZ' }, takenIds: taken, prefix }), null);
  assert.equal(acceptRescuedRow({ ocrDigits: '22096422', answer: { loadId: '2296422', equipment: '??' }, takenIds: taken, prefix }), null);
  // Nothing was read of the number: the answer must start like the list's other numbers.
  assert.deepEqual(acceptRescuedRow({ ocrDigits: '', answer: { loadId: '2297087', equipment: 'VZ...' }, takenIds: taken, prefix }), { id: '2297087', equipment: 'VZ' });
  assert.equal(acceptRescuedRow({ ocrDigits: '', answer: { loadId: '9297087', equipment: 'VZ' }, takenIds: taken, prefix }), null);
  // The number was read and only the equipment was missing: the read number stays.
  assert.deepEqual(acceptRescuedRow({ ocrDigits: '2296422', answer: { loadId: '2296499', equipment: 're' }, takenIds: taken, prefix }), { id: '2296422', equipment: 'RE' });
  // The picture reader's own equipment wins over the second reader's.
  assert.deepEqual(acceptRescuedRow({ ocrDigits: '22096422', ocrEquipment: 'RZ', answer: { loadId: '2296422', equipment: 'RE' }, takenIds: taken, prefix }), { id: '2296422', equipment: 'RZ' });
  assert.equal(commonNumberPrefix(['2296422', '2295053']), '', 'too few numbers to say');
  assert.match(rowStripInstructions(3), /exactly 3 loads/);
  assert.match(rowStripInstructions(1), /1 row cut out/);
});

test('second reader in the grid reader: the hard row comes in, in its place; a bad answer leaves it skipped as before', async () => {
  const { readScreenshotGrid } = await import('./screenshotTable.js');
  const makeCanvas = () => ({
    width: 0, height: 0,
    getContext: () => ({ drawImage() {}, fillRect() {}, putImageData() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(Math.max(0, w * h * 4)) }) }),
    toDataURL: () => 'data:image/png;base64,AAAA'
  });
  const before = globalThis.document;
  globalThis.document = { createElement: () => makeCanvas() };
  try {
    // The stand-in OCR engine: what it "reads" depends on which cell is asked for (the character list).
    const numbers = ['2295053', '22096422', '2296203'];
    const makeWorker = () => {
      let whitelist = '';
      let row = -1;
      return {
        setParameters: async params => { if ('tessedit_char_whitelist' in params) whitelist = params.tessedit_char_whitelist; },
        recognize: async () => {
          if (whitelist === '') { row += 1; return { data: { blocks: [], text: 'row ' + row } }; }
          if (whitelist === '0123456789') return { data: { text: numbers[row] } };
          return { data: { text: 'VZ' } };
        }
      };
    };
    const canvas = Object.assign(makeCanvas(), { width: 1200, height: 100 });
    const grid = { columns: [0, 30, 100, 200, 300, 400, 500, 600, 650, 700, 800, 850, 900, 950, 1000, 1100, 1200], rows: [{ top: 10, bottom: 30 }, { top: 30, bottom: 50 }, { top: 50, bottom: 70 }] };
    const source = { width: 400, height: 33 };
    const known = ['2295053', '2296203', '2290001'];
    let asked = null;
    const good = await readScreenshotGrid(makeWorker(), canvas, grid, () => {}, source, {
      knownIds: known,
      rescue: async request => { asked = request; return [{ loadId: '2296422', equipment: 'RE' }]; }
    });
    assert.equal(asked.rows, 1);
    assert.equal(asked.mediaType, 'image/png');
    assert.deepEqual(good.map(line => line.verifiedOrderId), ['2295053', '2296422', '2296203'], 'in the order of the picture');
    assert.equal(good[1].verifiedEquipmentCode, 'VZ', 'the equipment the picture reader read stays');
    assert.deepEqual(good.rescuedIds, ['2296422']);
    assert.deepEqual(good.skippedRows, []);
    // The second reader answers with the wrong number of rows, or fails: the row is skipped as before.
    for (const rescue of [async () => [], async () => { throw new Error('no AI key'); }, async () => [{ loadId: '2291111', equipment: 'RE' }]]) {
      const bad = await readScreenshotGrid(makeWorker(), canvas, grid, () => {}, source, { knownIds: known, rescue });
      assert.deepEqual(bad.map(line => line.verifiedOrderId), ['2295053', '2296203']);
      assert.equal(bad.skippedRows.length, 1);
      assert.match(bad.skippedRows[0], /^Row 2: load number cut off or unreadable \(22096422…\) - a new load, add it by hand$/);
      assert.deepEqual(bad.rescuedIds, []);
    }
    // No second reader: nothing changes.
    const plain = await readScreenshotGrid(makeWorker(), canvas, grid, () => {}, source, { knownIds: known });
    assert.deepEqual(plain.map(line => line.verifiedOrderId), ['2295053', '2296203']);
    assert.match(plain.skippedRows[0], /^Row 2: load number cut off or unreadable/);
  } finally {
    globalThis.document = before;
  }
});
