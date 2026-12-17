import test from 'node:test';
import assert from 'node:assert/strict';
import { expandDatCity } from './datCities.js';

test('DAT city shorthand becomes the full name (12/09 COOLM export: no ZIP)', () => {
  assert.equal(expandDatCity('MADISON HTS').toUpperCase(), 'MADISON HEIGHTS');
  assert.equal(expandDatCity('OAKWOOD VLG').toUpperCase(), 'OAKWOOD VILLAGE');
  assert.equal(expandDatCity('MARGARETTSVL').toUpperCase(), 'MARGARETTSVILLE');
  assert.equal(expandDatCity('ST FRANCISVL').toUpperCase(), 'ST FRANCISVILLE');
  assert.equal(expandDatCity('PLEASANT PRAIE').toUpperCase(), 'PLEASANT PRAIRIE');
  assert.equal(expandDatCity('Jefferson City'), 'Jefferson City', 'full names stay');
  assert.equal(expandDatCity('Blytheville'), 'Blytheville');
});

test("DAT's WASHINGTON CH is Washington Court House (12/14)", async () => {
  const { expandDatCity } = await import('./datCities.js');
  assert.equal(expandDatCity('WASHINGTON CH').toUpperCase(), 'WASHINGTON COURT HOUSE');
  assert.equal(expandDatCity('CH'), 'CH', 'a city named only CH is left alone');
});
