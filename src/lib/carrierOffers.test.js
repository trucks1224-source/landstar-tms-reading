import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseDatInquirySubject, isDatInquiry, authoredText, findMcNumber, findCarrierRate,
  findAmeriLoadForInquiry, getCarrierOffer, buildCarrierOfferEmail, describeCarrierAnswer
} from './carrierOffers.js';

test('reads DAT inquiry subjects', () => {
  assert.deepEqual(parseDatInquirySubject('Belle Fourche, SD to Bentonville, AR for 12/12'), {
    origCity: 'Belle Fourche', origSt: 'SD', destCity: 'Bentonville', destSt: 'AR', month: 12, day: 12
  });
  assert.equal(parseDatInquirySubject('Re: Lovell, WY to Aberdeen, MS for 07/09').destCity, 'Aberdeen');
  assert.equal(parseDatInquirySubject('Update Request - Order # 24474092'), null);
});

test('a DAT inquiry needs the DAT body', () => {
  assert.equal(isDatInquiry('Lovell, WY to Aberdeen, MS for 07/09', 'Pick Up: Lovell, WYDrop Off: Aberdeen, MSTrip Miles: 1,720 miFrom load posted on DAT'), true);
  assert.equal(isDatInquiry('Lovell, WY to Aberdeen, MS for 07/09', 'Hi, how are you'), false);
});

test('MC numbers', () => {
  assert.equal(findMcNumber('Mc-1696729\nI m available'), '1696729');
  assert.equal(findMcNumber('Tractor: 1976\nMC 441786\nART Transport'), '441786');
  assert.equal(findMcNumber('MC# 123456'), '123456');
  assert.equal(findMcNumber('no number here'), '');
});

test('carrier rates in replies', () => {
  assert.equal(findCarrierRate('Can you do $2,100?'), 2100);
  assert.equal(findCarrierRate('I can do it for 1900 all in'), 1900);
  assert.equal(findCarrierRate('need 2.3k'), 2300);
  assert.equal(findCarrierRate('2500 all in'), 2500);
  assert.equal(findCarrierRate('MC 441786 available, what is the weight?'), null);
  assert.equal(findCarrierRate('It is 980 miles'), null);
  // the quoted offer under the reply is not their number
  assert.equal(findCarrierRate('ok\n\nOn Mon, Dec 8, 2026 at 9:00 AM Daniel wrote:\n> Rate: $1,560 all in.'), null);
});

test('authored text stops at the quoted email', () => {
  assert.equal(authoredText('2000 works\n\nOn Tue, Dec 8 wrote:\n> old'), '2000 works');
});

const loads = {
  'AMERI 18347- ATZ': [
    { id: '1212BEN1', status: 'OPEN', origCity: 'COLONY', origSt: 'WY', destCity: 'BENTONVILLE', destSt: 'AR', pickupTime: '12/12/2026 0600 - 2300', rateInput: '2000', eCode: 'VR', weight: '41500 lbs' },
    { id: '1212DAL1', status: 'OPEN', origCity: 'COLONY', origSt: 'WY', destCity: 'DALLAS', destSt: 'TX', pickupTime: '12/12/2026 0600 - 2300', rateInput: '2600' },
    { id: '1212HOU1', status: 'OPEN', origCity: 'COLONY', origSt: 'WY', destCity: 'HOUSTON', destSt: 'TX', pickupTime: '12/12/2026 0600 - 2300', rateInput: '2800' }
  ],
  'R X O 2429200 - ATZ': [
    { id: 'x', status: 'OPEN', origCity: 'COLONY', origSt: 'WY', destCity: 'BENTONVILLE', destSt: 'AR', pickupTime: '12/12/2026 0600 - 2300', rateInput: '9999' }
  ]
};

test('Belle Fourche, Aladdin and Colony are the same pickup', () => {
  for (const subject of ['Belle Fourche, SD to Bentonville, AR for 12/12', 'Aladdin, WY to Bentonville, AR for 12/12', 'Colony, WY to Bentonville, AR for 12/12']) {
    const match = findAmeriLoadForInquiry(loads, parseDatInquirySubject(subject));
    assert.equal(match?.load.id, '1212BEN1', subject);
    assert.equal(match.customer, 'AMERI 18347- ATZ');
  }
  assert.equal(findAmeriLoadForInquiry(loads, parseDatInquirySubject('Belle Fourche, SD to Bentonville, AR for 12/13')), null);
  assert.equal(findAmeriLoadForInquiry(loads, parseDatInquirySubject('Gillette, WY to Bentonville, AR for 12/12')), null);
});

