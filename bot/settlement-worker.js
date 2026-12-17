// 💵 Settlements without the TMS page (Daniel 2026-11-28: Ivan's approved email and the paid marks
// waited for the TMS page to be open). Runs inside the email bot (bot/email-bot.js), which the
// watchdog keeps running:
//   - every 3 hours: the newest settlements from Gmail (api/_lib/gmailThread.js 'settlements');
//   - once a day: the last ~4 months, for the paid history and the weekly pay history;
//   - every run: Ivan's settlement email once Daniel approved it (tap Send to Ivan), sent once.
// Results go to Daniel's own app_data row 'settlement_state' (private to him: his pay) and the
// agents' unpaid trips (no money) to team_data 'settlementUnpaid'. The TMS shows them
// (src/app/SettlementPage.jsx). Tested in settlement-worker.test.js.

const STATE_KEY = 'settlement_state';
const CHECK_MS = 3 * 60 * 60 * 1000;
const HISTORY_MS = 24 * 60 * 60 * 1000;

const parse = (text, fallback) => { try { return text == null ? fallback : JSON.parse(text); } catch { return fallback; } };

// Paid freight bills from every settlement read: { fb: { date, code, gross, commissionRevenue } }.
function paidIndex(settlements, previous = {}) {
  const paid = { ...previous };
  for (const settlement of settlements || []) {
    for (const line of settlement.paid || []) {
      if (!paid[line.freightBill]) paid[line.freightBill] = { date: settlement.date, code: line.code, gross: line.gross, commissionRevenue: line.commissionRevenue };
    }
  }
  return paid;
}

// Weekly pay history, newest first: [{ date, total, parts, paidCount }].
function weeklyPay(lib, settlements, previous = []) {
  const byDate = new Map((previous || []).map(week => [week.date, week]));
  for (const settlement of settlements || []) {
    const pay = lib.settlementPay(settlement);
    // totals per posting code too, for each agent's own pay history (SNB: Ivan's 5% and Daniel's 1%).
    byDate.set(settlement.date, { date: settlement.date, total: pay.total, parts: pay.parts, paidCount: (settlement.paid || []).length, totals: settlement.totals || {} });
  }
  return [...byDate.values()].sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 60);
}

// Teammates whose posting code is in Daniel's settlements (and not his own or on hold) get
// app_data 'settlement_shared' = { at, code, settlements, weeks }. Returns the codes written.
const SHARED_KEY = 'settlement_shared';
async function shareWithTeammates({ db, ownerId, lib, settlements, weeks, now = Date.now() }) {
  const { data: profiles, error } = await db.from('app_data').select('user_id, value').eq('key', 'landstar_profile');
  if (error) throw new Error(error.message);
  const written = [];
  for (const row of profiles || []) {
    if (!row?.user_id || row.user_id === ownerId) continue;
    const code = lib.sharedCode(parse(row.value, {})?.postingCode);
    if (!code) continue;
    const part = lib.sharedSettlements(code, settlements, weeks);
    if (!part) continue;
    const { error: writeError } = await db.from('app_data').upsert([{
      user_id: row.user_id, key: SHARED_KEY, value: JSON.stringify({ at: new Date(now).toISOString(), ...part }), updated_at: new Date(now).toISOString()
    }], { onConflict: 'user_id,key' });
    if (writeError) throw new Error(writeError.message);
    written.push(code);
  }
  return written;
}

// One pass. deps: { db, ownerId, lib (src/lib/settlement.js), gmail (handleParamountEmail),
// sendOnce (bot/email-record.js), now, log }. Returns a one-line summary.
// Settlements are only read from Gmail on Saturday and Sunday (Daniel 2026-12-14: "the settlement only comes
// in on Saturdays or Sundays so you can just leave those checks for those two days"; on weekdays the read only
// used up Gmail's limit, about 30 failures that day). Every CHECK_MS on those two days; and once on a weekday
// when the whole last weekend was missed (the computer was off). Ivan's approved email is still sent any day.
function isSettlementReadDue(checkedAt, now = Date.now()) {
  const last = Date.parse(checkedAt || '') || 0;
  if (now - last < CHECK_MS) return false;
  const today = new Date(now);
  const day = today.getDay();
  if (day === 0 || day === 6) return true;
  // The last Saturday, at its start: nothing read since then means the weekend was missed.
  const saturday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (day + 1));
  return last < saturday.getTime();
}

