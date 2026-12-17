import assert from 'node:assert/strict';
import test from 'node:test';
import { applyAssignResult, duplicatePostingOf } from './botResults.js';

test('12/17 RXO 25021572: a duplicate posting is noted on the load and recognized', () => {
  const result = { customer: 'R X O 2429200 - Flat', loadId: '25021572', truck: '581822', ok: false, refused: true, unconfirmed: true,
    landstarLoadId: '195040579', message: 'The bot already tried this order', duplicatePosting: { kept: '195025043', duplicate: '195040579' }, at: 1 };
  const load = applyAssignResult({ id: '25021572', status: 'BOOKED' }, result);
  assert.deepEqual(load.landstarAssignment.duplicatePosting, { kept: '195025043', duplicate: '195040579' });
  assert.match(load.notes, /#195040579 is a second copy.*#195025043.*removal bot/);
  assert.equal(duplicatePostingOf({ duplicatePosting: { kept: '1', duplicate: '1' } }), null);
  assert.equal(duplicatePostingOf({}), null);
  assert.equal(applyAssignResult({ id: '1' }, { ok: true, truck: '5', message: 'Assigned', at: 1 }).landstarAssignment.duplicatePosting, undefined);
});