test('a nearby delivery city matches only when one load goes to that state', () => {
  assert.equal(findAmeriLoadForInquiry(loads, parseDatInquirySubject('Colony, WY to Rogers, AR for 12/12'))?.load.id, '1212BEN1');
  assert.equal(findAmeriLoadForInquiry(loads, parseDatInquirySubject('Colony, WY to Austin, TX for 12/12')), null);
});

test('open loads come before booked ones', () => {
  const map = { 'AMERI 18347- ATZ': [{ ...loads['AMERI 18347- ATZ'][0], id: 'a', status: 'BOOKED' }, { ...loads['AMERI 18347- ATZ'][0], id: 'b' }] };
  assert.equal(findAmeriLoadForInquiry(map, parseDatInquirySubject('Colony, WY to Bentonville, AR for 12/12')).load.id, 'b');
});

test('the offer is 78% and the email asks for the MC number', () => {
  const load = loads['AMERI 18347- ATZ'][0];
  assert.equal(getCarrierOffer(load), 1560);
  const text = buildCarrierOfferEmail(load, 1560);
  assert.match(text, /Pick up: Colony, WY - 12\/12, open 6:00 AM to 11:00 PM \(first come, first served\)/);
  assert.match(text, /Delivery: Bentonville, AR - by appointment/);
  assert.match(text, /Weight: 41,500 lbs/);
  assert.match(text, /Target rate: \$1,560\r?\n/);
  assert.doesNotMatch(text, /all in/);
  assert.match(text, /Equipment: .*\r?\nCommodity: Cat litter\r?\n/);
  assert.match(buildCarrierOfferEmail({ ...load, origCity: 'York', origSt: 'PA' }, 1560), /Commodity: Cat litter/);
  assert.match(buildCarrierOfferEmail({ ...load, origCity: 'Belle Fourche', origSt: 'SD' }, 1560), /Commodity: Cat litter/);
  assert.doesNotMatch(buildCarrierOfferEmail({ ...load, origCity: 'Lodi', origSt: 'CA' }, 1560), /Commodity/);
  assert.match(text, /Please send me your MC number/);
  assert.match(text, /Relationship over money!/);
  assert.match(buildCarrierOfferEmail(load, 1560, { mc: '441786' }), /I have your MC number as 441786/);
});

test('alert line', () => {
  assert.equal(describeCarrierAnswer({ carrier: 'Trent T <prbdriven@gmail.com>', rate: 1900, mc: '441786', offer: 1560 }),
    'Trent T asks $1,900 (you offered $1,560) · MC 441786');
  assert.equal(describeCarrierAnswer({ carrier: 'x@y.com', rate: null, offer: 1560 }), 'x@y.com replied (no rate written) (you offered $1,560)');
});

test('AMERICO availability email: the list contact, no rate', async () => {
  const { buildAmeriAvailabilityEmail, ameriContactKey } = await import('./carrierOffers.js');
  const load = { ...loads['AMERI 18347- ATZ'][0], planningComment: 'AMERI order 2555595' };
  const email = buildAmeriAvailabilityEmail(load, 'tego', new Date(2026, 11, 8, 9));
  assert.equal(email.to, 'tego.grimes@mineralstech.com');
  assert.equal(email.subject, 'COLONY, WY → BENTONVILLE, AR 12/12');
  assert.match(email.text, /^Good morning Tego,\n\nIs the load from Colony, WY to Bentonville, AR picking up 12\/12 \(order 2555595\) still available\?/);
  assert.doesNotMatch(email.text, /\$|2000|1,560|rate/i);
  assert.equal(buildAmeriAvailabilityEmail(load, 'Teresa', new Date(2026, 11, 8, 15)).text.split('\n')[0], 'Good afternoon Teresa,');
  assert.equal(buildAmeriAvailabilityEmail(load, ''), null);
  assert.equal(ameriContactKey('toString'), '');
});

