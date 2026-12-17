import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCarrierInquiry, isCarrierInquiry, findAmeriLoadForInquiry, findLoadIdInSubject, datReferenceOf } from './carrierOffers.js';
import { carrierInquiryQuery } from '../../api/_lib/gmailThread.js';

// 12/17: Star BG's "DATK7EDO Colony, WY Saginaw, MI" got no answer. DAT shows load DAT-K7EDOK as "DATK7EDO" (8 letters and
// digits), and the subject was read as "EDO Colony", WY, so no Colony load was found.
const subject = 'DATK7EDO Colony, WY Saginaw, MI';
const body = 'MC 1387600\nInfo please with rate\nThanks!';

test('a DAT reference glued to the lane: the lane reads Colony, WY -> Saginaw, MI and the load number is DATK7EDO', () => {
  const inquiry = parseCarrierInquiry(subject, body, new Date(2026, 11, 17));
  assert.equal(inquiry.origCity, 'Colony');
  assert.equal(inquiry.origSt, 'WY');
  assert.equal(inquiry.destCity, 'Saginaw');
  assert.equal(inquiry.destSt, 'MI');
  assert.equal(inquiry.loadId, 'DATK7EDO');
  assert.equal(isCarrierInquiry(subject, body, 'Nate <nate@carrier.example>'), true);
});

test('the DAT reference finds its load (DAT-K7EDOK), even with another Colony -> MI load that day', () => {
  const loads = [
    { id: 'DAT-K7EDOK', origCity: 'COLONY', origSt: 'WY', destCity: 'SAGINAW', destSt: 'MI', pickupTime: '12/21/2026 0600 - 2300', status: 'OPEN' },
    { id: '1221SAG1', origCity: 'COLONY', origSt: 'WY', destCity: 'SAGINAW', destSt: 'MI', pickupTime: '12/18/2026 0600 - 2300', status: 'OPEN' }
  ];
  const found = findAmeriLoadForInquiry({ 'AMERI 18347- ATZ': loads }, parseCarrierInquiry(subject, body, new Date(2026, 11, 17)), new Date(2026, 11, 17));
  assert.equal(found.load.id, 'DAT-K7EDOK');
});

test('DAT reference forms; AMERI numbers and lanes read as before', () => {
  assert.equal(datReferenceOf('DAT-K7EDOK'), 'DATK7EDO');
  assert.equal(findLoadIdInSubject('Re: DAT-K7EDOK Colony, WY'), 'DATK7EDO');
  assert.equal(findLoadIdInSubject('DAT load Colony, WY to Saginaw, MI'), '', 'the word DAT alone is no load number');
  assert.equal(findLoadIdInSubject('1209BEN1 - Colony, WY to Bentonville, AR load'), '1209BEN1');
  const lane = parseCarrierInquiry('1209BEN1 - Colony, WY to Bentonville, AR load', '');
  assert.deepEqual([lane.origCity, lane.destCity, lane.loadId], ['Colony', 'Bentonville', '1209BEN1']);
});

test("the Gmail search also looks for DAT-made loads' references", () => {
  const query = carrierInquiryQuery(['DAT-K7EDOK', '1214BEA1', '2555744']);
  assert.match(query, /subject:\(DATK7EDO OR 1214BEA1 OR 2555744\)\)$/);
});
