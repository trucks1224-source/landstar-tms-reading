// Backup for the RXO big list (Daniel 2026-12-09: "what if my computer is off ... build the backup").
// Daniel's bot PC splits the big list the moment it arrives (api/_lib/bigListPresplit.js). Ivan's bot
// watches the same RXO chat; when a big list shows up there, Ivan's TMS waits BACKUP_WAIT_MS, and if
// Daniel's side has not written SNB's share by then (his computer is off), it splits the list itself
// with the same code. Splitting twice gives the same loads, so a late double run adds nothing.
// Tested in bigListBackup.test.js.
import { getChatSheetAccount } from './chatAccounts.js';
import { accountKey } from '../lib/accountAliases.js';

export const BACKUP_WAIT_MS = 10 * 60 * 1000;
export const SNB_ACCOUNT = 'R X O 2429200 - SNB';

// Is this chat label RXO's big list (R X O 2429200 - VAN / ATZ V)?
export function isBigListLabel(label) {
  return accountKey(getChatSheetAccount({}, label)) === 'RXO2429200ATZV';
}

// When the backup may run: BACKUP_WAIT_MS after the list was posted in the chat.
export function backupDueAt(item) {
  const posted = Date.parse(item?.postedAt || '') || Date.parse(item?.savedAt || '') || 0;
  return posted ? posted + BACKUP_WAIT_MS : 0;
}

// The other RXO lists of the same chat (reefer, flatbed, panels, UPS...) are Daniel's: a teammate
// with none of those accounts skips them quietly instead of being asked where they go.
export function isOtherAgentsRxoList(label, brokers = []) {
  const target = getChatSheetAccount({}, label);
  if (!target || accountKey(target) === 'RXO2429200SNB') return false;
  if (!/^R X O 2429200 - ATZ [A-Z]$/.test(target)) return false;
  const key = accountKey(target);
  return !(brokers || []).some(name => accountKey(name) === key);
}