test('teammate signature and who gets the carrier emails', async () => {
  const { buildAgentSignature, carrierEmailsForTeammate, buildAmeriAvailabilityEmail } = await import('./carrierOffers.js');
  assert.equal(buildAgentSignature({ email: 'olga.castro@landstarmail.com', phone: '14845551234' }),
    'Thank you\n\nOlga Castro\nIndependent Agent for Landstar!\nCell: (484) 555-1234\nEmail: olga.castro@landstarmail.com');
  assert.equal(carrierEmailsForTeammate('Olga.Castro@landstarmail.com'), true);
  assert.equal(carrierEmailsForTeammate('ivan.lopez@landstarmail.com'), false);
  const signature = buildAgentSignature({ email: 'olga.castro@landstarmail.com' });
  const load = loads['AMERI 18347- ATZ'][0];
  const offer = buildCarrierOfferEmail(load, 1560, { signature });
  assert.match(offer, /Olga Castro/);
  assert.doesNotMatch(offer, /Daniel|484\) 650-8300/);
  assert.match(buildAmeriAvailabilityEmail(load, 'teresa', new Date(2026, 11, 9, 9), { signature }).text, /Olga Castro\nIndependent Agent for Landstar!/);
  assert.match(buildCarrierOfferEmail(load, 1560), /Daniel Urdaneta/, 'Daniel keeps his own');
});

test("carriers' own emails: a lane subject without DAT's format, matched to the soonest AMERI load", async () => {
  const { parseLaneSubject, isCarrierInquiry, isNotCarrierSender } = await import('./carrierOffers.js');
  assert.deepEqual(parseLaneSubject('Alvin, TX Lovell, WY'), { origCity: 'Alvin', origSt: 'TX', destCity: 'Lovell', destSt: 'WY', month: null, day: null, loadId: '' });
  assert.equal(parseLaneSubject('Re: Alvin, TX to Lovell, WY for 12/09').day, 9);
  assert.equal(parseLaneSubject('Colonial Heights, VA 23834 to Orlando, FL 32809'), null, 'ZIP codes are not a lane subject');
  assert.equal(parseLaneSubject('Fw: Colony to Loveland'), null);
  assert.equal(isCarrierInquiry('Alvin, TX Lovell, WY', 'Please details MC 1707680', 'Jackwilliam Dispatch <jackwilliamdispatch64@gmail.com>'), true);
  for (const from of ['Teresa Merritt <Teresa.Merritt@mineralstech.com>', 'tego.grimes@mineralstech.com', 'Jorge <trucks0221@live.com>', 'x@landstarmail.com', 'dashawn@rxo.com', 'heather.locke@rlglobal.com']) {
    assert.equal(isNotCarrierSender(from), true, from);
    assert.equal(isCarrierInquiry('Alvin, TX Lovell, WY', 'list', from), false, from);
  }
  const map = { 'AMERI 18347- ATZ': [
    { id: 'old', status: 'OPEN', origCity: 'ALVIN', origSt: 'TX', destCity: 'LOVELL', destSt: 'WY', pickupTime: '12/08/2026 0800 - 1600' },
    { id: 'later', status: 'OPEN', origCity: 'ALVIN', origSt: 'TX', destCity: 'LOVELL', destSt: 'WY', pickupTime: '12/16/2026 0800 - 1600' },
    { id: 'soon', status: 'OPEN', origCity: 'ALVIN', origSt: 'TX', destCity: 'LOVELL', destSt: 'WY', pickupTime: '12/9/2026 0800 - 12/9/2026 1600' }
  ] };
  const match = findAmeriLoadForInquiry(map, parseLaneSubject('Alvin, TX Lovell, WY'), new Date(2026, 11, 9, 10));
  assert.equal(match.load.id, 'soon', 'today on, soonest first; yesterday is skipped');
  assert.equal(findAmeriLoadForInquiry(map, parseLaneSubject('Alvin, TX to Lovell, WY for 12/16'), new Date(2026, 11, 9)).load.id, 'later');
});

