import test from 'node:test';
import assert from 'node:assert/strict';
import { isDatResultsText, parseDatResultsText, datRowsToLoads } from './datPaste.js';

// The top of what Daniel copied from DAT on 12/09 (Ctrl+A, Ctrl+C), cut to a few rows.
const COPIED = `Search Loads
Z1,Z2,Z3,Z4,Z5,Z6,Z7,Z8,Z9
Origin
150
DH-O
Destination
150
DH-D
Van HazMat (+3)
Equipment Type*
Refresh
167
Results
+9Similar Results
Sort by
Age
Rate
Trip
Origin
DH-O
Destination
DH-D
Pick Up
EQ
Length
Weight
Capacity
Company
Contact
CS
DTP
3h
–
Factoring
586
Conway, SC
Berlin, NJ
12/10
F
53 ft
47,500 lbs
Full
Coolmore Logistics
(901) 560-8087

97 CS
16 DTP
3h
–
Factoring
832
Blytheville, AR
Prince George, VA
12/10 - 12/11
F
48 ft
45,000 lbs
Full
Coolmore Logistics
(901) 560-8078

97 CS
16 DTP
4h
$1,000
Factoring
202
Chesapeake, VA
Queenstown, MD
12/10
F
48 ft
48,000 lbs
Full
Coolmore Logistics
(901) 286-8564

97 CS
16 DTP
4h
–
Factoring
421
Mascoutah, IL
Greenville, MS
12/11
V
48 ft
42,000 lbs
Full
Coolmore Logistics
mark.k@coolmorelogistics.com

97 CS
16 DTP
4h
–
Factoring
421
Mascoutah, IL
Greenville, MS
12/11
V
48 ft
42,000 lbs
Full
Coolmore Logistics
(901) 235-0434
97 CS
16 DTP
4h
–
Factoring
355
Paramount, CA
San Jose, CA
12/10
V
53 ft
24,000 lbs
Full
Other Broker Inc
(555) 000-0000
97 CS
16 DTP

COLLAPSE`;

const now = Date.parse('2026-12-09T23:00:00Z');

test('DAT\'s copied results are recognized', () => {
  assert.equal(isDatResultsText(COPIED), true);
  assert.equal(isDatResultsText('Para list\n2294313 Bartow FL'), false);
});

test('each row is read: lane, pickup day(s), equipment, length, weight, trip, rate, company, contact', () => {
  const { rows, skipped } = parseDatResultsText(COPIED);
  assert.equal(skipped, 0);
  assert.equal(rows.length, 6);
  assert.deepEqual(rows[0], { age: '3h', rate: '', trip: '586', origin: { city: 'Conway', state: 'SC' }, destination: { city: 'Berlin', state: 'NJ' },
    pickup: '12/10', eq: 'F', length: '53', weight: '47500', company: 'Coolmore Logistics', contact: '(901) 560-8087' });
  assert.equal(rows[1].pickup, '12/10 - 12/11');
  assert.equal(rows[2].rate, '1000');
  assert.equal(rows[3].contact, 'mark.k@coolmorelogistics.com');
});

test('loads for one company; the same load from two dispatchers is one load; pasting again gives the same ids', () => {
  const { rows } = parseDatResultsText(COPIED);
  const loads = datRowsToLoads(rows, { company: 'Coolmore Logistics', now });
  assert.equal(loads.length, 4, 'Mascoutah -> Greenville twice is one load; the other broker is left out');
  assert.equal(loads[0].pickupTime, '12/10/2026 0800 - 1600');
  assert.equal(loads[1].pickupTime, '12/10/2026 0800 - 12/11/2026 1600');
  assert.equal(loads[2].rateInput, '1000');
  assert.equal(loads[2].rateSource, 'dat-screenshot');
  assert.equal(loads[0].miles, '586');
  assert.equal(loads[0].weight, '47500 lbs');
  assert.equal(loads[0].fromDat, true);
  assert.match(loads[0].notes, /Posted by Coolmore Logistics \(901\) 560-8087 · 53 ft/);
  assert.deepEqual(datRowsToLoads(rows, { company: 'Coolmore Logistics', now }).map(load => load.id), loads.map(load => load.id));
  assert.equal(datRowsToLoads(rows, { now }).length, 5, 'no company: every company');
});
