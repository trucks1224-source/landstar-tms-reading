const test = require('node:test');
const assert = require('node:assert');
const { knownPickup } = require('./known-pickups');
const { pickLocationRow } = require('./mercurygate');

const aladdin = { name: 'American Colloid', address: '1 Plant Rd', city: 'ALADDIN', state: 'WY', zip: '82710', early: { date: '12/18/2026', time: '06:00' }, late: { date: '12/18/2026', time: '23:00' }, comments: 'BOL number 123' };

test('AMERI pickup in Aladdin, WY goes in as American Colloid, Colony, WY, code 1350002-SC; dates and comments kept', () => {
  const stop = knownPickup('AMERI 18347- ATZ', aladdin);
  assert.equal(stop.locationCode, '1350002-SC');
  assert.deepEqual([stop.name, stop.address, stop.city, stop.state, stop.zip], ['American Colloid', '692 Us Hwy 212 W', 'Colony', 'WY', '82710']);
  assert.deepEqual([stop.early, stop.late, stop.comments], [aladdin.early, aladdin.late, aladdin.comments]);
});

test('other customers, other towns: the pickup as read', () => {
  assert.equal(knownPickup('PARA', aladdin), aladdin);
  const york = { ...aladdin, city: 'York', state: 'PA' };
  assert.equal(knownPickup('AMERI 18347- ATZ', york), york);
  assert.equal(knownPickup('AMERI', null), null);
});

test('a known location picks the row with its Location Code', () => {
  const stop = knownPickup('AMERI', aladdin);
  const rows = ['1349999-SC Shipper/Consignee American Colloid 692 Us Hwy 212 W Colony WY', '1350002-SC Shipper/Consignee American Colloid 692 Us Hwy 212 W Colony WY'];
  assert.equal(pickLocationRow(rows, stop), 1);
  assert.equal(pickLocationRow([rows[0]], stop), 0, 'code not listed: name and address still match');
});

test('the rate confirmation saying Colony WY 82710 gets the same location', () => {
  assert.equal(knownPickup('AMERI', { ...aladdin, city: 'COLONY' }).locationCode, '1350002-SC');
  assert.equal(knownPickup('AMERI', { ...aladdin, city: 'Belle Fourche', zip: '82710' }).locationCode, '1350002-SC', 'by ZIP');
  assert.equal(knownPickup('AMERI', { ...aladdin, city: 'Lovell', zip: '82431' }).locationCode, undefined);
});