test("DAT's miles to the pickup between the two places: 'Aladdin, WY (77) Plainview, TX' (12/14, NFOX Trucking got no answer)", async () => {
  const { parseLaneSubject, parseCarrierInquiry, isCarrierInquiry, findAmeriLoadForInquiry, findMcNumber } = await import('./carrierOffers.js');
  const lane = { origCity: 'Aladdin', origSt: 'WY', destCity: 'Plainview', destSt: 'TX', month: null, day: null, loadId: '' };
  assert.deepEqual(parseLaneSubject('Aladdin, WY (77) Plainview, TX'), lane);
  assert.deepEqual(parseLaneSubject('Re: Aladdin, WY (77) Plainview, TX'), lane);
  assert.deepEqual(parseLaneSubject('Aladdin, WY (77 mi) to Plainview, TX'), lane);
  assert.deepEqual(parseLaneSubject('Aladdin, WY - (77) Plainview, TX'), lane);
  assert.equal(parseLaneSubject('Aladdin, WY (77) Plainview, TX 12/16').day, 16);
  assert.deepEqual(parseCarrierInquiry('Aladdin, WY (77) Plainview, TX', 'MC 1502940'), lane);
  assert.equal(isCarrierInquiry('Aladdin, WY (77) Plainview, TX', 'MC 1502940', 'NFOX TRUCKING <dispatch@nfoxtrucking.com>'), true);
  assert.equal(findMcNumber('MC 1502940'), '1502940');
  // Words in brackets, a ZIP or a load number are still not a lane.
  assert.equal(parseLaneSubject('Aladdin, WY (see notes) Plainview, TX'), null);
  assert.equal(parseLaneSubject('Aladdin, WY (82710) Plainview, TX'), null);
  assert.equal(parseLaneSubject('Colonial Heights, VA 23834 to Orlando, FL 32809'), null);
  // Aladdin is the Colony, WY pickup: the soonest open load on the lane from today on.
  const map = { 'AMERI 18347- ATZ': [
    { id: '2555145', status: 'OPEN', origCity: 'COLONY', origSt: 'WY', destCity: 'PLAINVIEW', destSt: 'TX', pickupTime: '12/16/2026 0800 - 1600' },
    { id: '2555931', status: 'OFFER', origCity: 'COLONY', origSt: 'WY', destCity: 'PLAINVIEW', destSt: 'TX', pickupTime: '12/14/2026 0800 - 1600' },
    { id: '2555000', status: 'OPEN', origCity: 'COLONY', origSt: 'WY', destCity: 'SANGER', destSt: 'TX', pickupTime: '12/14/2026 0800 - 1600' }
  ] };
  assert.equal(findAmeriLoadForInquiry(map, parseLaneSubject('Aladdin, WY (77) Plainview, TX'), new Date(2026, 11, 14, 16)).load.id, '2555931');
  assert.equal(findAmeriLoadForInquiry(map, parseLaneSubject('Aladdin, WY (77) Plainview, TX'), new Date(2026, 11, 15, 9)).load.id, '2555145');
});

