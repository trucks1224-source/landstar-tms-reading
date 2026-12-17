const assert = require('node:assert/strict');
const test = require('node:test');
const { isBlockedHazmatOrigin } = require('./blocked-origins');

// Daniel 2026-12-15 (Landstar's ESM agency): "We cannot post New Philadelphia hazmat loads".
test('hazmat out of New Philadelphia, OH is blocked; anything else is not', () => {
  assert.equal(isBlockedHazmatOrigin({ originCity: 'NEW PHILADELPHIA', originState: 'OH', originZip: '44663', hazmat: true }), true);
  assert.equal(isBlockedHazmatOrigin({ originCity: 'New Philadelphia', originState: '', originZip: '', hazmat: true }), true);
  assert.equal(isBlockedHazmatOrigin({ originCity: 'NEW PHILA', originState: 'OH', hazmat: true }), true, 'cut-off name');
  assert.equal(isBlockedHazmatOrigin({ originCity: 'DOVER', originState: 'OH', originZip: '44663', hazmat: true }), true, 'by its ZIP');
  assert.equal(isBlockedHazmatOrigin({ originCity: 'NEW PHILADELPHIA', originState: 'OH', originZip: '44663', hazmat: false }), false, 'not hazmat');
  assert.equal(isBlockedHazmatOrigin({ originCity: 'NEW PHILADELPHIA', originState: 'PA', originZip: '17959', hazmat: true }), false, 'the Pennsylvania one');
  assert.equal(isBlockedHazmatOrigin({ originCity: 'PHILADELPHIA', originState: 'PA', hazmat: true }), false);
});
