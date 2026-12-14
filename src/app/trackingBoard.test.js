import test from 'node:test';
import assert from 'node:assert/strict';
import { trackingIssues, trackingProblems, offerTrackingLinkAgain, draftsWithoutCard, oldDeliveredLoads } from './trackingBoard.js';

const NOW = new Date(2026, 11, 11, 17, 0).getTime();
const booked = extra => ({ id: '2294313', status: 'BOOKED', truck: '437029', driver: 'Mike', pickupTime: '12/11/2026 0800', deliveryTime: '12/14/2026 0800 - 1600', paramountTracking: { freightBill: '1' }, ...extra });

test('tracking problems: what keeps each booked load from being tracked, worst first (12/11 "All")', () => {
  assert.deepEqual(trackingIssues('Para 1522166 - HAZ', booked(), NOW), []);
  assert.match(trackingIssues('Para 1522166 - HAZ', booked({ id: 'MANUAL-1797011725725-g3x3sddw' }), NOW)[0].text, /No Paramount order #/);
  assert.match(trackingIssues('Nolan 965974 - FLAT', booked({ id: 'D9' }), NOW)[0].text, /No NTG load #/);
  assert.deepEqual(trackingIssues('Nolan 965974 - FLAT', booked({ id: 'D9', datReference: '9901774' }), NOW), []);
  const skipped = booked({ paramountTracking: { freightBill: '1', emails: { initial: { at: 'x', skipped: true } } } });
  assert.equal(trackingIssues('COOLM 2698845 - FLAT', skipped, NOW)[0].fix, 'resendLink');
  assert.deepEqual(trackingIssues('AMERI 18347- ATZ', skipped, NOW), [], 'AMERI gets no tracking emails: nothing to send');
  assert.match(trackingIssues('Para 1522166 - HAZ', booked({ trackingStage: 'Loaded', paramountTracking: { freightBill: '1', lastLocationAt: new Date(NOW - 6 * 3600000).toISOString() } }), NOW)[0].text, /No GPS location for 6 hours/);
  assert.match(trackingIssues('Para 1522166 - HAZ', booked({ deliveryTime: '12/09/2026 0800 - 1600', trackingStage: 'Loaded', paramountTracking: { freightBill: '1', lastLocationAt: new Date(NOW).toISOString() } }), NOW)[0].text, /Delivery date passed/);
  assert.match(trackingIssues('Para 1522166 - HAZ', booked({ trackingStage: 'Delivered', paramountTracking: { freightBill: '1', deliveryConfirmedAt: new Date(NOW - 30 * 3600000).toISOString() } }), NOW)[0].text, /no POD yet/);
  assert.deepEqual(trackingIssues('Para 1522166 - HAZ', booked({ status: 'OPEN', id: 'MANUAL-1' }), NOW), []);
  const list = trackingProblems([
    { customer: 'COOLM 2698845 - FLAT', load: skipped },
    { customer: 'Para 1522166 - HAZ', load: booked({ id: 'MANUAL-2' }) },
    { customer: 'Para 1522166 - HAZ', load: booked() }
  ], NOW);
  assert.deepEqual(list.map(item => item.load.id), ['MANUAL-2', '2294313'], 'red first; loads with no problem are left out');
  const again = offerTrackingLinkAgain(skipped);
  assert.equal(again.paramountTracking.emails.initial, undefined);
  assert.equal(again.paramountTracking.linkOffers, 1);
  assert.equal(offerTrackingLinkAgain(again).paramountTracking.linkOffers, 2);
});

test('the problems list shows only his own loads, not Ivan\'s SNB ones (12/11)', () => {
  const late = { id: '1', status: 'BOOKED', truck: '437029', pickupTime: '12/08/2026 0800', deliveryTime: '12/09/2026 0800', paramountTracking: { freightBill: '1' } };
  const list = trackingProblems([{ customer: 'R X O 2429200 - SNB', load: late }, { customer: 'R X O 2429200 - Flat', load: late }], NOW);
  assert.deepEqual(list.map(item => item.customer), ['R X O 2429200 - Flat']);
});

test('a skipped tracking link is no problem once a later update went out (it carries the link) (12/12)', () => {
  const load = { id: '66061168', status: 'BOOKED', truck: '433225', driver: 'Lazerick', pickupTime: '12/11/2026 0800', deliveryTime: '12/14/2026 0800 - 1600',
    paramountTracking: { freightBill: '6803993', emails: { initial: { at: 'x', skipped: true }, arrived: { at: 'y' }, location: { at: 'z' } } } };
  assert.deepEqual(trackingIssues('COOLM 2698845 - FLAT', load, NOW).filter(issue => issue.fix === 'resendLink'), []);
});

test('teammates\' own lists (SNB, and AHP and HJK from 12/14) are not his loads', async () => {
  const { isTeammateList } = await import('../lib/teamAdmin.js');
  for (const name of ['R X O 2429200 - SNB', 'CH 593772 - SNB', 'R X O 2429200 - AHP', 'R X O 2429200 - HJK']) assert.equal(isTeammateList(name), true, name);
  for (const name of ['R X O 2429200 - VAN', 'AMERI 18347- ATZ', 'CH 593772- Atz H', 'Para 1522166 - HAZ', 'COOLM 2698845 - FLAT']) assert.equal(isTeammateList(name), false, name);
  const late = { id: '1', status: 'BOOKED', truck: '437029', pickupTime: '12/08/2026 0800', deliveryTime: '12/09/2026 0800', paramountTracking: { freightBill: '1' } };
  assert.deepEqual(trackingProblems([{ customer: 'R X O 2429200 - AHP', load: late }, { customer: 'R X O 2429200 - Flat', load: late }], NOW).map(item => item.customer), ['R X O 2429200 - Flat']);
});

test('a waiting tracking email whose load has no card is still found (12/14 "1 tracking email to send but nothing I see")', () => {
  const entries = [{ customer: 'R X O 2429200 - VAN', load: { id: '111' } }];
  const drafts = [
    { id: 'a', kind: 'initial', customer: 'R X O 2429200 - VAN', loadId: '111' },
    { id: 'b', kind: 'driverEta', customer: 'R X O 2429200 - VAN', loadId: '222' },
    { id: 'c', kind: 'initial', customer: 'COOLM 1 - VAN', loadId: '111' },
    { id: 'd', kind: 'carrierOffer', customer: 'X', loadId: '9' },
    { id: 'e', kind: 'ameriAvailability', customer: 'X', loadId: '9' }
  ];
  assert.deepEqual(draftsWithoutCard(drafts, entries).map(draft => draft.id), ['b', 'c']);
  assert.deepEqual(draftsWithoutCard([], entries), []);
});

test('a load Clarity stopped showing while the others are still read is a red problem (12/14 RXO Flat #24953230)', () => {
  const now = new Date(2026, 11, 14, 7, 40).getTime();
  const fresh = now - 5 * 60000;
  const base = { status: 'BOOKED', truck: '580911', pickupTime: '12/14/2026 1200 - 1500', deliveryTime: '12/15/2026 0800' };
  const entries = [
    { customer: 'R X O 2429200 - Flat', load: { ...base, id: '1', paramountTracking: { freightBill: '7227166', checkedAt: now - 60 * 3600000 } } },
    { customer: 'R X O 2429200 - Flat', load: { ...base, id: '2', paramountTracking: { freightBill: '7048341', checkedAt: fresh } } },
    { customer: 'R X O 2429200 - Flat', load: { ...base, id: '3', pickupTime: '12/18/2026 0800', deliveryTime: '12/19/2026 0800', paramountTracking: { freightBill: '7', checkedAt: now - 60 * 3600000 } } }
  ];
  const problems = trackingProblems(entries, now);
  assert.deepEqual(problems.map(item => item.load.id), ['1'], 'only the load picking up soon; a fresh one and a far-off one are fine');
  assert.match(problems[0].issues[0].text, /Clarity has not shown this load for 2 days \(freight bill 7227166, truck 580911\)/);
  assert.equal(problems[0].issues[0].level, 'red');
  // Nothing read for hours (the bot is off overnight): no load is singled out.
  const allOld = entries.slice(0, 1).concat([{ ...entries[1], load: { ...entries[1].load, paramountTracking: { freightBill: '7048341', checkedAt: now - 59 * 3600000 } } }]);
  assert.deepEqual(trackingProblems(allOld, now), []);
});

test('old delivered loads with no POD are found for the clear button', () => {
  const now = new Date(2026, 11, 14, 8).getTime();
  const entries = [
    { customer: 'A', load: { id: '1', trackingStage: 'Delivered', deliveryTime: '12/02/2026 0730 - 1200' } },
    { customer: 'A', load: { id: '2', trackingStage: 'Delivered', deliveryTime: '12/10/2026 0900' } },
    { customer: 'A', load: { id: '3', trackingStage: 'Delivered', deliveryTime: '12/02/2026 0900', paperworkReceivedAt: '2026-12-03T10:00:00Z' } },
    { customer: 'A', load: { id: '4', trackingStage: 'Loaded', deliveryTime: '12/02/2026 0900' } }
  ];
  assert.deepEqual(oldDeliveredLoads(entries, now).map(({ load }) => load.id), ['1']);
});
