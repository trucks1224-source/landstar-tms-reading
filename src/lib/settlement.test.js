import test from 'node:test';
import assert from 'node:assert/strict';
import { odtXmlToText, parseSettlementText, settlementPay, checkSettlement, applySettlement, buildIvanSettlement, unpaidReport, agentUnpaid, mergeUnbilledText, applyPaidIndex } from './settlement.js';

test("SNB pay history: Ivan's 5% (minus DAT on the month's last week) and Daniel's 1%, week by week", async () => {
  const { agentWeeks } = await import('./settlement.js');
  const weeks = [
    { date: '2026-11-21', totals: { SNB: { gross: 26801, commissionRevenue: 18760.32, commission: 1125.61 } } },
    { date: '2026-11-14', totals: { ANQ: { gross: 1, commissionRevenue: 1, commission: 1 } } },
    { date: '2026-11-28' }
  ];
  const settlements = [{ date: '2026-11-28', totals: { SNB: { gross: 7500, commissionRevenue: 5259.52, commission: 315.57 } }, paid: [{ code: 'SNB' }, { code: 'SNB' }, { code: 'ANQ' }] }];
  const list = agentWeeks(weeks, settlements, 'SNB');
  assert.deepEqual(list.map(week => week.date), ['2026-11-28', '2026-11-21'], 'weeks without SNB are left out');
  assert.deepEqual(list[0], { date: '2026-11-28', gross: 7500, commissionRevenue: 5259.52, share: 262.97, dat: 50, net: 212.97, danielCut: 52.6, paidCount: 2 });
  assert.equal(list[1].share, 938.01);
  assert.equal(list[1].dat, 0);
  assert.equal(list[1].danielCut, 187.6);
  const october = agentWeeks([{ date: '2026-10-31', totals: { SNB: { gross: 1, commissionRevenue: 100, commission: 6 } } }], [], 'SNB');
  assert.equal(october[0].dat, 0, 'DAT started in November 2026');
});

test("a teammate's own pay rules: their code is all theirs, sub codes at the percent they set", async () => {
  const { rulesFor } = await import('./settlement.js');
  const settlement = { totals: { ATK: { gross: 5000, commissionRevenue: 4000, commission: 200 }, XYZ: { gross: 3000, commissionRevenue: 2000, commission: 120 } } };
  assert.deepEqual(rulesFor(null, 'atk'), { own: ['ATK'], shares: {} }, 'nothing set yet: their posting code');
  assert.deepEqual(settlementPay(settlement, rulesFor(null, 'ATK')), { parts: [{ code: 'ATK', label: 'ATK', amount: 200 }], total: 200 });
  const rules = rulesFor({ own: ['atk'], shares: { XYZ: 2 } }, 'ATK');
  assert.deepEqual(settlementPay(settlement, rules).parts[1], { code: 'XYZ', label: '2% of XYZ', amount: 40 });
  assert.equal(settlementPay(settlement, rules).total, 240);
  assert.equal(settlementPay({ totals: { ANQ: { commission: 10 }, SNB: { commissionRevenue: 100 } } }).total, 11, "Daniel's rules by default");
});

test('totals with spaces after the $ are read (most weeks were missed before)', () => {
  const totals = parseSettlementText([
    'ANQ $32,371.00 $23,041.60 = $1,152.08',
    'HJK $ 5,200.00 $ 3,951.36 = $  237.08',
    'SNB $16,856.36 $11,498.13 = $  689.88'
  ].join('\n')).totals;
  assert.deepEqual(Object.keys(totals), ['ANQ', 'HJK', 'SNB']);
  assert.deepEqual(totals.SNB, { gross: 16856.36, commissionRevenue: 11498.13, commission: 689.88 });
  assert.equal(totals.HJK.gross, 5200);
});

