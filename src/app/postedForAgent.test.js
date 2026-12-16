import test from 'node:test';
import assert from 'node:assert/strict';
import { getCustomerRules } from './customerRules.js';

// Daniel 2026-12-16: Nolan VAN posts under his code with AHP's phone until AHP's Landstar account works.
test('Nolan VAN postings carry AHP\'s phone; other lists and a saved phone are unchanged', () => {
  assert.equal(getCustomerRules({}, 'Nolan 965974 - VAN').callbackPhone, '4843340138');
  assert.equal(getCustomerRules(undefined, 'Nolan 965974 - VAN').callbackPhone, '4843340138');
  assert.equal(getCustomerRules({}, 'Nolan 965974 - REEFER').callbackPhone, '');
  assert.equal(getCustomerRules({}, 'R X O 2429200 - VAN').callbackPhone, '');
  assert.equal(getCustomerRules({ 'Nolan 965974 - VAN': { callbackPhone: '6105551234' } }, 'Nolan 965974 - VAN').callbackPhone, '6105551234');
});