test('one answer per carrier per load: the newest question, and not the ones sent before the answer', async () => {
  const { repeatedInquiryThreads } = await import('./carrierOffers.js');
  const nfox = 'NFOX TRUCKING <dispatch@nfoxtrucking.com>';
  const first = { threadId: 'a', carrier: nfox, loadKey: 'AMERI 18347- ATZ|2555931', replied: false, askedAt: '2026-12-14T19:58:28.000Z', repliedAt: '' };
  const second = { threadId: 'b', carrier: 'Nfox Trucking <Dispatch@NfoxTrucking.com>', loadKey: 'AMERI 18347- ATZ|2555931', replied: false, askedAt: '2026-12-14T20:49:00.000Z', repliedAt: '' };
  assert.deepEqual([...repeatedInquiryThreads([first, second])], [['a', 'older']], 'the newest question gets the answer');
  assert.deepEqual([...repeatedInquiryThreads([second, first])], [['a', 'older']], 'whatever the order');
  // Answered (by the TMS or by hand) in the other email after both were sent: the first needs no answer.
  const answered = { ...second, replied: true, repliedAt: '2026-12-14T21:40:00.000Z' };
  assert.deepEqual([...repeatedInquiryThreads([first, answered])], [['a', 'answered']]);
  // Mike Wilson: three emails in two minutes, one answer.
  const mike = (threadId, askedAt, repliedAt = '') => ({ threadId, carrier: 'Mike Wilson <mike@truckingservicesinc.net>', loadKey: 'AMERI 18347- ATZ - REEFER|1214LOV1', replied: Boolean(repliedAt), askedAt, repliedAt });
  assert.deepEqual([...repeatedInquiryThreads([mike('m1', '2026-12-14T20:31:30.000Z'), mike('m2', '2026-12-14T20:32:09.000Z'), mike('m3', '2026-12-14T20:32:40.000Z')])].sort(), [['m1', 'older'], ['m2', 'older']]);
  assert.deepEqual([...repeatedInquiryThreads([mike('m1', '2026-12-14T20:31:30.000Z'), mike('m2', '2026-12-14T20:32:09.000Z'), mike('m3', '2026-12-14T20:32:40.000Z', '2026-12-14T20:37:30.000Z')])].sort(), [['m1', 'answered'], ['m2', 'answered']]);
  // Transport Cargo: asked again 38 minutes after the answer. A new question: answered as before.
  const cargo = (threadId, askedAt, repliedAt = '') => ({ threadId, carrier: 'Dispatch team <transportcargoinc@gmail.com>', loadKey: 'AMERI 18347- ATZ|1215SEA1', replied: Boolean(repliedAt), askedAt, repliedAt });
  assert.deepEqual([...repeatedInquiryThreads([cargo('c1', '2026-12-14T20:31:00.000Z', '2026-12-14T20:37:44.000Z'), cargo('c2', '2026-12-14T21:15:48.000Z')])], []);
  // ...and of two new questions after the answer, the newest one.
  assert.deepEqual([...repeatedInquiryThreads([cargo('c1', '2026-12-14T20:31:00.000Z', '2026-12-14T20:37:44.000Z'), cargo('c2', '2026-12-14T21:15:48.000Z'), cargo('c3', '2026-12-14T21:20:00.000Z')])], [['c2', 'older']]);
  // An answered email whose time is not known (an older server) never stops an answer.
  assert.deepEqual([...repeatedInquiryThreads([first, { ...second, replied: true, repliedAt: '' }])], []);
  assert.deepEqual([...repeatedInquiryThreads([{ ...first, replied: true, repliedAt: '2026-12-14T20:00:00.000Z' }, answered])], []);
  assert.deepEqual([...repeatedInquiryThreads([first])], [], 'one email: answered as before');
  assert.deepEqual([...repeatedInquiryThreads([first, { ...second, loadKey: 'AMERI 18347- ATZ|2555145' }])], [], 'another load: both answered');
  assert.deepEqual([...repeatedInquiryThreads([first, { ...second, carrier: 'Other Carrier <dispatch@other.com>' }])], [], 'another carrier: both answered');
  assert.deepEqual([...repeatedInquiryThreads(null)], []);
});

test('lane subjects with a load # or extra words in front (12/09 inbox)', async () => {
  const { parseLaneSubject, findLoadIdInSubject } = await import('./carrierOffers.js');
  const ben = parseLaneSubject('1209BEN1 - Colony, WY to Bentonville, AR load');
  assert.equal(ben.origCity, 'Colony');
  assert.equal(ben.destCity, 'Bentonville');
  assert.equal(ben.loadId, '1209BEN1');
  assert.equal(parseLaneSubject('Load from Belle Fourche, SD to Saginaw, MI').origCity, 'Belle Fourche');
  const van = parseLaneSubject('Vancouver, WA to Lovell, WY 948 1 12/8');
  assert.deepEqual([van.month, van.day], [12, 8]);
  assert.equal(findLoadIdInSubject('Re: 1214SAI1 Colony to Saint James'), '1214SAI1');
  assert.equal(findLoadIdInSubject('Load 24819698'), '');
  const map = { 'AMERI 18347- ATZ': [
    { id: '1209BEN1', status: 'OPEN', origCity: 'COLONY', origSt: 'WY', destCity: 'BENTONVILLE', destSt: 'AR', pickupTime: '12/09/2026 0600 - 2300' },
    { id: '1211BEN1', status: 'OPEN', origCity: 'COLONY', origSt: 'WY', destCity: 'BENTONVILLE', destSt: 'AR', pickupTime: '12/11/2026 0600 - 2300' }
  ] };
  assert.equal(findAmeriLoadForInquiry(map, ben, new Date(2026, 11, 9, 10)).load.id, '1209BEN1', 'the load # wins');
});

test('MC numbers inside brackets or braces (12/09 Reznik "MC {{ 836389 }}")', async () => {
  const { findMcNumber } = await import('./carrierOffers.js');
  assert.equal(findMcNumber('MC {{ 836389 }}'), '836389');
  assert.equal(findMcNumber('MC *{{* 836389 *}}*'), '836389');
  assert.equal(findMcNumber('MC# (441786)'), '441786');
  assert.equal(findMcNumber('Mc-1696729'), '1696729');
});

