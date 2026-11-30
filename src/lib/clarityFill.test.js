import test from 'node:test';
import assert from 'node:assert/strict';
import { fillFromClarity } from './clarityFill.js';

test('a load booked on Landstar gets its truck and driver from Clarity; typed ones stay', () => {
  const map = {
    'R X O 2429200 - VAN': [
      { id: '1', status: 'BOOKED', landstarFreightBill: '5679225', truck: '', driver: '' },
      { id: '2', status: 'BOOKED', landstarFreightBill: '5809188', truck: '555', driver: 'Mike' },
      { id: '3', status: 'OPEN', landstarFreightBill: '5679225' }
    ]
  };
  const clarity = { bills: { 5679225: { truck: '427767', driver: 'Terry Mcgeachy', trailer: '' }, 5809188: { truck: '999', driver: 'Other' } } };
  const { orders, filled } = fillFromClarity(map, clarity);
  const [one, two, three] = orders['R X O 2429200 - VAN'];
  assert.equal(one.truck, '427767');
  assert.equal(one.driver, 'Terry Mcgeachy');
  assert.match(one.notes, /from Landstar Clarity \(FB 5679225\)/);
  assert.equal(two.truck, '555', 'typed truck kept');
  assert.equal(two.driver, 'Mike', 'typed driver kept');
  assert.equal(three.truck, undefined, 'only booked loads');
  assert.equal(filled.length, 1);
  assert.equal(fillFromClarity(orders, clarity).orders, orders, 'nothing changes the second time');
});
