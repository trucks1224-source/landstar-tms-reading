import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCirclePlace, parseCircleWhen, normalizeCircleRows } from './circleList.js';

test('Circle places and multi-line dates (Daniel 2026-12-02)', () => {
  assert.deepEqual(parseCirclePlace('Indianapolis, IN 46218'), { city: 'Indianapolis', state: 'IN', zip: '46218' });
  assert.deepEqual(parseCirclePlace('GALVESTON, TX 77550'), { city: 'GALVESTON', state: 'TX', zip: '77550' });
  assert.equal(parseCircleWhen('12/04/2026\n09:00 - 13:00\nFlexible / FCFS'), '12/04/2026 0900 - 1300');
  assert.equal(parseCircleWhen('12/06/2026 10:30\nFirm Appointment'), '12/06/2026 1030');
  assert.equal(parseCircleWhen('12/05/2026\nat 13:30\nFirm Appointment'), '12/05/2026 1330');
  assert.equal(parseCircleWhen('12/02/2026 08:00 -\n12/04/2026 16:00\nFlexible / FCFS'), '12/02/2026 0800 - 12/04/2026 1600');
});

test('a Circle tab becomes the import columns; the blank line under the header is skipped', () => {
  const rows = [
    ['Load', 'Equipment', 'Origin', 'Destination', 'Pickup Date', 'Delivery Date', 'Miles', 'Weight', 'Target', 'Commodity'],
    ['', '', '', '', '', '', '', '', '', ''],
    [2671341, 'Straight Truck', 'Indianapolis, IN 46218', 'Boston, MA 02116', '12/04/2026\n09:00 - 13:00\nFlexible / FCFS', '12/06/2026 10:30\nFirm Appointment', 957, 9800, 2000, 'Equipment']
  ];
  const out = normalizeCircleRows(rows);
  assert.equal(out.length, 2);
  assert.deepEqual(out[1].slice(0, 11), ['2671341', 'Straight Truck', 'Indianapolis', 'IN', '46218', 'Boston', 'MA', '02116', 9800, '12/04/2026 0900 - 1300', '12/06/2026 1030']);
  assert.equal(out[1][13], 2000);
  assert.equal(normalizeCircleRows([['Order Number', 'Origin - City'], ['1', 'X']]), null, 'other lists are untouched');
});
