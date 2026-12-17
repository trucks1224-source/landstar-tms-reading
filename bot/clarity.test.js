const test = require('node:test');
const assert = require('node:assert/strict');
const { matchClarityLoad, summarizeClarityLoad, trackingLinkFromToken, tractorsOf, billMatchesWatched } = require('./clarity');

const listItem = (orderId, tractorId, billTo, city, start) => ({
  orderId, tractorId, freight: { billToCustomer: billTo },
  origin: { location: { city }, scheduled: { start } },
  nextStop: { id: `${orderId}-1` },
  eta: { estimate: '2026-11-06T13:00:00Z', status: 'OnTime' }
});

test('finds the Paramount freight bill by truck number', () => {
  const list = [
    listItem('1', '420371', 'R X O Capacity Solutions Llc', 'Kearny', '2026-11-06T13:00:00Z'),
    listItem('2', '420371', 'Paramount Transportation Logistics Svcs', 'Newark', '2026-11-01T13:00:00Z'),
    listItem('3', '0420371', 'PARAMOUNT TRANSPORTATION', 'Kearny', '2026-11-06T13:00:00Z')
  ];
  assert.equal(matchClarityLoad(list, { truck: '420371', pickupCity: 'KEARNY' }).orderId, '3');
  assert.equal(matchClarityLoad(list, { truck: '420371', pickupCity: '' }).orderId, '3', 'newest pickup wins');
  assert.equal(matchClarityLoad(list, { truck: '999' }), null);
  assert.equal(matchClarityLoad(list, { truck: '420371', billTo: 'rxo' }).orderId, '1', 'RXO loads match the RXO bill-to');
});

test('reads pickup ETA, arrival and departure from the freight bill', () => {
  const pickup = {
    id: '9-1', stopTypeCode: 'Pickup', isComplete: false, timezone: 'America/New_York',
    location: { city: 'Kearny', state: { code: 'NJ' } }, scheduled: { start: '2026-11-06T13:00:00Z' },
    operators: [{ displayName: 'David Carter' }],
    statusUpdates: [{ description: 'Estimated Time Of Arrival', mulesoftStatusUpdate: { status: { code: 'ETA' }, statusDateTime: '2026-11-05T10:00:00Z' } }]
  };
  const delivery = { id: '9-2', stopTypeCode: 'Delivery', location: { city: 'Jacksonville', state: { code: 'FL' } }, scheduled: { start: '2026-11-07T14:00:00Z' }, timezone: 'America/New_York' };
  const item = { orderId: '9', nextStop: { id: '9-1' }, eta: { estimate: '2026-11-06T12:55:00Z' } };
  let summary = summarizeClarityLoad({ freightBillNumber: '9', stops: [pickup, delivery] }, item);
  assert.equal(summary.pickupEta, '2026-11-06T12:55:00Z');
  assert.equal(summary.arrivedShipperAt, null, 'an ETA is not an arrival');
  assert.equal(summary.pickupCity, 'Kearny, NJ');
  assert.equal(summary.driver, 'David Carter');

  pickup.statusUpdates.push({ description: 'Arrived at Pickup Location', mulesoftStatusUpdate: { status: { code: 'X3' }, statusDateTime: '2026-11-06T13:02:00Z' } });
  summary = summarizeClarityLoad({ stops: [pickup, delivery] }, item);
  assert.equal(summary.arrivedShipperAt, '2026-11-06T13:02:00Z');
  assert.equal(summary.leftShipperAt, null);

  pickup.statusUpdates.push({ description: 'Departed Pickup Location', mulesoftStatusUpdate: { status: { code: 'AF' }, statusDateTime: '2026-11-06T15:00:00Z' } });
  summary = summarizeClarityLoad({ stops: [pickup, delivery] }, { ...item, nextStop: { id: '9-2' }, eta: { estimate: '2026-11-07T13:30:00Z' } });
  assert.equal(summary.leftShipperAt, '2026-11-06T15:00:00Z');
  assert.equal(summary.deliveryEta, '2026-11-07T13:30:00Z');
  assert.equal(summary.pickupEta, null);
});

