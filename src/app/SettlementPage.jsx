// 💵 Settlement check (Daniel 2026-11-28), a Billing tab: Jorge's weekly settlement matched to the
// TMS (src/lib/settlement.js). Your pay, the trips still not paid (problems first), booked loads on
// neither list, and what got paid. Settlements are read from Gmail by the TMS on this computer and
// kept in My Settings, so the phone shows them too.
import React, { useMemo, useState } from 'react';
import { checkSettlement, buildIvanSettlement, agentUnpaid, unpaidReport, agentWeeks, settlementPay, DANIEL_RULES } from '../lib/settlement.js';

const dollars = value => `$${Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// Pay parts: "ANQ $131.46 + 1% of SNB $52.60"; a sub-agent's cuts read "- Daniel's 1% $52.60 - DAT $50.00".
const partsText = parts => (parts || []).map((part, index) => `${index ? (part.amount < 0 ? ' − ' : ' + ') : ''}${part.label} ${dollars(Math.abs(part.amount))}`).join('');
const day = iso => { const [y, m, d] = String(iso || '').split('-'); return y ? `${Number(m)}/${Number(d)}` : ''; };
const who = line => (line.load ? `${line.load.driver || 'no driver'} · ${line.load.origCity || ''} → ${line.load.destCity || ''}` : '');

// 📧 Ivan's settlement: shown for review; sent only when Daniel taps Send to Ivan (onSendIvan).
// ivanEmails: { [settlement date]: { subject, text, html, approvedAt, sentAt, error } } from My Settings.
// The statement itself is built from the settlement (src/lib/settlement.js); Daniel can add a note.
function IvanSettlementCard({ settlement, settlements = [], saved, onSendIvan }) {
  // A week without an SNB unbilled page: his unpaid trips from the earlier settlements, minus paid ones.
  const unpaidLines = useMemo(() => unpaidReport(settlements.filter(item => String(item.date) <= String(settlement.date))).byCode.SNB || [], [settlements, settlement]);
  const [note, setNote] = useState('');
  const [open, setOpen] = useState(false);
  const draft = useMemo(() => buildIvanSettlement(settlement, { note, unpaidLines }), [settlement, note, unpaidLines]);
  const box = 'rounded-lg border px-3 py-2 text-sm';
  if (saved?.sentAt) {
    return <div className={`${box} border-emerald-600 text-emerald-100`}>📧 Ivan&apos;s settlement was sent {new Date(saved.sentAt).toLocaleString('en-US', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })} (net pay: ${draft.net.toFixed(2)}).</div>;
  }
  if (saved?.approvedAt) {
    return (
      <div className={`${box} border-sky-600 text-sky-100`}>
        ⏳ Sending Ivan&apos;s settlement: the email bot on your computer sends it within a few minutes (the TMS page does not need to be open).
        {saved.error && <div className="text-amber-300 mt-1">⚠️ Last try failed: {saved.error}. It tries again.</div>}
      </div>
    );
  }
  return (
    <div className={`${box} border-violet-500 bg-violet-950/30`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold flex-1">📧 Ivan&apos;s settlement is ready ({draft.paidCount} paid, his 5% ${draft.yours.toFixed(2)}{draft.datFee ? ` − $${draft.datFee} DAT` : ''} = net ${draft.net.toFixed(2)}). Not sent yet.</span>
        <button type="button" onClick={() => setOpen(value => !value)} className="rounded-lg bg-slate-700 hover:bg-slate-600 px-3 text-white" style={{ minHeight: 38 }}>{open ? 'Hide' : 'Review'}</button>
      </div>
      {open && (
        <>
          <div className="text-xs text-gray-400 mt-2">To {draft.to} · {draft.subject}</div>
          <label className="block text-xs text-gray-300 mt-2" htmlFor="ivan-note">Your message to Ivan (optional, replaces the first line)</label>
          <textarea id="ivan-note" value={note} onChange={event => setNote(event.target.value)} rows={2}
            placeholder="Here is your SNB settlement for the week."
            className="w-full mt-1 bg-[#0b132b] border border-[#1c2541] rounded-lg p-2 text-white text-sm" />
          <iframe title="Ivan's settlement preview" srcDoc={draft.html} sandbox=""
            className="w-full mt-2 rounded-lg border border-[#1c2541] bg-[#05070f]" style={{ height: 520 }} />
          <button type="button" onClick={() => onSendIvan(settlement.date, draft)}
            className="mt-2 w-full rounded-lg bg-violet-700 hover:bg-violet-600 text-white font-semibold" style={{ minHeight: 44 }}>📧 Send to Ivan</button>
        </>
      )}
    </div>
  );
}

const ROW = 'flex flex-wrap items-baseline gap-x-3 gap-y-0.5 rounded-lg bg-[#0b132b] border border-[#1c2541] px-3 py-2 text-sm text-gray-100';

// Unpaid trips, problems first (shared by Daniel's page and each agent's report).
function UnpaidList({ lines, onOpen }) {
  if (!lines.length) return <p className="text-gray-400 text-sm">Nothing unpaid. 🎉</p>;
  return (
    <div className="space-y-1.5">
      {[...lines].sort((a, b) => Number(Boolean(b.flag)) - Number(Boolean(a.flag)) || b.age - a.age).map(line => (
        <div key={line.freightBill} className={`${ROW} ${line.flag ? 'border-amber-500' : ''}`}>
          <b>{line.code} {line.freightBill}</b>
          <span>delivered {day(line.deliveryDate)}</span>
          <span className="text-gray-400">{line.shipper}</span>
          <span className={line.paperworkIn ? 'text-emerald-300' : 'text-amber-300'}>{line.paperworkIn ? `paperwork in ${line.paperworkIn}` : 'awaiting paperwork'}</span>
          {line.load && <span>{who(line)}</span>}
          {line.flag && <span className="text-amber-300 font-semibold w-full">⚠️ {line.flag}</span>}
          {line.load && (
            <button type="button" onClick={() => onOpen(line.customer, line.load)} className="ml-auto rounded-lg bg-slate-700 hover:bg-slate-600 px-3 text-white text-sm" style={{ minHeight: 38 }}>Open</button>
          )}
        </div>
      ))}
    </div>
  );
}

// 📋 A teammate's own report (Daniel 2026-11-28): their posting code's trips not paid yet, from the
// newest settlement Daniel's TMS shared (team_data 'settlementUnpaid'). No pay amounts.
export function AgentUnpaidPage({ report, code, customerOrdersMap, onOpen }) {
  const lines = useMemo(() => agentUnpaid(report, code, customerOrdersMap), [report, code, customerOrdersMap]);
  const problems = lines.filter(line => line.flag).length;
  return (
    <div className="p-3 space-y-3 text-gray-100">
      <h2 className="text-lg font-bold">📋 Loads not paid yet{code ? ` · ${String(code).toUpperCase()}` : ''}</h2>
      {!code && <p className="text-amber-300 text-sm">Add your posting code in ⚙ My Settings to see your unpaid loads.</p>}
      {code && !report?.date && <p className="text-gray-400">No settlement has been shared yet.</p>}
      {code && report?.date && (
        <>
          <p className="text-sm text-gray-300">From the Landstar settlement of {day(report.dates?.[String(code).toUpperCase()] || report.date)}: {lines.length} not paid yet{problems ? `, ${problems} need a look` : ''}.</p>
          <UnpaidList lines={lines} onOpen={onOpen} />
        </>
      )}
    </div>
  );
}

// 📈 Pay history (Daniel 2026-11-28): your pay per settlement week (ANQ + QNX + 1% of SNB), from the
// email bot's read of the last ~4 months. Bars scaled to the best week.
function PayHistory({ weeks, settlements, showSnb = true }) {
  const [showAll, setShowAll] = useState(false);
  const [view, setView] = useState('me');
  // SNB (Daniel 2026-11-28: "a pay history for SNB"): Ivan's weekly pay and Daniel's 1% of it.
  const snbWeeks = useMemo(() => agentWeeks(weeks, settlements, 'SNB'), [weeks, settlements]);
  if (!weeks.length && !snbWeeks.length) return null;
  const isSnb = showSnb && view === 'SNB' && snbWeeks.length > 0;
  const rows = isSnb
    ? snbWeeks.map(week => ({
      date: week.date, value: week.net, cut: week.danielCut,
      detail: `gross ${dollars(week.gross)} · his 5% ${dollars(week.share)}${week.dat ? ` − ${dollars(week.dat)} DAT` : ''} · your 1% ${dollars(week.danielCut)}`
    }))
    : weeks.map(week => ({ date: week.date, value: week.total, detail: partsText(week.parts) }));
  if (!rows.length) return null;
  const best = Math.max(...rows.map(row => row.value), 1);
  const sum = (list, field = 'value') => list.reduce((total, row) => total + (row[field] || 0), 0);
  const month = rows[0].date.slice(0, 7);
  const thisMonth = rows.filter(row => row.date.startsWith(month));
  const lastFour = rows.slice(0, 4);
  const monthName = new Date(`${month}-15T12:00:00`).toLocaleDateString('en-US', { month: 'long' });
  const boxes = isSnb
    // Daniel 2026-11-29: Ivan's weekly average too.
    ? [[`Ivan, ${monthName}`, sum(thisMonth)], ['Ivan, last 4 weeks', sum(lastFour)], ['Ivan, weekly average', sum(rows) / rows.length], ['Your 1%, last 4 weeks', sum(lastFour, 'cut')]]
    : [[`${monthName} so far`, sum(thisMonth)], ['Last 4 weeks', sum(lastFour)], ['Weekly average', sum(rows) / rows.length]];
  const shown = showAll ? rows : rows.slice(0, 8);
  const tab = active => `rounded-lg px-3 text-sm text-white ${active ? 'bg-violet-700' : 'bg-slate-700 hover:bg-slate-600'}`;
  return (
    <section>
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <h3 className="font-semibold flex-1">📈 Pay history</h3>
        {showSnb && snbWeeks.length > 0 && (
          <div className="flex gap-2" role="group" aria-label="Whose pay">
            <button type="button" aria-pressed={!isSnb} onClick={() => setView('me')} className={tab(!isSnb)} style={{ minHeight: 38 }}>You</button>
            <button type="button" aria-pressed={isSnb} onClick={() => setView('SNB')} className={tab(isSnb)} style={{ minHeight: 38 }}>SNB (Ivan)</button>
          </div>
        )}
      </div>
      {isSnb && <p className="text-xs text-gray-400 mb-2">Ivan&apos;s net pay per week: his 5% of SNB commission revenue, minus $50 DAT on the month&apos;s last settlement.</p>}
      <div className={`grid ${boxes.length === 4 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3"} gap-2 mb-2 text-center`}>
        {boxes.map(([label, value]) => (
          <div key={label} className="rounded-lg bg-[#0b132b] border border-[#1c2541] px-2 py-2">
            <div className="text-xs text-gray-400">{label}</div>
            <div className="text-base font-bold text-emerald-300">{dollars(value)}</div>
          </div>
        ))}
      </div>
      <div className="space-y-1.5">
        {shown.map(row => (
          <div key={row.date} className="text-sm" style={{ minHeight: 30 }}>
            <div className="flex items-center gap-2">
              <span className="w-12 text-gray-300 shrink-0">{day(row.date)}</span>
              <div className="flex-1 h-4 rounded bg-[#0b132b] overflow-hidden">
                <div className={`h-full rounded ${isSnb ? 'bg-violet-600' : 'bg-emerald-600'}`} style={{ width: `${Math.max(2, (row.value / best) * 100)}%` }} />
              </div>
              <span className="w-24 text-right font-semibold shrink-0">{dollars(row.value)}</span>
            </div>
            {row.detail && <div className="pl-14 text-xs text-gray-400">{row.detail}</div>}
          </div>
        ))}
      </div>
      {rows.length > 8 && (
        <button type="button" onClick={() => setShowAll(value => !value)} className="mt-2 rounded-lg bg-slate-700 hover:bg-slate-600 px-3 text-white text-sm" style={{ minHeight: 38 }}>
          {showAll ? 'Show fewer weeks' : `Show all ${rows.length} weeks`}
        </button>
      )}
    </section>
  );
}

