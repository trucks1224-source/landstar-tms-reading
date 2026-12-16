import assert from 'node:assert/strict';
import test from 'node:test';
import { customerAccounts, customerShortName, massPlan, describeMassPlan } from './massPost.js';

const brokers = ['Para 1522166 - ATZ', 'R X O 2429200 - VAN', 'AMERI 18347- ATZ', 'R X O 2429200 - Haz', 'R X O 2429200 - SNB', 'Nolan 965974 - VAN', 'AMERI 18347- ATZ - FLAT', 'Square'];
const load = (id, extra = {}) => ({ id, status: 'OPEN', ...extra });
const ordersMap = {
  'R X O 2429200 - VAN': [load('1'), load('2', { status: 'BOOKED' }), load('3', { landstarPosting: { code: 'ANQ' } })],
  'R X O 2429200 - Haz': [load('4', { landstarPosting: { code: 'ANQ' } })],
  'R X O 2429200 - SNB': [load('5', { landstarPosting: { code: 'SNB' } }), load('6')],
  'AMERI 18347- ATZ': [load('7')],
  'AMERI 18347- ATZ - FLAT': [load('8'), load('9')],
  Square: [load('10')]
};
const open = item => item.status === 'OPEN';

test('the whole customer: every account that shares its name and number (Daniel 12/16)', () => {
  assert.deepEqual(customerAccounts(brokers, 'R X O 2429200 - Haz').map(a => a.tag), ['VAN', 'Haz', 'SNB']);
  assert.deepEqual(customerAccounts(brokers, 'AMERI 18347- ATZ').map(a => a.name), ['AMERI 18347- ATZ', 'AMERI 18347- ATZ - FLAT']);
  assert.deepEqual(customerAccounts(brokers, 'Square'), [{ name: 'Square', tag: '' }], 'a customer with one account');
  assert.deepEqual(customerAccounts(brokers, ''), []);
  assert.equal(customerShortName('R X O 2429200 - VAN'), 'RXO');
  assert.equal(customerShortName('AMERI 18347- ATZ - FLAT'), 'AMERI');
});

test('Post all covers every account of the customer, whichever one is open', () => {
  const plan = massPlan({ brokers, selected: 'R X O 2429200 - Haz', ordersMap, pick: open });
  assert.equal(plan.label, 'RXO');
  assert.deepEqual(plan.accounts.map(a => [a.tag, a.loads.map(l => l.id)]), [['VAN', ['1', '3']], ['Haz', ['4']], ['SNB', ['5', '6']]]);
  assert.equal(plan.total, 5);
  assert.equal(describeMassPlan(plan), '• VAN: 2\n• Haz: 1\n• SNB: 2');
});

test("a list a teammate's TMS posts under their own code is left to them, and the question says so", () => {
  const plan = massPlan({ brokers, selected: 'R X O 2429200 - VAN', ordersMap, pick: item => Boolean(item.landstarPosting), postedByOthers: name => / - SNB$/.test(name) });
  assert.deepEqual(plan.accounts.map(a => [a.tag, a.loads.length]), [['VAN', 1], ['Haz', 1], ['SNB', 0]]);
  assert.equal(plan.total, 2);
  assert.deepEqual(plan.others, ['SNB']);
  assert.match(describeMassPlan(plan), /• VAN: 1\n• Haz: 1\nNot included: SNB \(posted from a teammate's TMS/);
});

test('a customer with one account works as before: its own name, no list of accounts', () => {
  const plan = massPlan({ brokers, selected: 'Square', ordersMap, pick: open });
  assert.equal(plan.label, 'Square');
  assert.equal(plan.total, 1);
  assert.equal(describeMassPlan(plan), '');
});

test('Post all leaves out loads already on Landstar (Daniel 12/16)', async () => {
  const { isOnLandstar } = await import('./massPost.js');
  assert.equal(isOnLandstar({}), false, 'never exported');
  assert.equal(isOnLandstar({ landstarExportedAt: '2026-12-16T15:00:00Z' }), true, 'exported, waiting or confirmed');
  assert.equal(isOnLandstar({ landstarExportedAt: '2026-12-16T15:00:00Z', landstarOffBoardAt: '2026-12-16T16:00:00Z' }), false, 'fell off the board since');
  assert.equal(isOnLandstar({ landstarExportedAt: '2026-12-16T17:00:00Z', landstarOffBoardAt: '2026-12-16T16:00:00Z' }), true, 'posted again after it fell off');
  assert.equal(isOnLandstar({ landstarExportedAt: '2026-12-16T15:00:00Z', landstarRemoval: { state: 'removed', at: '2026-12-16T16:00:00Z' } }), false, 'taken off');
});
