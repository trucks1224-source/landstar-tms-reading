import test from 'node:test';
import assert from 'node:assert/strict';
import { getLoadCopyText } from './loadCards.js';

test('the card 📋 copies the order #, lane and the pickup and delivery dates (12/09)', () => {
  assert.equal(getLoadCopyText({ id: '1214MOU1', route: 'COLONY, WY → MOUNT PLEASANT, IA', pickupTime: '12/14/2026 0600', deliveryTime: '12/16/2026 0800 - 1400' }),
    '1214MOU1 COLONY, WY → MOUNT PLEASANT, IA | PU: 12/14/2026 0600 | DEL: 12/16/2026 0800 - 1400');
  assert.equal(getLoadCopyText({ id: '7', origCity: 'Memphis', origSt: 'tn', destCity: 'Dallas', destSt: 'TX', puDate: 'PU: Today', delDate: 'DFL: Upcoming' }), '7 Memphis, TN → Dallas, TX');
  assert.equal(getLoadCopyText({ id: '8', route: 'A → B', puDate: 'PU: 12/10/26 0000', delDate: 'DFL: 12/11/26' }), '8 A → B | PU: 12/10/26 0000 | DEL: 12/11/26');
});
