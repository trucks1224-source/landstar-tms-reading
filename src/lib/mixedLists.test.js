import test from 'node:test';
import assert from 'node:assert/strict';
import { mixedListKinds, isReeferEquipment, splitRowsByEquipment } from './mixedLists.js';

test('a "reefr/fb" list is both Reefer and Flat; single lists are not mixed (12/14)', () => {
  assert.ok(mixedListKinds('reefr/fb'));
  assert.ok(mixedListKinds('Reefer + FB'));
  assert.ok(mixedListKinds('fbs and reefers'));
  assert.equal(mixedListKinds('reefer'), null);
  assert.equal(mixedListKinds('fb'), null);
  assert.equal(mixedListKinds('BIG'), null);
  assert.equal(mixedListKinds('$$$'), null);
});

test('rows split by the Equipment column, header kept on both (12/14)', () => {
  assert.equal(isReeferEquipment('Reefer - 53 Ft'), true);
  assert.equal(isReeferEquipment('R'), true);
  assert.equal(isReeferEquipment('Flatbed - 48 Ft'), false);
  assert.equal(isReeferEquipment('Step Deck'), false);
  const rows = [
    ['Order Number', 'Equipment', 'Origin - City'],
    ['1', 'Reefer - 53 Ft', 'Miami'],
    ['2', 'Flatbed - 48 Ft', 'Dallas'],
    ['3', 'Step Deck', 'Tulsa'],
    ['', '', '']
  ];
  const parts = splitRowsByEquipment(rows);
  assert.deepEqual(parts.reefer.map(row => row[0]), ['Order Number', '1']);
  assert.deepEqual(parts.flat.map(row => row[0]), ['Order Number', '2', '3']);
  assert.equal(splitRowsByEquipment([['a', 'b']]), null);
});
