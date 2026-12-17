// Moved out of App.jsx (Daniel 2026-11-27: splitting the TMS's main file). App.jsx imports
// everything here, so it is used exactly as before.
import { normalizeCustomerName } from '../lib/trackingEmails.js';
import { accountKey, findListedAccount } from '../lib/accountAliases.js';

// Ctrl+V of a picture: which list it is. Para lists come from Heather in Google Chat:
// the account ending in H is hazmat, the other one non-hazmat.
const pasteImportChoices = [
  { label: 'Para 1522166 - ATZ · non-hazmat list', customer: 'Para 1522166 - ATZ', className: 'bg-sky-700 hover:bg-sky-600' },
  { label: 'Para 1522166 - ATZ H · hazmat list', customer: 'Para 1522166 - ATZ H', className: 'bg-red-700 hover:bg-red-600' },
  { label: 'NTG load cards', customer: '', className: 'bg-slate-700 hover:bg-slate-600' }
];

// Labels Daniel told us (2026-11-27); a label he picks in the TMS is saved on top of these.
const defaultChatSheetAccounts = {
  'big list': 'R X O 2429200 - ATZ V',
  fbs: 'R X O 2429200 - ATZ F', fb: 'R X O 2429200 - ATZ F', flatbed: 'R X O 2429200 - ATZ F', flatbeds: 'R X O 2429200 - ATZ F',
  reefer: 'R X O 2429200 - ATZ R', reefers: 'R X O 2429200 - ATZ R',
  haz: 'R X O 2429200 - ATZ H', hazmat: 'R X O 2429200 - ATZ H',
  // Solar panels: Tyler labels this list "panels" or "solar".
  panels: 'R X O 2429200 - ATZ P', panel: 'R X O 2429200 - ATZ P',
  solar: 'R X O 2429200 - ATZ P', 'solar panels': 'R X O 2429200 - ATZ P', 'solar panel': 'R X O 2429200 - ATZ P',
  // UPS power-only loads (Daniel 2026-12-01): R X O 2429200 - UPS.
  ups: 'R X O 2429200 - ATZ U'
};

// Accounts whose Google Chat lists export to Landstar by themselves right after the import
// (Daniel 2026-11-27: "only RXO"). Never R X O 2429200 - SNB: those are Ivan's loads and must
// post under his own code, from his TMS (Ivan's TMS exports them by itself: lib/teamAutoExport.js).
const chatAutoExportAccounts = new Set([
  'R X O 2429200 - ATZ V', 'R X O 2429200 - ATZ F', 'R X O 2429200 - ATZ R',
  'R X O 2429200 - ATZ H', 'R X O 2429200 - ATZ P', 'R X O 2429200 - ATZ U'
].map(name => name.toUpperCase().replace(/[^A-Z0-9]/g, '')));

// Lists that import by themselves but wait for Daniel to export (Daniel 2026-11-27: "RXO VAN,
// this one can be imported automatically but don't export to Landstar automatically, let me do it").
// UPS too (Daniel 2026-12-02: "do not auto export the UPS list anymore").
// Reefer and Flat too (Daniel 2026-12-04: "The only load I want you to auto export are the panel
// loads and the hazmat loads for RXO").
const chatImportOnlyAccounts = new Set(['R X O 2429200 - ATZ V', 'R X O 2429200 - ATZ U',
  'R X O 2429200 - ATZ R', 'R X O 2429200 - ATZ F'].map(name => name.toUpperCase().replace(/[^A-Z0-9]/g, '')));

// Daniel's own RXO chat accounts (exported by him, by hand or automatically): a teammate's TMS
// never exports them, even when shared.
// RXO VAN (R X O 2429200 - VAN = ATZ V): the one list with Mass unpost / Resume (Daniel 2026-11-30).
function isRxoVanAccount(customer) {
  return accountKey(normalizeCustomerName(customer)) === 'RXO2429200ATZV';
}
function isDanielsChatAccount(customer) {
  return chatAutoExportAccounts.has(accountKey(normalizeCustomerName(customer)));
}