test("the bot's paid history marks loads paid on older settlements", () => {
  const map = { A: [
    { id: '1', status: 'BOOKED', paramountTracking: { freightBill: '4492905' } },
    { id: '2', status: 'BOOKED', landstarFreightBill: '5' },
    { id: '3', status: 'BOOKED', paramountTracking: { freightBill: '7' }, settlementPaid: { date: 'old' } }
  ] };
  const paid = { 4492905: { date: '2026-11-14', code: 'ANQ', gross: 3000, commissionRevenue: 2000 }, 7: { date: 'new' } };
  const next = applyPaidIndex(map, paid);
  assert.deepEqual(next.A[0].settlementPaid, { date: '2026-11-14', gross: 3000, commissionRevenue: 2000, code: 'ANQ' });
  assert.equal(next.A[1], map.A[1]);
  assert.equal(next.A[2].settlementPaid.date, 'old', 'already marked: kept');
  assert.equal(applyPaidIndex(next, paid), next, 'nothing new: same map');
});

test("a code's unbilled list Jorge resends in the email replaces that code's trips", () => {
  const settlement = { date: '2026-11-28', paid: [], totals: {}, unbilled: [{ code: 'ANQ', freightBill: '1' }, { code: 'SNB', freightBill: 'old' }] };
  const reply = [
    'DATE: 11/28/26 LANDSTAR RANGER,INC. PAGE: 1',
    'TIME: 21:54 Unbilled Trips Report SL607',
    'T564081 SNB 5665760 11-30-26 2788725 LOWES 2429200 24798620 NO NO',
    'T424127 SNB 5323930 11-24-26 1567900 C G ROXANE LLC 2429200 24664307 11-25 11-25',
    '', 'Thanks,', 'JORGE FARINHAS'
  ].join('\n');
  const merged = mergeUnbilledText(settlement, reply);
  assert.deepEqual(merged.unbilled.map(line => `${line.code} ${line.freightBill}`), ['ANQ 1', 'SNB 5665760', 'SNB 5323930']);
  assert.equal(merged.unbilled[2].paperworkIn, '11-25');
  assert.equal(mergeUnbilledText(settlement, 'Thanks!'), settlement, 'no trips in the reply: unchanged');
});

test("each agent's unpaid trips: grouped by code, no money, matched to the agent's own loads", () => {
  const settlement = parseSettlementText(odtXmlToText([
    '<text:p>SNB 4472522 11/10/26 3,306.00 2,689.41</text:p>',
    '<text:p>DATE: 11/21/26 LANDSTAR RANGER,INC. PAGE: 1</text:p>',
    '<text:p>T581136 ANQ 5027039 11-20-26 2495299 PORTOBELLO 2429200 24619012 NO NO</text:p>',
    '<text:p>T572213 SNB 3645747 10-27-26 1716520 HENKEL CORP 593772 572964219 10-29 10-29</text:p>'
  ].join('')));
  const report = unpaidReport(settlement);
  assert.deepEqual(Object.keys(report.byCode).sort(), ['ANQ', 'SNB']);
  assert.doesNotMatch(JSON.stringify(report), /3,306|2689|3306/, 'no pay amounts are shared');
  const ivanLoads = { 'Para 593772 - X': [{ id: '572964219', status: 'BOOKED', driver: 'Luis', deliveryTime: '10/27/2026' }] };
  const mine = agentUnpaid(report, 'snb', ivanLoads);
  assert.equal(mine.length, 1, 'only SNB trips');
  assert.equal(mine[0].load.driver, 'Luis');
  assert.equal(mine[0].flag, 'Paperwork in 10-29, still not paid');
  assert.deepEqual(agentUnpaid(report, '', ivanLoads), []);
  // A newer week without an SNB unbilled page: SNB still comes from 11/21, minus what got paid since.
  const newer = { date: '2026-11-28', paid: [{ code: 'SNB', freightBill: '3645747' }], unbilled: [{ code: 'ANQ', freightBill: '1', deliveryDate: '2026-11-27' }], totals: {} };
  const both = unpaidReport([newer, settlement]);
  assert.deepEqual(both.byCode.ANQ.map(line => line.freightBill), ['1']);
  assert.deepEqual(both.byCode.SNB, [], 'paid on 11/28');
  assert.equal(both.dates.SNB, '2026-11-21');
});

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
  assert.deepEqual(settlementPay(withQnx).parts[1], { code: 'QNX', label: 'QNX', amount: 75 }, 'QNX commission as the settlement shows it (already 11%)');
  assert.equal(settlementPay(withQnx).total, 201.53);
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
  assert.equal(check.waiting.find(line => line.code === 'HJK'), undefined, 'HJK is on hold: left alone');
  assert.equal(unpaidReport(settlement).byCode.HJK, undefined, 'and not shared');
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
  assert.doesNotMatch(buildIvanSettlement(settlement).text + buildIvanSettlement(settlement).html, /Jorge/i, 'it comes from Daniel, never Jorge');
  assert.match(buildIvanSettlement(settlement).text, /Here is your SNB settlement for the week of November 21, 2026\./);
  assert.equal(email.datFee, 0, '11/21 is not the last settlement of November');
  assert.equal(email.net, 134.47);
  const lastOfMonth = buildIvanSettlement({ ...settlement, date: '2026-11-28', totals: { SNB: { gross: 7500, commissionRevenue: 5259.52, commission: 315.57 } } });
  assert.equal(lastOfMonth.yours, 262.97, 'SNB commission minus Daniel 1%');
  assert.equal(lastOfMonth.datFee, 50);
  assert.equal(lastOfMonth.net, 212.97);
  assert.match(lastOfMonth.text, /DAT subscription \(November\): -\$50\.00/);
  assert.match(lastOfMonth.html, /DAT subscription · November/);
  assert.match(lastOfMonth.html, /\$212\.97/);
});

