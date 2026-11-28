const test = require('node:test');
const assert = require('node:assert/strict');
const { judgePosting } = require('./repost-check');

test("a dropped posting is reposted only when Landstar says it was canceled or expired", () => {
  assert.deepEqual(judgePosting(200, { data: { status: 'Cancelled' } }), { verdict: 'repost', status: 'Cancelled' });
  assert.deepEqual(judgePosting(200, { data: { loadStatus: 'Expired' } }), { verdict: 'repost', status: 'Expired' });
  assert.equal(judgePosting(200, { data: { status: 'Promoted' } }).verdict, 'booked', 'booked on Landstar: never reposted');
  assert.equal(judgePosting(200, { data: { status: 'Promoted', reservedFreightBillNumber: 5805226 } }).freightBill, '5805226', 'the freight bill comes along');
  assert.equal(judgePosting(200, { data: { status: 'Assigned' } }).verdict, 'booked');
  assert.equal(judgePosting(200, { data: { status: 'Available' } }).verdict, 'unknown', 'still live');
  assert.equal(judgePosting(404, null).verdict, 'unknown', 'gone without a reason: left alone');
  assert.equal(judgePosting(500, null).verdict, 'unknown');
  assert.equal(judgePosting(200, { data: { status: 'Something new' } }).verdict, 'unknown');
});
