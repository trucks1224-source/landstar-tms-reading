import assert from 'node:assert/strict';
import test from 'node:test';
import { getParaChatAccount } from './chatAccounts.js';

const brokers = ['Para 1522166 - N HAZ', 'Para 1522166 - HAZ', 'R X O 2429200 - ATZ V'];

test('every Para chat list goes to Para HAZ (Daniel 2026-12-02)', () => {
  assert.equal(getParaChatAccount({ kind: 'para', type: 'picture' }, brokers), 'Para 1522166 - HAZ');
  assert.equal(getParaChatAccount({ kind: 'para', type: 'spreadsheet', label: 'non haz' }, brokers), 'Para 1522166 - HAZ');
  assert.equal(getParaChatAccount({ type: 'image' }, brokers), 'Para 1522166 - HAZ');
});

test('RXO lists and single loads are not sent to Para HAZ; previews are', () => {
  assert.equal(getParaChatAccount({ kind: 'rxo', type: 'spreadsheet' }, brokers), '');
  assert.equal(getParaChatAccount({ kind: 'para', type: 'picture', preview: true }, brokers), 'Para 1522166 - HAZ', 'a preview goes there too (no question)');
  assert.equal(getParaChatAccount({ kind: 'para', type: 'load' }, brokers), '');
  assert.equal(getParaChatAccount({ kind: 'para', type: 'picture' }, ['R X O 2429200 - ATZ V']), '');
});