test('adjustment lines under the totals go whole to that code: + adds, - takes off (Daniel 2026-12-06)', async () => {
  const { rulesFor } = await import('./settlement.js');
  const settlement = parseSettlementText([
    'DATE: 12/05/26',
    'SNB $21,810.00 $14,625.39 = $ 877.52',
    'SNB 2887406 12/03/26 - Updtd FB From Agency 12.02      12.02+',
    'SNB 5129285 11/30/26 - Updtd FB From Agency 6.19       6.19+',
    'SNB 5130001 12/01/26 - Chargeback From Agency 25.00    25.00-',
    'ANQ 4532973 12/02/26 - Updtd FB From Agency 3.50       3.50+'
  ].join('\n'));
  assert.equal(settlement.totals.SNB.commission, 877.52, 'the total line is still read');
  assert.equal(settlement.paid.length, 0, 'adjustments are not paid loads');
  assert.deepEqual(settlement.adjustments.map(line => [line.code, line.freightBill, line.amount]),
    [['SNB', '2887406', 12.02], ['SNB', '5129285', 6.19], ['SNB', '5130001', -25], ['ANQ', '4532973', 3.5]]);
  assert.equal(settlement.adjustments[0].text, 'Updtd FB From Agency 12.02');
  const email = buildIvanSettlement(settlement);
  assert.equal(email.adjustments, -6.79, '12.02 + 6.19 - 25.00');
  assert.equal(email.net, Math.round((email.yours - 6.79) * 100) / 100);
  assert.match(email.text, /Adjustment SNB 2887406 \(Updtd FB From Agency 12\.02\): \+\$12\.02/);
  assert.match(email.text, /Adjustment SNB 5130001 \(Chargeback From Agency 25\.00\): -\$25\.00/);
  assert.doesNotMatch(email.text, /4532973/, "Daniel's ANQ adjustment is not on Ivan's statement");
  // Daniel's pay: his ANQ adjustment, none of SNB's.
  const daniel = settlementPay(settlement);
  assert.deepEqual(daniel.parts.find(part => part.label === 'ANQ adjustments'), { code: 'ANQ', label: 'ANQ adjustments', amount: 3.5 });
  assert.equal(daniel.parts.some(part => /SNB adjustments/.test(part.label)), false);
  // Ivan's own view: his adjustments, the charge included.
  assert.equal(settlementPay(settlement, rulesFor(null, 'SNB')).parts.find(part => part.label === 'SNB adjustments').amount, -6.79);
});