// RXO posting is stopped (Daniel 2026-11-28: "remove all of my RXO loads off the board", then
// nothing goes back up until he says so). Lists still import; set to false to export again.
const RXO_AUTO_EXPORT_STOPPED = true;

// Daniel 2026-12-02 4:20 PM: "Make sure all my RXO loads are removed from the board. They can start
// fresh tomorrow once they send a new list in the morning." Until then no RXO list exports by
// itself, whatever the switch says; lists still import. Tomorrow's lists post as usual.
const RXO_PAUSED_UNTIL = new Date(2026, 11, 3, 5, 0, 0).getTime();
function isRxoPausedNow(now = Date.now()) {
  return now < RXO_PAUSED_UNTIL;
}

// ⏰ RXO posting back on by itself (Daniel 2026-12-17 evening: "remove all my RXO loads off my board" then "start my RXO list
// again in the morning first thing 6:00 AM"): at RXO_RESUME_AT (the bot computer's own clock) the TMS turns RXO posting on once,
// as if Resume RXO were pressed but without exporting the loads already in the TMS: the morning lists from Google Chat post as
// they come. Once only (rxoResumeDone): an Unpost RXO pressed after that time stays off.
const RXO_RESUME_AT = new Date(2026, 11, 18, 6, 0, 0).getTime();
function isRxoResumeDue(profile, stopped, now = Date.now(), resumeAt = RXO_RESUME_AT) {
  return Boolean(stopped) && now >= resumeAt && now - resumeAt < 24 * 60 * 60 * 1000 && profile?.rxoResumeDone !== new Date(resumeAt).toISOString();
}

function isChatAutoExportAccount(customer) {
  const key = accountKey(normalizeCustomerName(customer));
  return chatAutoExportAccounts.has(key) && !chatImportOnlyAccounts.has(key);
}

// Lists in LANDJA18 for agent SNB (Ivan): "LOWES" and the one marked "$$" import into
// R X O 2429200 - SNB, an account Daniel shares with Ivan, so they show up in Ivan's TMS and
// post under Ivan's own code (Daniel 2026-11-27). "$$" has no letters, so it is matched here.
const SNB_CHAT_ACCOUNT = 'R X O 2429200 - SNB';

function getSnbChatSheetAccount(label) {
  const text = String(label || '');
  return /lowe'?s/i.test(text) || /\$\s*\$/.test(text) ? SNB_CHAT_ACCOUNT : '';
}

// A list label without what changes from day to day: case, numbers/dates, punctuation.
// "Big List 11/27!" -> "big list".
function getChatSheetKey(label) {
  return String(label || '').toLowerCase()
    .replace(/\d+/g, ' ')
    .replace(/[^a-z]+/g, ' ')
    .trim();
}

function getChatSheetAccount(rules, label) {
  const snb = getSnbChatSheetAccount(label);
  if (snb) return snb;
  const key = getChatSheetKey(label);
  if (!key) return '';
  const known = { ...defaultChatSheetAccounts, ...(rules && typeof rules === 'object' ? rules : {}) };
  if (known[key]) return String(known[key]);
  // A known list name inside a longer label (Daniel 2026-11-28: Tyler wrote "gm guys - big list"
  // and the TMS asked which account): the longest known name found as whole words wins.
  const found = Object.keys(known)
    .filter(name => name && ` ${key} `.includes(` ${name} `))
    .sort((a, b) => b.length - a.length)[0];
  return found ? String(known[found]) : '';
}

function rememberChatSheetAccount(rules, label, customer) {
  const key = getChatSheetKey(label);
  if (!key || !customer) return { ...(rules || {}) };
  return { ...(rules || {}), [key]: customer };
}

