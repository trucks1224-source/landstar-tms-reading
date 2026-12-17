const test = require('node:test');
const assert = require('node:assert/strict');
const { parseParamountRateCon } = require('./ratecon');

// Text read (OCR) from a real Paramount Load Confirmation, page 1 (rates left out).
const ocrText = "Paramount Logistics\nParamount Transportation Logistics Svcs Page 1\n315 NE 14th Street\nOcala, FL 34470\n877-510-9133 239-267-1910 Load Confirmation 2282980\nCarrier: LANDSTAR RANGER Contact: DANIEL URDANETA\nJACKSONVILLE FL 32224 Phone: 484-650-8300\nDate: 11/06/2026 Fax:\nOrder Order: 2282980 Commodity: Construction & Building Supplies / Materials\nMiles: 323.0 Weight: 40324.3 LB\nTemp: Trailer: Van Hazmat (DAT)\nBOL: 3001098403 Reference: ~~ 873200001\nCustoms Broker Info:\nPU1 Name: Martinsburg Distribution Center-- Date: 11/07/2026 1400\nAddress: 891 Auto Parts Place 11/07/2026 2345\nMartinsburg WV 25403 Driver Load: No driver loading or unload\nReference number: CR ©\nReference number: CR 0104081771\nReference number: CR Y\nReference number: PO 001294823\nReference number: TN 873200001\nS02 Name: SPECTRUM PAINT KNIGHTDALE Date: 11/09/2026 0000\nAddress: 520 HINTON OAKS BLVD 11/09/2026 2359\nKNIGHTDALE NC 27545 Driver Load: No driver loading or unload\nReference number: CR ©\nReference number: CR 0104081771\nReference number: CR Y\nReference number: PO 001294823\n";

test('reads order, BOL, reference and both stops from a Paramount rate confirmation', () => {
  const r = parseParamountRateCon(ocrText);
  assert.equal(r.error, undefined);
  assert.equal(r.order, '2282980');
  assert.equal(r.pickup.name, 'Martinsburg Distribution Center');
  assert.equal(r.pickup.address, '891 Auto Parts Place');
  assert.deepEqual([r.pickup.city, r.pickup.state, r.pickup.zip], ['Martinsburg', 'WV', '25403']);
  assert.deepEqual(r.pickup.early, { date: '11/07/2026', time: '14:00' });
  assert.deepEqual(r.pickup.late, { date: '11/07/2026', time: '23:45' });
  assert.equal(r.pickup.comments, 'BOL number 300-109-8403\nreference number 873200001');
  assert.deepEqual([r.drop.name, r.drop.address, r.drop.city, r.drop.state, r.drop.zip], ['SPECTRUM PAINT KNIGHTDALE', '520 HINTON OAKS BLVD', 'KNIGHTDALE', 'NC', '27545']);
  assert.deepEqual(r.drop.late, { date: '11/09/2026', time: '23:59' });
  assert.equal(r.drop.comments, '');
});

test('says what it could not read instead of guessing', () => {
  assert.match(parseParamountRateCon('Load Confirmation 2282980\nnothing else').error, /pickup, delivery/);
});

test('a misread date ("1170972026") and an empty Reference are handled', () => {
  const r = parseParamountRateCon("Paramount Logistics\nParamount Transportation Logistics Svcs Page 1\n315 NE 14th Street\nOcala, FL 34470\n877-510-9133 239-267-1910 Load Confirmation 2282514\nCarrier: LANDSTAR RANGER Contact: DANIEL URDANETA\nJACKSONVILLE FL 32224 Phone: 484-650-8300\nDate: 11/06/2026 Fax:\nOrder Order: 2282514 Commodity: DIMETHRYL SULFOXIDE\nMiles: 781.0 Weight: 20723.0 LB\nTemp: Trailer: Van (DAT)\nBOL: EGLV142603334817 Reference:\nCustoms Broker Info:\nPU1 Name: CODA LOGISTICS Date: 11/06/2026 0800\nAddress: 1501 WEST EDGAR ROAD MAN DOCR 7 11/06/2026 1500\nLINDEN NJ 07036 Driver Load: No driver loading or unload\nS02 Name: OAKWOOD PRODUCTS Date: 1170972026 0800\nAddress: 280 COMMERCIAL DRIVE 11/09/2026 1700\nESTILL SC 29918 Driver Load: No driver loading or unload\n");
  assert.equal(r.error, undefined);
  assert.equal(r.reference, '', 'empty Reference: nothing from the next line');
  assert.equal(r.pickup.comments, 'BOL number EGLV142603334817');
  assert.deepEqual(r.drop.early, { date: '11/09/2026', time: '08:00' });
  assert.deepEqual(r.drop.late, { date: '11/09/2026', time: '17:00' });
  assert.deepEqual([r.drop.city, r.drop.state, r.drop.zip], ['ESTILL', 'SC', '29918']);
});

test('a misread "Date:" and stop label still give the stops (Para 2298548 / 2298550, 12/16)', () => {
  const { parseParamountRateCon } = require('./ratecon');
  const text = `Order: 2298550\nPU1 Name: BIRDSONG Sate: 12/18/2026 0800\nAddress: 608 East Main Street 12/18/2026 0800\nCOLQUITT GA 39837 Driver Load: No\nS502 Name: CARDINAL PROFESSIONAL PRODUCT ate: 12/18/2026 0800\nAddress: 160 TRADD ST 12/18/2026 1700\nSPARTANBURG SC 29301 Driver Load: No\nPayment Carrier Freight Pay: $1.00`;
  const parsed = parseParamountRateCon(text);
  assert.equal(parsed.error, undefined);
  assert.equal(parsed.pickup.name, 'BIRDSONG');
  assert.deepEqual(parsed.pickup.early, { date: '12/18/2026', time: '08:00' });
  assert.equal(parsed.drop.name, 'CARDINAL PROFESSIONAL PRODUCT');
  assert.deepEqual(parsed.drop.late, { date: '12/18/2026', time: '17:00' });
});