test("a sub-agent teammate's own pay: commission - Daniel's 1% - DAT once a month (Ivan's statement)", async () => {
  const { rulesFor, settlementPay } = await import('./settlement.js');
  const rules = rulesFor(null, 'SNB');
  assert.deepEqual(rules.cuts, { SNB: 1 });
  const lastOfMonth = { date: '2026-11-28', totals: { SNB: { commission: 315.57, commissionRevenue: 5260 } } };
  assert.equal(settlementPay(lastOfMonth, rules).total, 212.97, 'matches the 11/28 statement');
  assert.equal(settlementPay({ ...lastOfMonth, date: '2026-11-21' }, rules).total, 262.97, 'no DAT mid-month');
  assert.equal(rulesFor({ own: ['snb'], shares: {} }, 'SNB').cuts.SNB, 1, 'saved rules keep Daniel\'s cut');
  assert.equal(rulesFor(null, 'ATK').cuts, undefined, 'other agents: no cut');
});

test("Ivan's pay history keeps a week whose saved totals lost the SNB line (fresher settlement wins)", async () => {
  const { agentWeeks } = await import('./settlement.js');
  const weeks = [{ date: '2026-11-28', totals: { ANQ: { commission: 131.46 } } }, { date: '2026-11-14', totals: { SNB: { commission: 689.88, commissionRevenue: 11498.13 } } }];
  const settlements = [{ date: '2026-11-28', totals: { ANQ: { commission: 131.46 }, SNB: { commission: 315.57, commissionRevenue: 5260 } }, paid: [] }];
  assert.deepEqual(agentWeeks(weeks, settlements, 'SNB').map(week => [week.date, week.net]), [['2026-11-28', 212.97], ['2026-11-14', 574.9]]);
});

test("a teammate's part of Daniel's settlements: only their code, never ANQ/QNX or on-hold codes", async () => {
  const { sharedSettlements, sharedCode } = await import('./settlement.js');
  assert.equal(sharedCode('snb'), 'SNB');
  assert.equal(sharedCode('ANQ'), '', "Daniel's own code (Olga's too) is never shared");
  assert.equal(sharedCode('HJK'), '', 'on hold');
  assert.equal(sharedCode('AHP'), 'AHP', 'new AHP agent (2026-12-08)');
  const settlements = [{ date: '2026-11-28', totals: { ANQ: { commission: 131.46 }, SNB: { commission: 315.57, commissionRevenue: 5260 } },
    paid: [{ code: 'ANQ', freightBill: '1' }, { code: 'SNB', freightBill: '2' }], unbilled: [{ code: 'SNB', freightBill: '3' }, { code: 'ANQ', freightBill: '4' }] }];
  const weeks = [{ date: '2026-11-14', totals: { ANQ: { commission: 1152.08 }, SNB: { commission: 689.88 } } }, { date: '2026-11-07', totals: { ANQ: { commission: 1 } } }];
  const part = sharedSettlements('SNB', settlements, weeks);
  assert.deepEqual(part.settlements[0].totals, { SNB: { commission: 315.57, commissionRevenue: 5260 } });
  assert.deepEqual(part.settlements[0].paid.map(line => line.freightBill), ['2']);
  assert.deepEqual(part.settlements[0].unbilled.map(line => line.freightBill), ['3']);
  assert.deepEqual(part.weeks.map(week => week.date), ['2026-11-28', '2026-11-14'], 'only weeks with their code');
  assert.equal(JSON.stringify(part).includes('ANQ'), false, "nothing of Daniel's");
  assert.equal(sharedSettlements('ATK', settlements, weeks), null, 'not in these settlements');
});