// Daniel 2026-12-10 ("Why haven't the bots responded to this"): Habeck Trucking's subjects were only the
// AMERI load number ("1214BEA1", "Ref ID: 1214HER1"); the lane was in the email.
test('an email whose subject is only the load number is a carrier inquiry about that load', async () => {
  const { parseCarrierInquiry, isCarrierInquiry, isAmeriLoadNumber } = await import('./carrierOffers.js');
  const body = 'Colony, WY to Beaver Dam, WI\n\nStill available for Monday? Details?\n\nMC #318168\n\nThanks,\nSamantha Habeck\n10689 SD Hwy 34\nBelle Fourche, SD 57717';
  const from = 'Sam <Sam@habecktrucking.com>';
  assert.equal(isCarrierInquiry('1214BEA1', body, from), true);
  assert.equal(isCarrierInquiry('Ref ID: 1214HER1', body, from), true);
  assert.deepEqual(parseCarrierInquiry('1214BEA1', body), { origCity: 'Colony', origSt: 'WY', destCity: 'Beaver Dam', destSt: 'WI', month: null, day: null, loadId: '1214BEA1' });
  assert.deepEqual(parseCarrierInquiry('Ref ID: 1214HER1', 'Still available?\nMC 318168'),
    { origCity: '', origSt: '', destCity: '', destSt: '', month: null, day: null, loadId: '1214HER1' }, 'no lane written: the load number alone');
  assert.equal(isCarrierInquiry('1214BEA1', body, 'Tego <tego.grimes@mineralstech.com>'), false, 'never AMERICO or Landstar');
  assert.equal(isCarrierInquiry('Invoice 2026', 'pay', from), false);
  assert.equal(isAmeriLoadNumber('1214bea1'), true);
  assert.equal(isAmeriLoadNumber('2555768'), true, '7-digit AMERI orders too (12/11)');
  assert.equal(isAmeriLoadNumber('12345'), false);
  // The load number names the load, also when the lane in the email is a nearby city.
  const map = { 'AMERI 18347- ATZ': [
    { id: '1214BEA1', status: 'OPEN', origCity: 'COLONY', origSt: 'WY', destCity: 'BEAVER DAM', destSt: 'WI', pickupTime: '12/14/2026 0700 - 1500' },
    { id: '1215BEA1', status: 'OPEN', origCity: 'COLONY', origSt: 'WY', destCity: 'BEAVER DAM', destSt: 'WI', pickupTime: '12/15/2026 0700 - 1500' }
  ] };
  assert.equal(findAmeriLoadForInquiry(map, parseCarrierInquiry('1214BEA1', body), new Date(2026, 11, 10)).load.id, '1214BEA1');
  assert.equal(findAmeriLoadForInquiry(map, parseCarrierInquiry('Re: 1215BEA1', 'Belle Fourche, SD to Beaver Dam, WI'), new Date(2026, 11, 10)).load.id, '1215BEA1');
  assert.equal(findAmeriLoadForInquiry(map, parseCarrierInquiry('Ref ID: 1299ZZZ1', 'Still available?'), new Date(2026, 11, 10)), null, 'a load number the TMS does not have finds nothing');
});

test('a subject with one place, the lane and a weekday in the email (12/11 Sapphire Transport "Colony, WY")', async () => {
  const { parseCarrierInquiry, isCarrierInquiry } = await import('./carrierOffers.js');
  const body = 'Hello\nWhat are the details on your Colony, WY to Sanger, TX load on Monday?\n\nMC 707710';
  const inquiry = parseCarrierInquiry('Colony, WY', body, new Date(2026, 11, 11));
  assert.deepEqual(inquiry, { origCity: 'Colony', origSt: 'WY', destCity: 'Sanger', destSt: 'TX', month: 12, day: 14, dayGuessed: true, loadId: '' });
  assert.equal(isCarrierInquiry('Colony, WY', body, 'Manuel Penner <manuel@sapphiretransport.com>'), true);
  assert.equal(parseCarrierInquiry('Colony, WY', 'Do you have trucks out of there?'), null, 'no lane in the email: not an inquiry');
  assert.equal(parseCarrierInquiry('Colony, WY', 'Need a load from Denver, CO to Dallas, TX'), null, 'a lane that does not start at the subject place');
  const map = { 'AMERI 18347- ATZ': [{ id: '2555749', status: 'OPEN', origCity: 'COLONY', origSt: 'WY', destCity: 'SANGER', destSt: 'TX', pickupTime: '12/15/2026 0800 - 1600' }] };
  assert.equal(findAmeriLoadForInquiry(map, inquiry, new Date(2026, 11, 11)).load.id, '2555749', 'no Monday load: the soonest one (Tuesday)');
});