test('builds the customer tracking link from Clarity\'s token', () => {
  assert.equal(trackingLinkFromToken('Q8b/x+y='), 'https://clarity.landstaronline.com/customer?token=Q8b%2Fx%2By%3D');
  assert.equal(trackingLinkFromToken(''), '');
});

test('a completed delivery stop means delivered', () => {
  const pickup = { id: 'p', stopTypeCode: 'Pickup', isComplete: true, statusUpdates: [] };
  const delivery = { id: 'd', stopTypeCode: 'Delivery', isComplete: false, statusUpdates: [] };
  assert.equal(summarizeClarityLoad({ stops: [pickup, delivery] }, {}).deliveredAt, null);
  delivery.statusUpdates.push({ description: 'Delivered', mulesoftStatusUpdate: { status: { code: 'D1' }, statusDateTime: '2026-11-09T15:00:00Z' } });
  assert.equal(summarizeClarityLoad({ stops: [pickup, delivery] }, {}).deliveredAt, '2026-11-09T15:00:00Z');
  delivery.statusUpdates = [];
  delivery.isComplete = true;
  assert.equal(summarizeClarityLoad({ stops: [pickup, delivery] }, {}).deliveredAt, 'done');
});

test('GPS points for the truck and stops, and the receiver arrival', () => {
  const pickup = { id: 'p', stopTypeCode: 'Pickup', isComplete: true, statusUpdates: [], location: { city: 'Baxter', latitude: 36.1366, longitude: -85.6206 } };
  const delivery = { id: 'd', stopTypeCode: 'Delivery', isComplete: false, statusUpdates: [], location: { city: 'Tulsa' } };
  const item = {
    lastLocation: { city: 'Okemah', state: 'OK', geoCoordinates: [-96.1975, 35.3055] },
    destination: { location: { geoCoordinates: [-95.8445, 36.2148] } }
  };
  let summary = summarizeClarityLoad({ stops: [pickup, delivery] }, item);
  assert.deepEqual(summary.truckPoint, { lat: 35.3055, lng: -96.1975 });
  assert.deepEqual(summary.pickupPoint, { lat: 36.1366, lng: -85.6206 });
  assert.deepEqual(summary.deliveryPoint, { lat: 36.2148, lng: -95.8445 }, 'falls back to the list point');
  assert.equal(summary.arrivedReceiverAt, null);
  assert.equal(summarizeClarityLoad({ stops: [pickup, delivery] }, {}).truckPoint, null, 'no ping: no point');
  delivery.statusUpdates.push({ description: 'Estimated arrival', mulesoftStatusUpdate: { status: { code: 'ETA' }, statusDateTime: '2026-11-09T13:00:00Z' } });
  assert.equal(summarizeClarityLoad({ stops: [pickup, delivery] }, item).arrivedReceiverAt, null, 'an ETA is not an arrival');
  delivery.statusUpdates.push({ description: 'Arrived at Delivery Location', mulesoftStatusUpdate: { status: { code: 'X1' }, statusDateTime: '2026-11-09T14:10:00Z' } });
  summary = summarizeClarityLoad({ stops: [pickup, delivery] }, item);
  assert.equal(summary.arrivedReceiverAt, '2026-11-09T14:10:00Z');
  assert.equal(summary.deliveredAt, null);
});

