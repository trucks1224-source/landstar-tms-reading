import test from 'node:test';
import assert from 'node:assert/strict';
import { instantAction, instantCommand, instantSearch } from './instantCommand.js';
import { withSearchResults } from '../lib/assistantActions.js';

const orders = {
  'R X O 2429200 - Flat': [
    { id: '24972030', status: 'OPEN', origCity: 'CANTON', origSt: 'OH', destCity: 'YORK', destSt: 'PA', pickupTime: '12/14/2026 1100 - 1200', landstarLoadId: '194017365' },
    { id: '24948005', status: 'BOOKED', origCity: 'DALLAS', origSt: 'TX', destCity: 'MIAMI', destSt: 'FL', pickupTime: '12/12/2026 0800' }
  ],
  'AMERI 18347- ATZ': [{ id: '1214HER1', status: 'OPEN', origCity: 'COLONY', origSt: 'WY', destCity: 'SANGER', destSt: 'TX', pickupTime: '12/12/2026 0800' }]
};

test('one clear command on one load is understood at once (12/11 "make my assistant faster")', () => {
  const post = instantAction(orders, 'Post 24972030');
  assert.equal(post.action.type, 'post_load');
  assert.equal(post.action.loadId, '24972030');
  assert.equal(post.action.customer, 'R X O 2429200 - Flat');
  assert.equal(post.found.load.destCity, 'YORK');
  assert.equal(instantAction(orders, 'please post load number 24 972 030 on Landstar.').action.loadId, '24972030', 'a number said with pauses');
  assert.equal(instantAction(orders, 'put 24972030 back on Landstar').action.type, 'post_load');
  assert.equal(instantAction(orders, 'take 24972030 off Landstar').action.type, 'unpost_load');
  assert.equal(instantAction(orders, 'unpost 24972030').action.type, 'unpost_load');
  assert.equal(instantAction(orders, 'cancel 24972030').action.type, 'delete_load');
  const rate = instantAction(orders, 'set 24972030 to $2,500');
  assert.deepEqual([rate.action.type, rate.action.rate], ['set_rate', '2500']);
  assert.equal(instantAction(orders, 'change the rate on 24972030 to 2700 dollars').action.rate, '2700');
  const note = instantAction(orders, 'add a note to 24972030: driver called, running late');
  assert.deepEqual([note.action.type, note.action.note], ['add_note', 'driver called, running late']);
  // A load number with letters, and the Landstar number of a load.
  assert.equal(instantAction(orders, 'post 1214her1').action.loadId, '1214HER1');
  assert.equal(instantAction(orders, 'post 194017365').action.loadId, '24972030');
});

test('anything that is not one clear command goes to the AI', () => {
  for (const words of [
    'post 99999999', // no such load
    'post my Canton to York load every day next week',
    'post it',
    'set 24972030 to 25', // not a rate
    'set 24972030 to twenty five hundred',
    'what is the rate on 24972030?',
    'book 24972030 with Mike truck 42 at 2900',
    'post 24972030 and 24948005',
    'take it off Landstar',
    ''
  ]) assert.equal(instantAction(orders, words), null, words);
});

test('a plain search by status, equipment, states and day is understood at once', () => {
  const friday = new Date(2026, 11, 11); // Friday 12/11/2026
  const texas = instantSearch("What's open going to Texas tomorrow?", friday);
  assert.deepEqual(texas.search.statuses, ['OPEN']);
  assert.deepEqual(texas.search.destStates, ['TX']);
  assert.deepEqual(texas.search.pickupDates, ['12/12/2026']);
  assert.equal(texas.words, 'open loads to TX picking up tomorrow');
  const lane = instantSearch('any open reefer loads from Georgia to Florida or north carolina', friday);
  assert.deepEqual([lane.search.equipment, lane.search.originStates, lane.search.destStates], ['reefer', ['GA'], ['FL', 'NC']]);
  assert.deepEqual(instantSearch('show me open loads out of new york monday', friday).search.pickupDates, ['12/14/2026']);
  assert.deepEqual(instantSearch('open loads friday', friday).search.pickupDates, ['12/11/2026'], 'the day itself');
  assert.deepEqual(instantSearch('booked loads tomorrow', friday).search.statuses, ['BOOKED']);
  assert.deepEqual(instantSearch('open hazmat loads', friday).search.equipment, 'hazmat');
  // Not plain: a city, no status word, words it does not know, nothing to search by.
  for (const words of ['open loads to Dallas', 'loads to Texas', "what's open going to Texas that pay over 2000", 'open loads', 'who is on the Texas load', 'open loads near Texas']) {
    assert.equal(instantSearch(words, friday), null, words);
  }
});

