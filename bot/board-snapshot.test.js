const test = require('node:test');
const assert = require('node:assert/strict');
const { snapshotFromPostings } = require('./board-snapshot');

test('live postings are saved by posting key with their Landstar #; the newest copy wins', () => {
  const posting = (id, orderDate) => ({ LoadId: id, Agency: 'ANQ', TotalRevenue: 3200, OrderDate: `/Date(${orderDate})/`,
    OriginZipCode: '78045', DestinationZipCode: '08817', PickupThruDateForDisplay: '12/01/26 10:00', Weight: 42000 });
  const snapshot = snapshotFromPostings([posting('191000001', 1000), posting('191000002', 2000)], 5000);
  assert.equal(snapshot.count, 1);
  assert.deepEqual(snapshot.postings['78045|08817|12/01/26 10:00|42000'], { loadId: '191000002', agency: 'ANQ', revenue: 3200, postedAt: 2000 });
  assert.equal(snapshot.at, 5000);
});