test('an empty BOL box does not take the next word as the BOL (2298550, 12/16)', () => {
  const { parseParamountRateCon } = require('./ratecon');
  assert.equal(parseParamountRateCon('Order: 2298550\nBOL: Reference: \n').bol, '');
  assert.equal(parseParamountRateCon('Order: 2298548\nBOL: 259664 Reference:\n').bol, '259664');
});

test('Para rate confirmation: the bot PC reads the SO2 stop label as 802 (2298550, 12/17)', () => {
  const text = `Order: 2298550\nPU1 Name: BIRDSONG Date: 12/18/2026 0800\nAddress: 808 East Main Street 12/18/2026 0800\nCOLQUITT GA 39837 Driver Load: No driver loading or unload\n802 Name: CARDINAL PROFESSIONAL PRODUCT Date: 12/18/2026 0800\nAddress: 160 TRADD ST 12/18/2026 1700\nSPARTANBURG SC 29301 Driver Load: No driver loading or unload\nPayment Carrier Freight Pay: $1.00`;
  const parsed = parseParamountRateCon(text);
  assert.equal(parsed.error, undefined);
  assert.equal(parsed.pickup.city, 'COLQUITT');
  assert.equal(parsed.drop.name, 'CARDINAL PROFESSIONAL PRODUCT');
  assert.equal(parsed.drop.zip, '29301');
  assert.equal(parsed.drop.late.time, '17:00');
});

test('12/17 AMERI: every BOL and reference number goes on the pickup, slashes and two values included', () => {
  const stops = '\nPU1 Name: AMERICAN COLLOID Date: 12/18/2026 0800\nAddress: 92 HWY 37\nLOVELL WY 82431 Contact:\nS02 Name: SHIPPER TWO Date: 12/21/2026 0800\nAddress: 1 MAIN ST\nTACOMA WA 98421 Contact:\nPayment Carrier Freight Pay: $1.00';
  const one = parseParamountRateCon(`Load Confirmation 2556294\nOrder: 2556294 Commodity: BENTONITE\nBOL: 60031101 Reference: 003/2569${stops}`);
  assert.equal(one.bol, '60031101');
  assert.equal(one.reference, '003/2569');
  assert.match(one.pickup.comments, /^BOL number 60031101\nreference number 003\/2569$/);
  const two = parseParamountRateCon(`Order: 2556295\nBOL: 60031101, 60031102 Reference: 003/2569, 004/2570${stops}`);
  assert.equal(two.bol, '60031101, 60031102');
  assert.equal(two.reference, '003/2569, 004/2570');
  const none = parseParamountRateCon(`Order: 2298550\nBOL: Reference:${stops}`);
  assert.equal(none.bol, '');
  assert.equal(none.reference, '');
});

test('12/17 AMERI: a delivery number or appointment in the carrier instructions goes on the delivery stop', () => {
  const { deliveryNotes } = require('./ratecon');
  assert.deepEqual(deliveryNotes('Carrier Instructions and Requirements: This form must be completed\nDelivery # 4587123 appt 12/21 0930\nPlease Sign: Daniel'),
    ['Delivery number 4587123', 'Delivery # 4587123 appt 12/21 0930']);
  assert.deepEqual(deliveryNotes('Carrier Instructions and Requirements: x\nAMERICAN COLLOID - Driver must call 24 hrs before delivery 253.627.3767 for appointment, hours are\nPlease Sign: x'),
    ['AMERICAN COLLOID - Driver must call 24 hrs before delivery 253.627.3767 for appointment, hours are']);
  assert.deepEqual(deliveryNotes('no instructions here'), []);
});

test('12/17 AMERI 2555744: "give to DC 13541599" is the delivery number; two BOLs and references with ; all go on the pickup', () => {
  const { deliveryNotes } = require('./ratecon');
  const page2 = 'Carrier Instructions and Requirements: This form must be completed and returned before driver can be loaded.\nAMERICAN COLLOID WEST - SHIPS WITH 50501037\nAMERICAN COLLOID WEST - Loading Hours: Monday-Friday 0600 to 2300. Saturday loading hours 0600 to\n1200.\nAMERICAN COLLOID WEST - SHIPS WITH 50500981\nWALMART 6026R REG - WALMRECA: *You must pick up and deliver as scheduled so as to avoid an early/late\nfee of $325.00*\nWALMART 6026R REG - give to DC 13541599';
  assert.deepEqual(deliveryNotes(page2), ['Delivery number 13541599']);
  assert.deepEqual(deliveryNotes('Carrier Instructions and Requirements: x\nACME - give to Walmart 778899'), ['Delivery number 778899']);
  const stops = '\nPU1 Name: AMERICAN COLLOID Date: 12/18/2026 0600\nAddress: 692 US HWY 212 W 12/18/2026 2300\nCOLONY WY 82710 Contact:\nSO2 Name: WALMART 6026R REG Date: 12/19/2026 0800\nAddress: 1 MAIN ST\nRED BLUFF CA 96080 Contact:\nPayment Carrier Freight Pay: $1.00';
  const r = parseParamountRateCon(`Order: 2555744\nBOL: 50500981;50501037 Reference: 1235503073;1835570787${stops}`);
  assert.match(r.pickup.comments, /^BOL number 50500981;50501037\nreference number 1235503073;1835570787$/);
});
