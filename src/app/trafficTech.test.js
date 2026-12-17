import assert from 'node:assert/strict';
import test from 'node:test';
import { planTrafficLoads, trafficToLoad, TRAFFIC_ACCOUNT, TRAFFIC_FROM } from './trafficTech.js';
import { trafficLoadFromMessage } from '../../api/_lib/gmailThread.js';

// What the AI reader returned for Justin's real email (12/17, "$4200").
const read = { loads: [{ loadId: '', equipment: '', origCity: 'Downers Grove', origState: 'IL', origZip: '60515', destCity: 'Laredo', destState: 'TX', destZip: '78045',
  pickupFrom: '12/18/2026 0800', pickupTo: '12/18/2026 1500', deliveryFrom: '12/21/2026 0800', deliveryTo: '12/21/2026 1500', weight: '32500', miles: '', rate: '', onHold: false, hazmat: true,
  notes: 'PU: FLAVORCHEM, 1515 CENTRE CIRCLE; DEL: LD LOGISTICS, 14414 EXPORT ROAD; 25 Pallets FLAVOR INGREDIENTS HAZ MAT' }], unreadable: '' };

test('12/17 Traffic Tech: the pictures and the subject rate become one load at rate + $200, 0800-1500', () => {
  const { load } = trafficToLoad(read, { messageId: '1a285312e5878a26', rate: 4200, subject: '$4200' });
  assert.equal(load.rateInput, '4400');
  assert.equal(load.route, 'DOWNERS GROVE, IL → LAREDO, TX');
  assert.equal(load.pickupTime, '12/18/2026 0800 - 1500');
  assert.equal(load.deliveryTime, '12/21/2026 0800 - 1500');
  assert.equal(load.hazmat, 'true');
  assert.equal(load.weight, '32500 lbs');
  assert.equal(load.sourceEmailId, '1a285312e5878a26');
  assert.match(load.id, /^TT1218-/);
});

test('Traffic Tech: a picture without a ZIP or date is not added', () => {
  const bad = { loads: [{ ...read.loads[0], destZip: '', deliveryFrom: '', deliveryTo: '' }] };
  assert.match(trafficToLoad(bad, { messageId: 'x1', rate: 4200, subject: '$4200' }).error, /delivery ZIP, delivery date/);
});

test('Traffic Tech: new emails only, once each', () => {
  const now = TRAFFIC_FROM + 60 * 60 * 1000;
  const items = [{ messageId: 'a1', rate: 4200, at: now - 1000 }, { messageId: 'old', rate: 3000, at: TRAFFIC_FROM - 1000 }, { messageId: 'done', rate: 3000, at: now - 1000 }];
  const map = { [TRAFFIC_ACCOUNT]: [{ id: 'TT1218-DONE1', sourceEmailId: 'done' }] };
  assert.deepEqual(planTrafficLoads(items, map, { now }).map(item => item.messageId), ['a1']);
  assert.deepEqual(planTrafficLoads(items, {}, { now, handled: { a1: now } }).map(item => item.messageId), ['done']);
});

test('Traffic Tech email: the subject rate and the pasted pictures; replies are not loads', () => {
  const message = (subject, size = 41284) => ({ id: 'm1', threadId: 't1', internalDate: '1797530916000', payload: { headers: [{ name: 'Subject', value: subject }], parts: [
    { mimeType: 'text/plain', body: { size: 100 } }, { mimeType: 'image/png', body: { attachmentId: 'img1', size } }, { mimeType: 'image/png', body: { attachmentId: 'logo', size: 3000 } }] } });
  assert.deepEqual(trafficLoadFromMessage(message('$4,200')).images.map(image => image.attachmentId), ['img1']);
  assert.equal(trafficLoadFromMessage(message('$4,200')).rate, 4200);
  assert.equal(trafficLoadFromMessage(message('RE: $4200')), null);
  assert.equal(trafficLoadFromMessage(message('Hello')), null);
});
