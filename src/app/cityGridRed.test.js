import test from 'node:test';
import assert from 'node:assert/strict';
import { isRedCityGridRow } from './cityGrid.js';

// A 100x20 picture: rows 0-9 white with black text, rows 10-19 with red date cells on the right.
function picture() {
  const width = 100, height = 20, pixels = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 10; y < 20; y += 1) {
    for (let x = 58; x < 100; x += 1) {
      const offset = (y * width + x) * 4;
      pixels[offset] = 230; pixels[offset + 1] = 20; pixels[offset + 2] = 20;
    }
  }
  for (let x = 0; x < 100; x += 4) { const offset = (5 * width + x) * 4; pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = 0; }
  return { width, height, pixels };
}

test('AMERI rows with red date cells (past pickups) are found by color (Daniel 2026-12-07)', () => {
  const { width, height, pixels } = picture();
  assert.equal(isRedCityGridRow(pixels, width, height, { y0: 11, y1: 18 }), true);
  assert.equal(isRedCityGridRow(pixels, width, height, { y0: 1, y1: 8 }), false);
  assert.equal(isRedCityGridRow(pixels, width, height, null), false);
});
