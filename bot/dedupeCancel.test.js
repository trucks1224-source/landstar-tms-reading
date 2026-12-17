const assert = require('node:assert/strict');
const test = require('node:test');
const { cancelPostings, isKnownOffBoard } = require('./dedupe');

// A stand-in Landstar page: answers the portal sign-in and the cancel requests from `answer(batch)`.
function fakePortal(answer) {
  const requests = [];
  return {
    requests,
    goto: async () => {},
    waitForLoadState: async () => {},
    waitForTimeout: async () => {},
    evaluate: async (_fn, arg) => {
      if (arg && Array.isArray(arg.batch)) {
        requests.push(arg.batch.map(String));
        return answer(arg.batch.map(String));
      }
      return { token: 't', userId: 1 }; // the portal sign-in
    }
  };
}
const ok = errors => ({ ok: true, status: 200, errors, text: '' });
const NOT_AVAILABLE = id => `Unable to cancel Load #${id} because its status is no longer “Available.”`;

// Daniel 2026-12-15 ("1 through 5"): the same older copies were refused after every upload, and one HTTP 500
// on a batch of 100 left all 100 on the board.
test('"no longer Available" is already off the board: counted as done, and not asked about again', async () => {
  const lines = [];
  const page = fakePortal(batch => ok(Object.fromEntries(batch.filter(id => id === '9001').map(id => [id, NOT_AVAILABLE(id)]))));
  const cancelled = await cancelPostings(page, ['9001', '9002'], line => lines.push(line), { olderCopies: true });
  assert.equal(cancelled, 1);
  assert.ok(lines.some(line => /1 posting\(s\) were already off the board \(Landstar: no longer Available\): 9001/.test(line)));
  assert.ok(!lines.some(line => /could not be removed/.test(line)), 'not reported as a failure');
  assert.equal(isKnownOffBoard('9001'), true);
  // The next duplicate check: 9001 is not sent again.
  const again = fakePortal(() => ok({}));
  await cancelPostings(again, ['9001', '9003'], () => {}, { olderCopies: true });
  assert.deepEqual(again.requests, [['9003']]);
  // Nothing left to send: the portal is not even opened.
  const none = fakePortal(() => ok({}));
  assert.equal(await cancelPostings(none, ['9001'], () => {}, { olderCopies: true }), 0);
  assert.deepEqual(none.requests, []);
});

test('a batch Landstar refuses is sent one posting at a time, so one bad posting does not keep the rest up', async () => {
  const lines = [];
  const page = fakePortal(batch => (batch.length > 1 || batch[0] === '8002'
    ? { ok: false, status: 500, errors: {}, text: 'Internal Server Error' } : ok({})));
  const cancelled = await cancelPostings(page, ['8001', '8002', '8003'], line => lines.push(line), { olderCopies: true });
  assert.equal(cancelled, 2);
  assert.deepEqual(page.requests, [['8001', '8002', '8003'], ['8001'], ['8002'], ['8003']]);
  assert.ok(lines.some(line => /1 posting\(s\) could not be removed: \{"8002":"HTTP 500"\}/.test(line)));
});

test('Landstar refusing everything stops the pass after 5 refusals in a row', async () => {
  const page = fakePortal(() => ({ ok: false, status: 503, errors: {}, text: 'down' }));
  const ids = Array.from({ length: 12 }, (_, index) => String(7000 + index));
  await assert.rejects(cancelPostings(page, ids, () => {}, { olderCopies: true, batchSize: 1 }), /HTTP 503/);
  assert.equal(page.requests.length, 5);
});
