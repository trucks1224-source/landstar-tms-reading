// 💵 Settlement check (Daniel 2026-11-28), a Billing tab: Jorge's weekly settlement matched to the
// TMS (src/lib/settlement.js). Your pay, the trips still not paid (problems first), booked loads on
// neither list, and what got paid. Settlements are read from Gmail by the TMS on this computer and
// kept in My Settings, so the phone shows them too.
import React, { useMemo, useState } from 'react';
import { checkSettlement, buildIvanSettlement, agentUnpaid, unpaidReport, agentWeeks, settlementPay, DANIEL_RULES } from '../lib/settlement.js';

const dollars = value => `$${Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// Pay parts: "ANQ $131.46 + 1% of SNB $52.60"; a sub-agent's cuts read "- Daniel's 1% $52.60 - DAT $50.00".
const partsText = parts => (parts || []).map((part, index) => `${index ? (part.amount < 0 ? ' − ' : ' + ') : ''}${part.label} ${dollars(Math.abs(part.amount))}`).join('');
// A teammate never sees Daniel's cut (Daniel 2026-12-13: "my agents don't gotta see how much I make from
// them, that's only from my side"): his share is folded into the code's own line, so SNB reads as Ivan's net.
const teammateParts = parts => {
  const out = [];
  for (const part of parts || []) {
    if (/^Daniel/i.test(part.label || '')) {
      const own = out.find(item => item.code === part.code && item.amount > 0);
      if (own) own.amount = Math.round((own.amount + part.amount) * 100) / 100;
      continue;
    }
    out.push({ ...part });
  }
  return out;
};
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
  const box = 'rounded-xl border px-4 py-3 text-sm bg-[#0d1526]';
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
    <div className={`${box} border-violet-600`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold flex-1">Ivan&apos;s settlement is ready ({draft.paidCount} paid, his 5% ${draft.yours.toFixed(2)}{draft.datFee ? ` − $${draft.datFee} DAT` : ''} = net ${draft.net.toFixed(2)}). Not sent yet.</span>
        <button type="button" onClick={() => setOpen(value => !value)} className={OPEN_BUTTON} style={{ minHeight: 38 }}>{open ? 'Hide' : 'Review'}</button>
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

// Corporate look (Daniel 2026-12-13: "make this look more efficient and more corporate"): solid panels
// (the background picture does not show through), small uppercase section titles, tables with
// aligned columns, numbers lined up. Click targets stay ~38px.
const PANEL = 'rounded-xl border border-slate-700/80 bg-[#0d1526] shadow-lg';
const TITLE = 'text-xs font-semibold uppercase tracking-wider text-slate-400';
const segment = active => `rounded-md border px-3 text-sm font-medium ${active ? 'border-sky-500 bg-sky-700 text-white' : 'border-slate-600 bg-slate-800 text-slate-200 hover:bg-slate-700'}`;
const OPEN_BUTTON = 'rounded-md border border-slate-600 bg-slate-800 hover:bg-slate-700 px-3 text-sm text-slate-100';
const TH = 'px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-slate-400';
const TD = 'px-3 py-1.5 align-middle';

function SectionTitle({ children, right = null }) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-slate-700/80 px-4 py-2.5">
      <h3 className={`${TITLE} flex-1`}>{children}</h3>
      {right}
    </div>
  );
}

function Kpi({ label, value, tone = 'text-white' }) {
  return (
    <div className="px-4 py-3">
      <div className={TITLE}>{label}</div>
      <div className={`mt-0.5 text-lg font-semibold tabular-nums ${tone}`}>{value}</div>
    </div>
  );
}

// Unpaid trips, problems first (shared by Daniel's page and each agent's report).
function UnpaidList({ lines, onOpen }) {
  if (!lines.length) return <p className="px-4 py-3 text-sm text-slate-400">Nothing unpaid.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm text-slate-100">
        <thead className="bg-slate-900/60">
          <tr><th className={TH}>Freight bill</th><th className={TH}>Delivered</th><th className={TH}>Shipper</th><th className={TH}>Paperwork</th><th className={TH}>Load</th><th className={TH} aria-label="Open" /></tr>
        </thead>
        <tbody className="divide-y divide-slate-800">
          {[...lines].sort((a, b) => Number(Boolean(b.flag)) - Number(Boolean(a.flag)) || b.age - a.age).map(line => (
            <tr key={line.freightBill} className={line.flag ? 'bg-amber-950/20' : 'hover:bg-slate-800/40'}>
              <td className={`${TD} whitespace-nowrap font-semibold`}>
                {line.flag && <span className="mr-2 inline-block h-2 w-2 rounded-full bg-amber-400 align-middle" aria-hidden="true" />}
                <span className="text-slate-400">{line.code}</span> {line.freightBill}
              </td>
              <td className={`${TD} whitespace-nowrap tabular-nums`}>{day(line.deliveryDate)}</td>
              <td className={`${TD} text-slate-300`}>{line.shipper}</td>
              <td className={TD}>
                <span className={line.paperworkIn ? 'text-emerald-300' : 'text-amber-300'}>{line.paperworkIn ? `In ${line.paperworkIn}` : 'Awaiting'}</span>
                {line.flag && <div className="text-xs text-amber-300">{line.flag}</div>}
              </td>
              <td className={`${TD} text-slate-300`}>{who(line)}</td>
              <td className={`${TD} text-right`}>
                {line.load && <button type="button" onClick={() => onOpen(line.customer, line.load)} className={OPEN_BUTTON} style={{ minHeight: 38 }}>Open</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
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
          <div className={PANEL}><UnpaidList lines={lines} onOpen={onOpen} /></div>
        </>
      )}
    </div>
  );
}

// 📈 Pay history (Daniel 2026-11-28): your pay per settlement week (ANQ + QNX + 1% of SNB), from the
// email bot's read of the last ~4 months. Bars scaled to the best week.
function PayHistory({ weeks, settlements, showSnb = true, isOwner = true }) {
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
    : weeks.map(week => ({ date: week.date, value: week.total, detail: partsText(isOwner ? week.parts : teammateParts(week.parts)) }));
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
  return (
    <section className={PANEL}>
      <SectionTitle right={showSnb && snbWeeks.length > 0 && (
        <div className="flex gap-1" role="group" aria-label="Whose pay">
          <button type="button" aria-pressed={!isSnb} onClick={() => setView('me')} className={segment(!isSnb)} style={{ minHeight: 38 }}>You</button>
          <button type="button" aria-pressed={isSnb} onClick={() => setView('SNB')} className={segment(isSnb)} style={{ minHeight: 38 }}>SNB (Ivan)</button>
        </div>
      )}>Pay history</SectionTitle>
      {isSnb && <p className="px-4 pt-2 text-xs text-slate-400">Ivan&apos;s net pay per week: his 5% of SNB commission revenue, minus $50 DAT on the month&apos;s last settlement.</p>}
      <div className={`grid ${boxes.length === 4 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'} divide-x divide-slate-700/80 border-b border-slate-700/80`}>
        {boxes.map(([label, value]) => <Kpi key={label} label={label} value={dollars(value)} />)}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm text-slate-100">
          <thead className="bg-slate-900/60">
            <tr><th className={`${TH} w-20`}>Week</th><th className={`${TH} w-32 text-right`}>{isSnb ? 'Ivan net' : 'Pay'}</th><th className={TH}>Breakdown</th><th className={`${TH} w-1/4`} aria-label="Compared with the best week" /></tr>
          </thead>
          <tbody className="divide-y divide-slate-800">
            {shown.map(row => (
              <tr key={row.date} className="hover:bg-slate-800/40">
                <td className={`${TD} tabular-nums text-slate-300`}>{day(row.date)}</td>
                <td className={`${TD} text-right font-semibold tabular-nums`}>{dollars(row.value)}</td>
                <td className={`${TD} text-xs text-slate-400`}>{row.detail}</td>
                <td className={TD}>
                  <div className="h-1.5 rounded-full bg-slate-800">
                    <div className={`h-full rounded-full ${isSnb ? 'bg-violet-500' : 'bg-sky-500'}`} style={{ width: `${Math.max(2, (row.value / best) * 100)}%` }} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > 8 && (
        <div className="border-t border-slate-700/80 px-4 py-2">
          <button type="button" onClick={() => setShowAll(value => !value)} className={OPEN_BUTTON} style={{ minHeight: 38 }}>
            {showAll ? 'Show fewer weeks' : `Show all ${rows.length} weeks`}
          </button>
        </div>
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
    <section className={`${PANEL} px-4 py-3`}>
      <div className="flex items-center gap-2">
        <span className={`${TITLE} flex-1`}>Your pay rules</span>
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

  const checkedAt = botCheckedAt && new Date(botCheckedAt).toLocaleString('en-US', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const shownWaiting = agent ? check?.waiting.filter(line => line.code === agent) || [] : check?.waiting || [];
  const problems = check ? check.waiting.filter(line => line.flag).length : 0;

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4 text-slate-100">
      <header className={`${PANEL} flex flex-wrap items-center gap-3 px-4 py-3`}>
        <div className="flex-1 min-w-[220px]">
          <h2 className="text-lg font-semibold tracking-tight">Settlement check</h2>
          <p className="text-xs text-slate-400">
            {checkedAt ? `Gmail last checked ${checkedAt} · checked every 3 hours, even with the TMS closed` : 'Landstar weekly settlements matched to your loads'}
          </p>
        </div>
        {settlements.length > 1 && (
          <div className="flex flex-wrap gap-1" role="group" aria-label="Settlement week">
            {settlements.map(item => (
              <button key={item.date} type="button" aria-pressed={item === settlement} onClick={() => setPicked(item.date)}
                className={segment(item === settlement)} style={{ minHeight: 38 }}>
                {day(item.date)}
              </button>
            ))}
          </div>
        )}
        {onCheckNow && (
          <button type="button" onClick={onCheckNow} disabled={checking} className="rounded-md bg-sky-700 hover:bg-sky-600 disabled:opacity-50 px-4 text-sm font-semibold text-white" style={{ minHeight: 38 }}>
            {checking ? 'Checking Gmail…' : 'Check Gmail now'}
          </button>
        )}
      </header>
      {checkError && <p className="rounded-md border border-amber-600 bg-amber-950/40 px-3 py-2 text-sm text-amber-200">{checkError}</p>}
      {!settlement && <p className={`${PANEL} px-4 py-3 text-slate-400`}>{isOwner ? 'No settlement yet. The email bot reads Jorge’s “Settlement” emails from Gmail every 3 hours.' : 'No settlement yet. Your TMS reads the “Settlement” emails Jorge sends you, every 3 hours while it is open.'}</p>}
      {check && (
        <>
          <section className={PANEL}>
            <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-slate-700/80">
              <Kpi label={`Your pay · week of ${day(check.date)}`} value={dollars(check.pay.total)} tone="text-emerald-300" />
              <Kpi label="Paid trips" value={check.paid.length} />
              <Kpi label="Not paid yet" value={check.waiting.length} tone={check.waiting.length ? 'text-amber-300' : 'text-white'} />
              <Kpi label="Need a look" value={problems + check.missing.length} tone={problems + check.missing.length ? 'text-amber-300' : 'text-white'} />
            </div>
            <div className="border-t border-slate-700/80 px-4 py-2 text-xs text-slate-400">{partsText(isOwner ? check.pay.parts : teammateParts(check.pay.parts)) || 'Nothing for you this week'}</div>
          </section>

          {onRulesChange && <PayRulesEditor settlements={settlements} rules={rules} onChange={onRulesChange} />}

          {onSendIvan && (settlement.totals?.SNB || settlement.paid.some(line => line.code === 'SNB') || settlement.unbilled.some(line => line.code === 'SNB')) && (
            <IvanSettlementCard key={settlement.date} settlement={settlement} settlements={settlements} saved={ivanEmails[settlement.date]} onSendIvan={onSendIvan} />
          )}

          <PayHistory weeks={payWeeks} settlements={settlements} showSnb={isOwner} isOwner={isOwner} />

          <section className={PANEL}>
            {/* By agent (Daniel 2026-11-28): each agent's unpaid trips; agents see their own in their TMS. */}
            <SectionTitle right={(
              <div className="flex flex-wrap gap-1" role="group" aria-label="Agent">
                {['', ...new Set(check.waiting.map(line => line.code))].map(code => {
                  const count = code ? check.waiting.filter(line => line.code === code).length : check.waiting.length;
                  return (
                    <button key={code || 'all'} type="button" aria-pressed={agent === code} onClick={() => setAgent(code)} className={segment(agent === code)} style={{ minHeight: 38 }}>
                      {code || 'All'} <span className="tabular-nums opacity-75">{count}</span>
                    </button>
                  );
                })}
              </div>
            )}>Not paid yet ({check.waiting.length})</SectionTitle>
            <UnpaidList lines={shownWaiting} onOpen={onOpen} />
          </section>

          {check.missing.length > 0 && (
            <section className={`${PANEL} border-amber-700/70`}>
              <SectionTitle>Booked, on neither list ({check.missing.length})</SectionTitle>
              <p className="px-4 pt-2 text-xs text-slate-400">Delivered a week or more before this settlement, not paid and not listed as unpaid. Ask Jorge, or it was paid on an older settlement.</p>
              <table className="w-full text-sm">
                <tbody className="divide-y divide-slate-800">
                  {check.missing.map(line => (
                    <tr key={line.freightBill}>
                      <td className={`${TD} font-semibold whitespace-nowrap`}>FB {line.freightBill}</td>
                      <td className={`${TD} tabular-nums whitespace-nowrap`}>{day(line.deliveryDate)}</td>
                      <td className={`${TD} text-slate-300`}>{who(line)}</td>
                      <td className={`${TD} text-right`}>{line.load && <button type="button" onClick={() => onOpen(line.customer, line.load)} className={OPEN_BUTTON} style={{ minHeight: 38 }}>Open</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          <section className={PANEL}>
            <SectionTitle>Paid ({check.paid.length})</SectionTitle>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-slate-100">
                <thead className="bg-slate-900/60">
                  <tr><th className={TH}>Freight bill</th><th className={`${TH} text-right`}>Gross</th><th className={`${TH} text-right`}>Commission revenue</th><th className={TH}>Load</th><th className={TH} aria-label="Open" /></tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {check.paid.map(line => (
                    <tr key={line.freightBill} className="hover:bg-slate-800/40">
                      <td className={`${TD} font-semibold whitespace-nowrap`}><span className="text-slate-400">{line.code}</span> {line.freightBill}</td>
                      <td className={`${TD} text-right tabular-nums`}>{dollars(line.gross)}</td>
                      <td className={`${TD} text-right tabular-nums text-slate-300`}>{dollars(line.commissionRevenue)}</td>
                      <td className={`${TD} text-slate-300`}>{line.load ? who(line) : ''}</td>
                      <td className={`${TD} text-right`}>{line.load && <button type="button" onClick={() => onOpen(line.customer, line.load)} className={OPEN_BUTTON} style={{ minHeight: 38 }}>Open</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

