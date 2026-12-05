// Bot activity window (Daniel 2026-12-05): what happened to each export file today and what went
// wrong, read from the bot computer (GET /activity, bot/activity.js), so a problem can be seen
// without screenshots of the bot windows. Opened from ⚙ System check. Large text, big buttons
// (see memory: large click targets ~38px). Refreshes every 30 seconds while open.
import { useState, useEffect } from 'react';

const ACTIVITY_URL = 'http://127.0.0.1:47615/activity';

const BOT_NAMES = {
  upload: 'Posting bot', rates: 'Rate bot', removal: 'Removal bot', refresh: 'Refresh bot', helper: 'Helper bot',
  emailbot: 'Email bot', chatbot: 'Chat bot', watchdog: 'Watchdog'
};
const botName = bot => BOT_NAMES[bot] || bot;

const STAGE_STYLES = {
  waiting: 'bg-slate-600 text-white',
  checked: 'bg-sky-700 text-white',
  review: 'bg-amber-500 text-black',
  uploaded: 'bg-emerald-600 text-white',
  error: 'bg-red-600 text-white',
  skipped: 'bg-slate-500 text-white',
  held: 'bg-violet-700 text-white'
};

const SUMMARY = [
  ['waiting', 'Waiting'], ['checked', 'Rate-checked'], ['review', 'Uploading / to look at'],
  ['uploaded', 'Uploaded'], ['error', 'Landstar errors']
];

const clock = ms => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

function summarize(exports) {
  const counts = {};
  (exports || []).forEach(item => { counts[item.stage] = (counts[item.stage] || 0) + 1; });
  return SUMMARY.filter(([stage]) => counts[stage]).map(([stage, label]) => ({ stage, label, count: counts[stage] }));
}

function BotActivity({ onClose }) {
  const [report, setReport] = useState(undefined);
  const [open, setOpen] = useState(() => new Set());
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const response = await fetch(ACTIVITY_URL, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const next = await response.json();
        if (!cancelled) setReport(next);
      } catch {
        if (!cancelled) setReport(null);
      }
    };
    void load();
    const timer = setInterval(load, 30000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [refresh]);
  const toggle = file => setOpen(current => {
    const next = new Set(current);
    if (next.has(file)) next.delete(file); else next.add(file);
    return next;
  });
  const button = 'min-h-[38px] px-3 rounded font-semibold cursor-pointer';
  return (
    <div className="fixed inset-0 z-[80] bg-black/60 flex items-start justify-center p-4 overflow-y-auto" role="dialog" aria-label="Bot activity">
      <div className="w-[min(920px,96vw)] bg-slate-900 border border-slate-600 rounded-lg p-4 text-sm text-gray-200 shadow-2xl space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-extrabold text-white">📋 Bot activity</h2>
          <div className="flex gap-2">
            <button type="button" onClick={() => setRefresh(value => value + 1)} className={`${button} bg-slate-700 hover:bg-slate-600 text-white`}>↻ Refresh</button>
            <button type="button" onClick={onClose} className={`${button} bg-slate-700 hover:bg-slate-600 text-white`} aria-label="Close bot activity">✕ Close</button>
          </div>
        </div>

        {report === undefined && <p className="text-gray-400">Reading the bot computer…</p>}
        {report === null && (
          <p className="text-amber-300">The bot computer is not answering. The bots may be restarting; this refreshes by itself every 30 seconds.</p>
        )}
        {report && (
          <>
            <div className="flex flex-wrap gap-2">
              {summarize(report.exports).map(item => (
                <span key={item.stage} className={`px-2 py-1 rounded font-bold ${STAGE_STYLES[item.stage]}`}>{item.label}: {item.count}</span>
              ))}
              {!report.exports?.length && <span className="text-gray-400">No exports in the last 24 hours.</span>}
            </div>

            <section>
              <h3 className="font-bold text-white mb-1">Problems today{report.problems?.length ? ` (${report.problems.length})` : ''}</h3>
              {!report.problems?.length && <p className="text-emerald-300">No problems in today's bot logs. ✓</p>}
              <ul className="space-y-1">
                {(report.problems || []).map(item => (
                  <li key={`${item.bot}|${item.text}`} className="bg-red-950/50 border border-red-800 rounded px-2 py-1">
                    <span className="font-mono text-red-200">{item.time}</span>
                    <span className="font-semibold text-white"> · {botName(item.bot)}</span>
                    {item.count > 1 && <span className="text-red-300"> · {item.count} times since {item.firstTime}</span>}
                    <div className="text-gray-100 break-words">{item.text.replace(/^ERROR\s*/, '')}</div>
                  </li>
                ))}
              </ul>
            </section>

            <section>
              <h3 className="font-bold text-white mb-1">Exports (last 24 hours, newest first)</h3>
              <ul className="space-y-1">
                {(report.exports || []).map(item => (
                  <li key={item.file} className="bg-slate-800 rounded">
                    <button type="button" onClick={() => toggle(item.file)} aria-expanded={open.has(item.file)}
                      className="w-full min-h-[38px] px-2 py-1 flex flex-wrap items-center gap-2 text-left cursor-pointer">
                      <span className={`px-2 py-0.5 rounded text-xs font-bold ${STAGE_STYLES[item.stage] || STAGE_STYLES.waiting}`}>{item.label}</span>
                      <span className="font-semibold text-white">{item.customer}</span>
                      <span className="text-gray-400">exported {clock(item.exportedAt)}{item.changedAt - item.exportedAt > 60000 ? ` · last change ${clock(item.changedAt)}` : ''}</span>
                      {item.steps?.length > 0 && <span className="ml-auto text-gray-400">{open.has(item.file) ? '▴' : '▾'} {item.steps.length} step{item.steps.length === 1 ? '' : 's'}</span>}
                    </button>
                    {open.has(item.file) && item.steps?.length > 0 && (
                      <ol className="px-3 pb-2 space-y-0.5">
                        {item.steps.map((step, index) => (
                          <li key={index} className="text-gray-300"><span className="font-mono text-gray-400">{step.time}</span> · {botName(step.bot)}: {step.text}</li>
                        ))}
                      </ol>
                    )}
                  </li>
                ))}
              </ul>
            </section>
            <p className="text-gray-500 text-xs">From the bot computer at {clock(report.at)} · refreshes every 30 seconds</p>
          </>
        )}
      </div>
    </div>
  );
}

export { ACTIVITY_URL, summarize, botName, BotActivity };
