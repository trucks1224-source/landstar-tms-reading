import test from 'node:test';
import assert from 'node:assert/strict';
import { odtXmlToText, parseSettlementText, settlementPay, checkSettlement, applySettlement, buildIvanSettlement } from './settlement.js';

// Shaped like Jorge's settlement (made-up numbers).
const xml = [
  '<text:p>C O M M I S S I O N / I N C E N T I V E D E T A I L</text:p>',
  '<text:p>ANQ 4532973<text:s text:c="3"/>11/10/26 950.00 611.34</text:p>',
  '<text:p>ANQ 4999999 11/12/26 1,600.00 1,381.40 </text:p>',
  '<text:p>SNB 4472522 11/10/26 3,306.00 2,689.41</text:p>',
  '<text:p>ANQ $2,550.00 $1,992.74 = $99.64</text:p>',
  '<text:p>SNB $3,306.00 $2,689.41 = $161.36</text:p>',
  '<text:p>DATE: 11/21/26 LANDSTAR RANGER,INC. PAGE: 1</text:p>',
  '<text:p>T568374 ANQ 1255096 10-02-26 2655446 U S 28 DRUM SHIPM 1522166 2266388 10-07 10-07</text:p>',
  '<text:p>T581136 ANQ 5027039 11-20-26 2495299 PORTOBELLO 2429200 24619012 NO NO</text:p>',
  '<text:p>T432082 ANQ 5526056 11-24-26 1950354 CUMMINS INC 2429200 N/A NO NO</text:p>',
  '<text:p>T433200 HJK 2807505 10-16-26 1919247 REO PROCESSING 593772 570499700 NO</text:p>'
].join('');

test("Jorge's settlement is read: paid loads, totals, unpaid trips", () => {
  const settlement = parseSettlementText(odtXmlToText(xml));
  assert.equal(settlement.date, '2026-11-21');
  assert.equal(settlement.paid.length, 3);
  assert.deepEqual(settlement.paid[1], { code: 'ANQ', freightBill: '4999999', date: '2026-11-12', gross: 1600, commissionRevenue: 1381.4 });
  assert.deepEqual(settlement.totals.SNB, { gross: 3306, commissionRevenue: 2689.41, commission: 161.36 });
  assert.equal(settlement.unbilled.length, 4);
  assert.deepEqual(settlement.unbilled[0], { unit: 'T568374', code: 'ANQ', freightBill: '1255096', deliveryDate: '2026-10-02', shipper: 'U S 28 DRUM SHIPM', billTo: '1522166', billOfLading: '2266388', paperworkIn: '10-07' });
  assert.equal(settlement.unbilled[2].billOfLading, '', 'N/A');
  assert.equal(settlement.unbilled[3].paperworkIn, '');
  assert.deepEqual(settlementPay(settlement), {
    parts: [{ code: 'ANQ', label: 'ANQ', amount: 99.64 }, { code: 'SNB', label: '1% of SNB', amount: 26.89 }], total: 126.53
  }, 'all of ANQ + 1% of SNB commission revenue');
  const withQnx = { totals: { ...settlement.totals, QNX: { gross: 2000, commissionRevenue: 1500, commission: 75 } } };
  assert.deepEqual(settlementPay(withQnx).parts[2], { code: 'QNX', label: '11% of QNX', amount: 165 }, '11% of QNX commission revenue');
  assert.equal(settlementPay(withQnx).total, 291.53);
});

test('matched to the TMS: paid, waiting with flags, booked loads on neither list; saved on the loads', () => {
  const settlement = parseSettlementText(odtXmlToText(xml));
  const map = {
    'R X O 2429200 - VAN': [
      { id: '24466147', status: 'BOOKED', driver: 'Ismael', paramountTracking: { freightBill: '4532973' }, deliveryTime: '11/11/2026' },
      { id: '24619012', status: 'BOOKED', driver: 'Demarcus', deliveryTime: '11/20/2026' },
      { id: '24531224', status: 'BOOKED', driver: 'Fred', paramountTracking: { freightBill: '4519171' }, deliveryTime: '11/08/2026' },
      { id: '24999999', status: 'BOOKED', driver: 'New', paramountTracking: { freightBill: '5800000' }, deliveryTime: '11/19/2026' }
    ]
  };
  const check = checkSettlement(settlement, map);
  assert.equal(check.paid[0].load.driver, 'Ismael');
  assert.equal(check.paid[1].load, undefined, 'not in the TMS');
  const demarcus = check.waiting.find(line => line.freightBill === '5027039');
  assert.equal(demarcus.load.driver, 'Demarcus', 'found by the order # (bill of lading) and customer #');
  assert.equal(demarcus.flag, '', 'delivered yesterday: nothing to flag yet');
  assert.equal(check.waiting[0].flag, 'Paperwork in 10-07, still not paid');
  assert.equal(check.waiting.find(line => line.code === 'HJK').flag, 'No paperwork, 36 days after delivery');
  assert.deepEqual(check.missing.map(item => item.load.driver), ['Fred'], 'delivered 2 days before: not missing yet');
  const saved = applySettlement(map, check)['R X O 2429200 - VAN'];
  assert.deepEqual(saved[0].settlementPaid, { date: '2026-11-21', gross: 950, commissionRevenue: 611.34, code: 'ANQ' });
  assert.equal(saved[1].landstarFreightBill, '5027039');
  assert.deepEqual(checkSettlement(settlement, { 'R X O 2429200 - VAN': saved }).missing.map(item => item.load.driver), ['Fred']);
  const again = applySettlement({ 'R X O 2429200 - VAN': saved }, checkSettlement(settlement, { 'R X O 2429200 - VAN': saved }));
  assert.equal(again['R X O 2429200 - VAN'], saved, 'nothing new to save');
});

test("Ivan's settlement: only SNB lines, his 5%, unpaid SNB trips", () => {
  const settlement = parseSettlementText(odtXmlToText(xml + '<text:p>T572213 SNB 3645747 10-27-26 1716520 HENKEL CORP 593772 572964219 10-29 10-29</text:p>'));
  const email = buildIvanSettlement(settlement, { note: 'Great week! <thanks>' });
  assert.equal(email.to, 'ivan.lopez@landstarmail.com');
  assert.equal(email.subject, 'SNB Settlement Statement · November 21, 2026');
  assert.match(email.text, /SNB 4472522 · 11\/10 · gross \$3,306\.00 · commission revenue \$2,689\.41/);
  assert.match(email.text, /Your 5%: \$134\.47/);
  assert.match(email.text, /SNB 3645747 · delivered 10\/27 · HENKEL CORP · paperwork in 10-29/);
  assert.match(email.html, /SNB Settlement Statement/);
  assert.match(email.html, /\$134\.47/);
  assert.match(email.html, /Great week! &lt;thanks&gt;/, 'the note is escaped');
  assert.match(email.html, /25 days ago/, 'delivered 10/27, settlement 11/21');
  assert.doesNotMatch(email.text + email.html, /ANQ|4532973/, 'nothing from Daniel’s own loads');
});