// ⚙ A teammate's own pay rules (Daniel 2026-11-28: "if they have any sub codes like I do, they can
// make their own percentage"): for each code on their settlements, all of it is theirs, a percent
// of its commission revenue, or not theirs. Saved to their My Settings (settlementRules).
function PayRulesEditor({ settlements, rules, onChange }) {
  const [open, setOpen] = useState(false);
  const codes = [...new Set(settlements.flatMap(item => Object.keys(item.totals || {})))].sort();
  if (!codes.length) return null;
  const kindOf = code => (rules.own.includes(code) ? 'all' : rules.shares[code] != null ? 'percent' : 'none');
  const save = (code, kind, percent) => {
    const own = rules.own.filter(item => item !== code);
    const shares = { ...rules.shares };
    delete shares[code];
    if (kind === 'all') own.push(code);
    if (kind === 'percent') shares[code] = Math.max(0, Number(percent) || 0);
    onChange({ own, shares });
  };
  return (
    <section className="rounded-lg border border-[#1c2541] bg-[#0b132b] px-3 py-2">
      <div className="flex items-center gap-2">
        <span className="font-semibold flex-1">⚙ Your pay rules</span>
        <button type="button" onClick={() => setOpen(value => !value)} className="rounded-lg bg-slate-700 hover:bg-slate-600 px-3 text-white text-sm" style={{ minHeight: 38 }}>{open ? 'Hide' : 'Edit'}</button>
      </div>
      {!open && <p className="text-xs text-gray-400 mt-1">{[...rules.own.map(code => `${code}: all`), ...Object.entries(rules.shares).map(([code, percent]) => `${code}: ${percent}%`)].join(' · ') || 'No codes counted yet'}</p>}
      {open && (
        <div className="space-y-2 mt-2">
          <p className="text-xs text-gray-400">For each code on your settlements: all of its commission is yours, you get a percent of its commission revenue (a sub code), or it is not yours.</p>
          {codes.map(code => (
            <div key={code} className="flex flex-wrap items-center gap-2 text-sm">
              <b className="w-12">{code}</b>
              <select value={kindOf(code)} onChange={event => save(code, event.target.value, rules.shares[code] ?? 1)} aria-label={`${code} pay rule`}
                className="bg-[#0b132b] border border-[#1c2541] rounded-lg px-2 text-white" style={{ minHeight: 38 }}>
                <option value="all">All mine</option>
                <option value="percent">Percent of commission revenue</option>
                <option value="none">Not mine</option>
              </select>
              {kindOf(code) === 'percent' && (
                <label className="flex items-center gap-1">
                  <input type="number" min="0" step="0.5" value={rules.shares[code]} onChange={event => save(code, 'percent', event.target.value)}
                    aria-label={`${code} percent`} className="w-20 bg-[#0b132b] border border-[#1c2541] rounded-lg px-2 text-white" style={{ minHeight: 38 }} />%
                </label>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

// rules: whose pay this page counts (Daniel's by default); isOwner: Daniel (SNB view, bot note).
// A teammate passes their own rules and onRulesChange; needsGmail + onConnectGmail when their Gmail is not connected.
export default function SettlementPage({ settlements = [], customerOrdersMap, onOpen, onCheckNow = null, checking = false, checkError = '', ivanEmails = {}, onSendIvan = null, weeks = [], botCheckedAt = '', rules = DANIEL_RULES, isOwner = true, onRulesChange = null }) {
  const [picked, setPicked] = useState('');
  const [agent, setAgent] = useState('');
  const settlement = settlements.find(item => item.date === picked) || settlements[0];
  const check = useMemo(() => (settlement ? checkSettlement(settlement, customerOrdersMap, rules) : null), [settlement, customerOrdersMap, rules]);
  // A teammate's weekly pay comes straight from their own settlements (Daniel's from the email bot).
  const payWeeks = useMemo(() => (weeks.length ? weeks : settlements.map(item => ({ date: item.date, ...settlementPay(item, rules) }))), [weeks, settlements, rules]);
  const row = 'flex flex-wrap items-baseline gap-x-3 gap-y-0.5 rounded-lg bg-[#0b132b] border border-[#1c2541] px-3 py-2 text-sm text-gray-100';
  const openButton = line => line.load && (
    <button type="button" onClick={() => onOpen(line.customer, line.load)} className="ml-auto rounded-lg bg-slate-700 hover:bg-slate-600 px-3 text-white text-sm" style={{ minHeight: 38 }}>Open</button>
  );

  return (
    <div className="p-3 space-y-3 text-gray-100">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-bold flex-1">💵 Settlement check</h2>
        {onCheckNow && (
          <button type="button" onClick={onCheckNow} disabled={checking} className="rounded-lg bg-sky-700 hover:bg-sky-600 disabled:opacity-50 px-3 text-white text-sm font-semibold" style={{ minHeight: 38 }}>
            {checking ? 'Checking Gmail…' : '🔄 Check Gmail now'}
          </button>
        )}
      </div>
      {checkError && <p className="text-amber-300 text-sm">⚠️ {checkError}</p>}
      {botCheckedAt && <p className="text-xs text-gray-400">The email bot checked Gmail {new Date(botCheckedAt).toLocaleString('en-US', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}; it checks every 3 hours, even with the TMS closed.</p>}
      {!settlement && <p className="text-gray-400">{isOwner ? 'No settlement yet. The email bot reads Jorge’s “Settlement” emails from Gmail every 3 hours.' : 'No settlement yet. Your TMS reads the “Settlement” emails Jorge sends you, every 3 hours while it is open.'}</p>}
      {settlements.length > 1 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Settlement week">
          {settlements.map(item => (
            <button key={item.date} type="button" aria-pressed={item === settlement} onClick={() => setPicked(item.date)}
              className={`rounded-lg px-3 text-sm text-white ${item === settlement ? 'bg-violet-700' : 'bg-slate-700 hover:bg-slate-600'}`} style={{ minHeight: 38 }}>
              {day(item.date)}
            </button>
          ))}
        </div>
      )}
      {check && (
        <>
          <div className="rounded-lg border border-emerald-600 bg-emerald-950/40 px-3 py-2">
            <div className="text-xl font-bold">Your pay {day(check.date)}: {dollars(check.pay.total)}</div>
            <div className="text-sm text-emerald-100">
              {partsText(check.pay.parts) || 'Nothing for you this week'} · {check.paid.length} paid · {check.waiting.length} not paid yet
            </div>
          </div>

          {onRulesChange && <PayRulesEditor settlements={settlements} rules={rules} onChange={onRulesChange} />}

          <PayHistory weeks={payWeeks} settlements={settlements} showSnb={isOwner} />

          {onSendIvan && (settlement.totals?.SNB || settlement.paid.some(line => line.code === 'SNB') || settlement.unbilled.some(line => line.code === 'SNB')) && (
            <IvanSettlementCard key={settlement.date} settlement={settlement} settlements={settlements} saved={ivanEmails[settlement.date]} onSendIvan={onSendIvan} />
          )}

          <section>
            <h3 className="font-semibold mb-1">Not paid yet ({check.waiting.length})</h3>
            {/* By agent (Daniel 2026-11-28): each agent's unpaid trips; agents see their own in their TMS. */}
            <div className="flex flex-wrap gap-2 mb-2" role="group" aria-label="Agent">
              {['', ...new Set(check.waiting.map(line => line.code))].map(code => {
                const count = code ? check.waiting.filter(line => line.code === code).length : check.waiting.length;
                return (
                  <button key={code || 'all'} type="button" aria-pressed={agent === code} onClick={() => setAgent(code)}
                    className={`rounded-lg px-3 text-sm text-white ${agent === code ? 'bg-violet-700' : 'bg-slate-700 hover:bg-slate-600'}`} style={{ minHeight: 38 }}>
                    {code || 'All'} ({count})
                  </button>
                );
              })}
            </div>
            <UnpaidList lines={agent ? check.waiting.filter(line => line.code === agent) : check.waiting} onOpen={onOpen} />
          </section>

          {check.missing.length > 0 && (
            <section>
              <h3 className="font-semibold mb-1">⚠️ Booked, on neither list ({check.missing.length})</h3>
              <p className="text-xs text-gray-400 mb-1">Delivered a week or more before this settlement, not paid and not listed as unpaid. Ask Jorge, or it was paid on an older settlement.</p>
              <div className="space-y-1.5">
                {check.missing.map(line => (
                  <div key={line.freightBill} className={`${row} border-amber-500`}>
                    <b>FB {line.freightBill}</b><span>delivered {day(line.deliveryDate)}</span><span>{who(line)}</span>{openButton(line)}
                  </div>
                ))}
              </div>
            </section>
          )}

          <section>
            <h3 className="font-semibold mb-1">Paid ({check.paid.length})</h3>
            <div className="space-y-1.5">
              {check.paid.map(line => (
                <div key={line.freightBill} className={row}>
                  <b>{line.code} {line.freightBill}</b>
                  <span>{dollars(line.gross)} gross</span>
                  <span className="text-gray-400">{dollars(line.commissionRevenue)} commission revenue</span>
                  {line.load && <span>{who(line)}</span>}
                  {openButton(line)}
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