test('the instant search runs the same search as the AI path, on the page\'s own loads', () => {
  const friday = new Date(2026, 11, 11);
  const command = instantCommand(orders, 'what is open going to Texas tomorrow', friday);
  assert.equal(command.kind, 'search');
  const result = withSearchResults(command.answer, orders, friday);
  assert.equal(result.action.type, 'show_loads');
  assert.deepEqual(result.action.results, [{ customer: 'AMERI 18347- ATZ', loadId: '1214HER1' }]);
  assert.match(result.reply, /^1 open loads to TX picking up tomorrow\.$/);
  assert.equal(instantCommand(orders, 'post 24972030', friday).kind, 'action');
  assert.equal(instantCommand(orders, 'why is my bot stopped', friday), null);
});

test('offers by voice: "offer 24972030", "put an offer on 24972030 at 2500" (12/11 "let my assistant put in offers for me")', () => {
  const plain = instantAction(orders, 'offer 24972030');
  assert.deepEqual([plain.action.type, plain.action.loadId, plain.action.rate], ['send_offer', '24972030', '']);
  const withRate = instantAction(orders, 'put an offer on 24972030 at $2,500');
  assert.deepEqual([withRate.action.type, withRate.action.rate], ['send_offer', '2500']);
  assert.equal(instantAction(orders, 'send an offer for 24972030 for 2400').action.rate, '2400');
  assert.equal(instantAction(orders, 'offer 24972030 at 25'), null, 'not a rate');
  assert.equal(instantAction(orders, 'offer the Canton load to Mike'), null, 'a lane or a driver goes to the AI');
});

test('a lane said with its states is searched at once, open loads only (Daniel 2026-12-14, his logged questions)', async () => {
  const { instantLane, instantCommand } = await import('./instantCommand.js');
  const now = new Date(2026, 11, 14, 9);
  const lane = text => instantLane(text, now)?.search;
  assert.deepEqual([lane('Laredo Texas going to Jacksonville Florida').originCities, lane('Laredo Texas going to Jacksonville Florida').originStates, lane('Laredo Texas going to Jacksonville Florida').destCities, lane('Laredo Texas going to Jacksonville Florida').destStates],
    [['Laredo'], ['TX'], ['Jacksonville'], ['FL']]);
  assert.deepEqual(lane('Florence Kentucky to Miami Florida').statuses, ['OPEN']);
  assert.deepEqual([lane('Going to Maryland').originStates, lane('Going to Maryland').destStates, lane('Going to Maryland').destCities], [[], ['MD'], []]);
  assert.deepEqual([lane('Martinsburg WV going to Maryland').originCities, lane('Martinsburg WV going to Maryland').destStates], [['Martinsburg'], ['MD']]);
  assert.deepEqual(lane('New York New York to Newark New Jersey tomorrow').pickupDates, ['12/15/2026']);
  assert.deepEqual(lane('Columbus MS to McDonough GA for Tuesday').pickupDates, ['12/15/2026']);
  assert.equal(instantLane('Laporte Texas to Laredo Texas', now).words, 'open loads from Laporte, TX to Laredo, TX');
  // Not lanes: a city without its state, a sentence, a command, a question, small words that are also state codes.
  for (const text of ['Blytheville Arkansas', 'Texas', 'Blytheville to Vonore', 'I though Arkansas going to Lenoir Tennessee', 'Blytheville AR to Vonore TN Post one Tuesday Wednesday Thursday',
    'set 24000001 to 2500', 'can you send that offer to the customer', 'going to me', 'what is going to Texas?', 'add a note to 24000001: going to Texas']) {
    assert.equal(instantLane(text, now), null, text);
  }
  const map = { 'Nolan 965974 - VAN': [
    { id: '3', status: 'OPEN', origCity: 'LAREDO', origSt: 'TX', destCity: 'JACKSONVILLE', destSt: 'FL', pickupTime: '12/15/2026 0800' },
    { id: '4', status: 'BOOKED', origCity: 'LAREDO', origSt: 'TX', destCity: 'JACKSONVILLE', destSt: 'FL', pickupTime: '12/15/2026 0800' } ] };
  const command = instantCommand(map, 'Laredo Texas going to Jacksonville Florida', now);
  assert.equal(command.kind, 'search');
  assert.equal(command.answer.reply, '{count} open loads from Laredo, TX to Jacksonville, FL.');
});