test('truck location comes from the freight bill page when the list has none, newest ping wins', () => {
  const pickup = { id: 'p', stopTypeCode: 'Pickup', isComplete: false, statusUpdates: [] };
  const delivery = { id: 'd', stopTypeCode: 'Delivery', isComplete: false, statusUpdates: [] };
  const pagePing = { city: 'Raphine', state: { code: 'VA' }, latitude: 37.927469, longitude: -79.231403, timestamp: '2026-11-23T13:18:58Z' };
  let summary = summarizeClarityLoad({ stops: [pickup, delivery], lastLocation: pagePing }, {});
  assert.deepEqual(summary.truckPoint, { lat: 37.927469, lng: -79.231403 }, 'opened directly: the page ping');
  assert.equal(summary.lastLocation, 'Raphine, VA');
  assert.equal(summary.lastLocationAt, '2026-11-23T13:18:58Z');
  const olderListPing = { city: 'Lexington', state: 'VA', geoCoordinates: [-79.44, 37.78], actualDate: '2026-11-23T12:00:00Z' };
  summary = summarizeClarityLoad({ stops: [pickup, delivery], lastLocation: pagePing }, { lastLocation: olderListPing });
  assert.equal(summary.lastLocation, 'Raphine, VA', 'the newer page ping wins');
  const newerListPing = { ...olderListPing, actualDate: '2026-11-23T14:00:00Z' };
  summary = summarizeClarityLoad({ stops: [pickup, delivery], lastLocation: pagePing }, { lastLocation: newerListPing });
  assert.deepEqual(summary.truckPoint, { lat: 37.78, lng: -79.44 }, 'the newer list ping wins');
  assert.equal(summary.lastLocation, 'Lexington, VA');
  // A truck that never pinged: Clarity sends empty shells.
  summary = summarizeClarityLoad({ stops: [pickup, delivery], lastLocation: { state: {}, country: {} } }, { lastLocation: { timezone: 'America/Chicago' } });
  assert.equal(summary.truckPoint, null);
  assert.equal(summary.lastLocation, '', 'never "[object Object]"');
  assert.equal(summary.lastLocationAt, null);
});

test('a pickup departure time is never treated as an arrival time', () => {
  const pickup = {
    stopTypeCode: 'Pickup', isComplete: true,
    statusUpdates: [{ description: 'Departed Pickup Location', mulesoftStatusUpdate: {
      status: { code: 'AF' }, statusDateTime: '2026-11-06T15:00:00Z'
    } }]
  };
  const summary = summarizeClarityLoad({ stops: [pickup, { stopTypeCode: 'Delivery' }] });
  assert.equal(summary.arrivedShipperAt, null);
  assert.equal(summary.leftShipperAt, '2026-11-06T15:00:00Z');
});

test('any customer matches by truck number alone', () => {
  const list = [{ orderId: '7', tractorId: '583737', freight: { billToCustomer: 'Nolan Transportation Group' }, origin: { location: { city: 'Abilene' } } }];
  assert.equal(matchClarityLoad(list, { truck: '583737', billTo: 'any' }).orderId, '7');
  assert.equal(matchClarityLoad(list, { truck: '583737' }), null, 'default is Paramount only');
});

test('a dispatched freight bill opened directly matches by its tractor and bill-to', () => {
  const detail = { customer: { name: 'Paramount Transportation Logistics Svcs' }, stops: [{ tractors: [{ id: '579800' }] }, { tractors: [{ id: '0579800' }] }] };
  const info = { tractors: tractorsOf(detail), customer: detail.customer.name };
  assert.deepEqual(info.tractors, ['579800']);
  assert.equal(billMatchesWatched(info, { truck: '579800', billTo: 'paramount' }), true);
  assert.equal(billMatchesWatched(info, { truck: '579800', billTo: 'rxo' }), false);
  assert.equal(billMatchesWatched(info, { truck: '420371', billTo: 'paramount' }), false);
});

test('another shipment of the same truck days from the pickup is not matched (review 2026-12-08)', () => {
  const list = [listItem('7', '581481', 'Paramount', 'Estill', '2026-12-01T13:00:00Z')];
  assert.equal(matchClarityLoad(list, { truck: '581481', pickupAt: '2026-12-07T13:00:00Z' }), null);
  assert.equal(matchClarityLoad(list, { truck: '581481', pickupAt: '2026-12-02T13:00:00Z' }).orderId, '7', 'a day off: rescheduled, same load');
  assert.equal(matchClarityLoad(list, { truck: '581481' }).orderId, '7', 'no pickup date from the TMS: as before');
});

