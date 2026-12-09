import test from 'node:test';
import assert from 'node:assert/strict';
import { isBigListLabel, backupDueAt, isOtherAgentsRxoList, BACKUP_WAIT_MS } from './bigListBackup.js';

test('big list labels, including "gm guys - big list"', () => {
  assert.equal(isBigListLabel('big list'), true);
  assert.equal(isBigListLabel('gm guys - big list'), true);
  assert.equal(isBigListLabel('reefer'), false);
  assert.equal(isBigListLabel('lowes'), false);
});

test('the backup waits 10 minutes after the list was posted', () => {
  const at = Date.parse('2026-12-09T15:00:00Z');
  assert.equal(backupDueAt({ postedAt: '2026-12-09T15:00:00Z' }), at + BACKUP_WAIT_MS);
  assert.equal(backupDueAt({ savedAt: '2026-12-09T15:00:00Z' }), at + BACKUP_WAIT_MS);
  assert.equal(backupDueAt({}), 0);
});

test('Daniel\'s other RXO lists are skipped by a teammate without those accounts; Ivan\'s lists are not', () => {
  const ivan = ['R X O 2429200 - ATZ', 'R X O 2429200 - SNB'];
  assert.equal(isOtherAgentsRxoList('reefer', ivan), true);
  assert.equal(isOtherAgentsRxoList('panels', ivan), true);
  assert.equal(isOtherAgentsRxoList('lowes', ivan), false, 'Ivan\'s own list');
  assert.equal(isOtherAgentsRxoList('my own list', ivan), false, 'unknown labels still ask');
  assert.equal(isOtherAgentsRxoList('reefer', ['R X O 2429200 - REEFER']), false, 'a teammate who has the account keeps it');
});