async function runSettlementWork({ db, ownerId, lib, gmail, sendOnce, now = Date.now(), log = () => {} }) {
  const { data: stateRow } = await db.from('app_data').select('value').eq('user_id', ownerId).eq('key', STATE_KEY).maybeSingle();
  const state = parse(stateRow?.value, {}) || {};
  let changed = false;
  const notes = [];

  if (isSettlementReadDue(state.checkedAt, now)) {
    const wantHistory = now - (Date.parse(state.historyAt || '') || 0) >= HISTORY_MS;
    const result = await gmail(wantHistory ? { action: 'settlements', days: 130, max: 20 } : { action: 'settlements' });
    if (result.status !== 200) throw new Error(result.body?.error || `Settlement read failed (${result.status})`);
    const found = result.body?.settlements || [];
    const known = new Set((state.settlements || []).map(item => item.date));
    const newest = [...found, ...(state.settlements || []).filter(item => !found.some(next => next.date === item.date))]
      .sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 6);
    Object.assign(state, {
      checkedAt: new Date(now).toISOString(),
      settlements: newest,
      paid: paidIndex(found, state.paid),
      weeks: weeklyPay(lib, found, state.weeks)
    });
    if (wantHistory) state.historyAt = new Date(now).toISOString();
    changed = true;
    const fresh = found.filter(item => !known.has(item.date)).map(item => item.date);
    notes.push(`settlements read (${found.length}${wantHistory ? ', with history' : ''}${fresh.length ? `, new: ${fresh.join(', ')}` : ''})`);
    if (newest.length) {
      await db.from('team_data').upsert({ key: 'settlementUnpaid', value: JSON.stringify(lib.unpaidReport(newest)), updated_at: new Date(now).toISOString() }, { onConflict: 'key' });
    }
    // Each teammate's own part (Daniel 2026-11-29: their totals, weekly averages and pay history,
    // like his page): their posting code only, into their own private row.
    if (typeof lib.sharedSettlements === 'function') {
      try {
        const shared = await shareWithTeammates({ db, ownerId, lib, settlements: newest, weeks: state.weeks, now });
        if (shared.length) notes.push(`shared with ${shared.join(', ')}`);
      } catch (error) {
        notes.push(`teammates not updated: ${error.message}`);
      }
    }
  }

  // Ivan's settlement: approved on the Settlement tab (My Settings), not sent yet.
  const { data: profileRow } = await db.from('app_data').select('value').eq('user_id', ownerId).eq('key', 'landstar_profile').maybeSingle();
  const emails = parse(profileRow?.value, {})?.settlementEmails || {};
  state.sent = state.sent || {};
  for (const [date, email] of Object.entries(emails)) {
    if (!email?.approvedAt || email.sentAt || state.sent[date]) continue;
    try {
      const result = await sendOnce(`settlement-ivan-${date}`, { kind: 'settlement', to: 'Ivan' },
        () => gmail({ action: 'settlementSend', subject: email.subject, text: email.text, html: email.html }));
      if (result.status === 200 || result.body?.emailRecord === 'sent') {
        state.sent[date] = new Date(now).toISOString();
        changed = true;
        const what = result.status === 200 ? 'sent' : 'already sent';
        notes.push(`${what} Ivan's settlement for ${date}`);
        log(`Ivan's settlement for ${date}: ${what}.`);
      } else {
        notes.push(`Ivan's settlement for ${date} not sent: ${result.body?.error || result.status}`);
      }
    } catch (error) {
      notes.push(`Ivan's settlement for ${date} not sent: ${error.message}`);
    }
  }

  if (changed) {
    const { error } = await db.from('app_data').upsert([{ user_id: ownerId, key: STATE_KEY, value: JSON.stringify(state), updated_at: new Date(now).toISOString() }], { onConflict: 'user_id,key' });
    if (error) throw new Error(`settlement_state: ${error.message}`);
  }
  return notes.length ? `Settlements: ${notes.join('; ')}` : '';
}

module.exports = { runSettlementWork, isSettlementReadDue, shareWithTeammates, paidIndex, weeklyPay, STATE_KEY, SHARED_KEY, CHECK_MS, HISTORY_MS };