test('a delivery time before the receiver check-in becomes done; a completed check-in is not a departure', () => {
  const pickup = { id: 'p', stopTypeCode: 'Pickup', isComplete: false, statusUpdates: [
    { description: 'Arrived at Pickup Location', mulesoftStatusUpdate: { status: { code: 'X3' }, statusDateTime: '2026-12-01T12:00:00Z' } },
    { description: 'Check-in completed', mulesoftStatusUpdate: { status: { code: 'ZZ' }, statusDateTime: '2026-12-01T12:05:00Z' } }
  ] };
  const delivery = { id: 'd', stopTypeCode: 'Delivery', isComplete: true, statusUpdates: [
    { description: 'Arrived at Delivery Location', mulesoftStatusUpdate: { status: { code: 'X1' }, statusDateTime: '2026-12-03T22:29:00Z' } },
    { description: 'Delivered', mulesoftStatusUpdate: { status: { code: 'D1' }, statusDateTime: '2026-12-03T14:00:00Z' } }
  ] };
  assert.equal(summarizeClarityLoad({ stops: [pickup, { ...delivery, isComplete: false, statusUpdates: [] }] }, {}).leftShipperAt, null);
  assert.equal(summarizeClarityLoad({ stops: [pickup, delivery] }, {}).deliveredAt, 'done');
});

test('the stop marked complete at check-in is not a delivered status (2026-12-08)', () => {
  const pickup = { id: 'p', stopTypeCode: 'Pickup', isComplete: true, statusUpdates: [] };
  const arrived = { description: 'Arrived at Delivery Location', mulesoftStatusUpdate: { status: { code: 'X1' }, statusDateTime: '2026-12-08T16:04:00Z' } };
  const delivery = { id: 'd', stopTypeCode: 'Delivery', isComplete: true, statusUpdates: [arrived] };
  let summary = summarizeClarityLoad({ stops: [pickup, delivery] }, {});
  assert.equal(summary.arrivedReceiverAt, '2026-12-08T16:04:00Z');
  assert.equal(summary.deliveredAt, 'done');
  assert.equal(summary.deliveredStatus, false, 'only the stop is complete: the TMS treats it as at the receiver');
  delivery.statusUpdates.push({ description: 'Delivered', mulesoftStatusUpdate: { status: { code: 'D1' }, statusDateTime: '2026-12-08T18:10:00Z' } });
  summary = summarizeClarityLoad({ stops: [pickup, delivery] }, {});
  assert.equal(summary.deliveredAt, '2026-12-08T18:10:00Z');
  assert.equal(summary.deliveredStatus, true);
});

test("a freight bill picking up in the city another load of the same truck picks up in goes to that load (Para 2298548/2298550, 12/16)", () => {
  const { matchClarityLoad } = require('./clarity');
  const spart = { key: 'a', truck: '419055', pickupCity: 'SPARTANBURG', billTo: 'paramount' };
  const colq = { key: 'b', truck: '419055', pickupCity: 'COLQUITT', billTo: 'paramount' };
  const rows = [{ orderId: 7742381, tractorId: '419055', freight: { billToCustomer: 'Paramount Transportation' }, origin: { location: { city: 'Spartanburg' }, scheduled: {} } }];
  assert.equal(matchClarityLoad(rows, spart, [spart, colq])?.orderId, 7742381);
  assert.equal(matchClarityLoad(rows, colq, [spart, colq]), null);
  rows.push({ orderId: 7742366, tractorId: '419055', freight: { billToCustomer: 'Paramount Transportation' }, origin: { location: { city: 'Colquitt' }, scheduled: {} } });
  assert.equal(matchClarityLoad(rows, colq, [spart, colq])?.orderId, 7742366);
});