test('a subject that is only a 7-digit AMERI order number, the lane in the email (12/11 Larry Williams "2555983")', async () => {
  const { parseCarrierInquiry, isCarrierInquiry, isAmeriLoadNumber } = await import('./carrierOffers.js');
  const body = 'Can I get info on your Aladdin, WY to Bentonville, AR for Tuesday?\n\nJoshua Case\nMC#454291';
  const inquiry = parseCarrierInquiry('2555983', body, new Date(2026, 11, 11));
  assert.equal(inquiry.loadId, '2555983');
  assert.equal(inquiry.origCity, 'Aladdin');
  assert.equal(isCarrierInquiry('2555983', body, 'Joshua Case <dispatch3@williamstrucking.net>'), true);
  assert.equal(parseCarrierInquiry('BCO Load Detail for load: - 7059601', 'x'), null, 'a number inside a longer subject is not an AMERI order');
  assert.equal(isAmeriLoadNumber('2555983'), true);
  const map = { 'AMERI 18347- ATZ': [{ id: '2555983', status: 'OPEN', origCity: 'COLONY', origSt: 'WY', destCity: 'BENTONVILLE', destSt: 'AR', pickupTime: '12/15/2026 0800' }] };
  assert.equal(findAmeriLoadForInquiry(map, inquiry, new Date(2026, 11, 11)).load.id, '2555983');
});

test("DAT's subject with the reference in front: 'Ref # 2555145 - Aladdin, WY to Plainview, TX for 12/16' (12/15, bluemoon carrier got no answer)", async () => {
  const { parseCarrierInquiry, parseDatInquirySubject, isCarrierInquiry, findAmeriLoadForInquiry, findLoadIdInSubject } = await import('./carrierOffers.js');
  const subject = 'Ref # 2555145 - Aladdin, WY to Plainview, TX for 12/16';
  const body = 'Pick Up: Aladdin, WY\nDrop Off: Plainview, TX\nTrip Miles: 911 mi\nRef #: 2555145\nFrom load posted on DAT\n\nDetails please\n\nMc1115641';
  assert.deepEqual(parseDatInquirySubject(subject), { origCity: 'Aladdin', origSt: 'WY', destCity: 'Plainview', destSt: 'TX', month: 12, day: 16 });
  assert.deepEqual(parseDatInquirySubject(`Re: ${subject}`).origCity, 'Aladdin');
  assert.equal(parseDatInquirySubject('Ref ID: 1214HER1 - Colony, WY to Hereford, TX for 12/14').origCity, 'Colony');
  assert.equal(findLoadIdInSubject(subject), '2555145');
  assert.equal(isCarrierInquiry(subject, body, 'bluemoon carrier llc <carrier@example.com>'), true);
  const inquiry = parseCarrierInquiry(subject, body, new Date(2026, 11, 15));
  assert.deepEqual(inquiry, { origCity: 'Aladdin', origSt: 'WY', destCity: 'Plainview', destSt: 'TX', month: 12, day: 16, loadId: '2555145' });
  const load = { id: '2555145', status: 'OPEN', origCity: 'COLONY', origSt: 'WY', destCity: 'PLAINVIEW', destSt: 'TX', pickupTime: '12/16/2026 0800 - 1600' };
  const other = { ...load, id: '2555146' };
  assert.equal(findAmeriLoadForInquiry({ 'AMERI 18347- ATZ': [other, load] }, inquiry, new Date(2026, 11, 15)).load.id, '2555145', 'the reference names the exact load');
  // Without the load in the TMS under that number, the lane and day still find it.
  assert.equal(findAmeriLoadForInquiry({ 'AMERI 18347- ATZ': [{ ...load, id: '1216PLA1' }] }, inquiry, new Date(2026, 11, 15)).load.id, '1216PLA1');
});