// Every list from the Para chat goes into Para HAZ by itself (Daniel 2026-12-02: "any list
// that goes in the chat that comes from PARA goes to haz automatically"). A picture that is only
// the chat's small preview goes there too, adding loads only.
const PARA_CHAT_ACCOUNT = 'Para 1522166 - ATZ H';

function getParaChatAccount(item, brokers = []) {
  // A small preview goes to HAZ too, without asking (Daniel 2026-12-02: "don't ask me again");
  // it only adds loads (see App.jsx), so a partly read preview removes nothing.
  if (!item || (item.kind || 'para') !== 'para') return '';
  if (!['picture', 'image', 'spreadsheet'].includes(item.type)) return '';
  const account = findListedAccount(PARA_CHAT_ACCOUNT, brokers);
  return account && brokers.includes(account) ? account : '';
}

// The accounts offered for a chat item: RXO's chat offers the RXO accounts, Para's chat
// the Para accounts and NTG cards (pictures only: NTG cards are never spreadsheets).
function getChatInboxChoices(item, brokers = []) {
  const colors = ['bg-sky-700 hover:bg-sky-600', 'bg-red-700 hover:bg-red-600', 'bg-amber-700 hover:bg-amber-600', 'bg-emerald-700 hover:bg-emerald-600', 'bg-indigo-700 hover:bg-indigo-600'];
  const isSheet = item?.type === 'spreadsheet';
  // A teammate's own chats (bot/team-chat.js): any of their customers.
  if (item?.kind === 'team') {
    return brokers.map((customer, index) => ({ label: customer, customer, className: colors[index % colors.length] }));
  }
  if (item?.kind === 'rxo') {
    // Every RXO account (R X O 2429200 - ATZ, ATZ H, ATZ P, ATZ R...), not just the main one.
    return brokers.filter(name => /^\s*R\s*X\s*O\b/i.test(normalizeCustomerName(name)))
      .map((customer, index) => ({ label: customer, customer, className: colors[index % colors.length] }));
  }
  const choices = getPasteImportChoices(brokers);
  return isSheet ? choices.filter(choice => choice.customer) : choices;
}

// The Para choices under the names in the customer list ("Para 1522166 - N HAZ" for the old
// "Para 1522166 - ATZ"), so a renamed account still gets its pictures.
// AMERI lists come as email tables (Daniel 2026-12-08: a screenshot of one can't be downloaded):
// a screenshot pasted with Ctrl+V can go into AMERI (only adds loads). Not offered for Para
// pictures from Google Chat.
const ameriPasteChoice = { label: 'AMERI 18347- ATZ · AMERI list (only adds loads)', customer: 'AMERI 18347- ATZ', className: 'bg-amber-700 hover:bg-amber-600' };

function getPasteImportChoices(brokers = [], { includeAmeri = false } = {}) {
  const base = includeAmeri ? [...pasteImportChoices.slice(0, -1), ameriPasteChoice, ...pasteImportChoices.slice(-1)] : pasteImportChoices;
  return base.map(choice => {
    const customer = choice.customer ? findListedAccount(choice.customer, brokers) || choice.customer : '';
    return customer === choice.customer ? choice : { ...choice, customer, label: `${customer} · ${choice.label.split(' · ').pop()}` };
  });
}

export {
  pasteImportChoices,
  defaultChatSheetAccounts,
  chatAutoExportAccounts,
  isChatAutoExportAccount,
  isDanielsChatAccount,
  isRxoVanAccount,
  RXO_AUTO_EXPORT_STOPPED,
  RXO_PAUSED_UNTIL,
  isRxoPausedNow,
  isRxoResumeDue,
  RXO_RESUME_AT,
  SNB_CHAT_ACCOUNT,
  getSnbChatSheetAccount,
  getChatSheetKey,
  getChatSheetAccount,
  rememberChatSheetAccount,
  getChatInboxChoices,
  getPasteImportChoices,
  PARA_CHAT_ACCOUNT,
  getParaChatAccount
};
