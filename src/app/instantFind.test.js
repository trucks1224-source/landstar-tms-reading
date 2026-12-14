import test from 'node:test';
import assert from 'node:assert/strict';
import { instantFind, instantQuery } from './instantFind.js';

test('instant open: numbers, lanes and trucks are found here; questions and requests go to the AI (12/10)', () => {
  const map = {
    'R X O 2429200 - REEFER': [{ id: '24943649', status: 'BOOKED', origCity: 'MANSFIELD', origSt: 'TX', destCity: 'OCALA', destSt: 'FL', landstarLoadId: '193877777', truck: '437029', driver: 'Steve' }],
    'R X O 2429200 - VAN': [
      { id: '24877218', status: 'OPEN', origCity: 'LEBANON', origSt: 'TN', destCity: 'SAN ANTONIO', destSt: 'TX' },
      { id: '24914500', status: 'OFFER', origCity: 'LEBANON', origSt: 'TN', destCity: 'SAN ANTONIO', destSt: 'TX' },
      { id: '1', status: 'OPEN', origCity: 'TRUCKEE', origSt: 'CA', destCity: 'RENO', destSt: 'NV' }
    ]
  };
  assert.equal(instantFind(map, '193877777').open.load.id, '24943649');
  assert.equal(instantFind(map, 'open load 193 877 777').open.load.id, '24943649');
  assert.equal(instantFind(map, 'truck 437029').open.load.id, '24943649', 'not the Truckee load');
  const lane = instantFind(map, 'Lebanon TN to San Antonio TX');
  assert.equal(lane.count, 2);
  for (const ask of ['post my Blytheville to Grapeland every day next week', 'who is on load 45', 'what is open to Texas', 'book it for Steve', 'is 193877777 covered?']) {
    assert.equal(instantFind(map, ask), null, ask);
  }
  assert.equal(instantQuery('please pull up load 24943649.'), '24943649');
});

test('background talk is not a search, and one plain word must start a city or driver word (Daniel 2026-12-14)', async () => {
  const { instantFind, isSmallTalk } = await import('./instantFind.js');
  for (const text of ['Yeah', 'Huh', 'Sorry', 'Hola', 'ok thank you', 'no', 'copy', 'um']) assert.equal(isSmallTalk(text), true, text);
  for (const text of ['Texas', 'Uh Wednesday', 'Yeah 24000001', 'Blytheville', 'post it', 'Do you have enough', '']) assert.equal(isSmallTalk(text), false, text);
  const map = { 'Nolan 965974 - VAN': [
    { id: '1', status: 'OPEN', origCity: 'NICHOLASVILLE', origSt: 'KY', destCity: 'POWDER SPRINGS', destSt: 'GA', route: 'NICHOLASVILLE, KY → POWDER SPRINGS, GA' },
    { id: '2', status: 'OPEN', origCity: 'LANCASTER', origSt: 'PA', destCity: 'MIAMI', destSt: 'FL', route: 'LANCASTER, PA → MIAMI, FL', driver: 'Hollis Reed' } ] };
  for (const text of ['Hola', 'Power', 'Lancer', 'Sorry']) assert.equal(instantFind(map, text), null, text);
  for (const text of ['Lancaster', 'Lanc', 'Miami', 'Hollis']) assert.equal(instantFind(map, text)?.open?.load.id, '2', text);
  assert.equal(instantFind(map, 'Nicholasville')?.open?.load.id, '1');
});