test('the same load on several days is understood at once, and the card names the weekdays (Daniel 2026-12-14)', async () => {
  const { instantCopy, instantCommand } = await import('./instantCommand.js');
  const { describeAction } = await import('../lib/assistantActions.js');
  const now = new Date(2026, 11, 14, 9); // a Monday
  const L = (id, oc, os, dc, ds, pu, status = 'OPEN') => ({ id, status, origCity: oc, origSt: os, destCity: dc, destSt: ds, route: `${oc}, ${os} → ${dc}, ${ds}`, pickupTime: `${pu} 0800 - 1600` });
  const map = {
    'COOLM 2698845 - VAN': [L('1214VON1', 'BLYTHEVILLE', 'AR', 'VONORE', 'TN', '12/14/2026'), L('1211VON1', 'BLYTHEVILLE', 'AR', 'VONORE', 'TN', '12/11/2026', 'BOOKED'), L('24972030', 'DALLAS', 'TX', 'MIAMI', 'FL', '12/15/2026')],
    'Nolan 965974 - VAN': [L('9911', 'DALLAS', 'TX', 'MIAMI', 'FL', '12/15/2026')]
  };
  const said = instantCopy(map, 'Blytheville AR to Vonore TN Post one Tuesday Wednesday Thursday', now);
  assert.deepEqual([said.action.type, said.action.loadId, said.action.customer, said.action.dates, said.action.post],
    ['copy_load', '1214VON1', 'COOLM 2698845 - VAN', ['12/15/2026', '12/16/2026', '12/17/2026'], true], 'the newest pickup day of the lane is the one copied');
  assert.match(describeAction(said.action, said.found), /to 3 pickup days \(Tue 12\/15, Wed 12\/16, Thu 12\/17\) and post them on Landstar/);
  assert.deepEqual(instantCopy(map, 'Blytheville Arkansas to Vonore Tennessee post one for Tuesday, Wednesday and Thursday', now).action.dates, ['12/15/2026', '12/16/2026', '12/17/2026']);
  const copy = instantCopy(map, 'copy 24972030 to tomorrow and Friday', now);
  assert.deepEqual([copy.action.loadId, copy.action.dates, copy.action.post], ['24972030', ['12/15/2026', '12/18/2026'], false]);
  assert.deepEqual(instantCopy(map, '24972030 post one Monday', now).action.dates, ['12/14/2026'], 'today counts');
  assert.equal(instantCommand(map, 'Blytheville AR to Vonore TN Post one Tuesday', now).kind, 'action');
  // Left to the AI: two customers have the lane, no such load, "every day next week", a plain post.
  for (const text of ['Dallas TX to Miami FL post one Tuesday', 'Laredo TX to Miami FL post one Tuesday', 'Blytheville AR to Vonore TN post one every day next week', 'what is Tuesday?']) assert.equal(instantCopy(map, text, now), null, text);
  assert.equal(instantCopy(map, 'post 24972030', now), null);
  assert.equal(instantCommand(map, 'post 24972030', now).action.type, 'post_load');
});
