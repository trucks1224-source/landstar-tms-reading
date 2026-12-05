// ⚙ My Settings → Team status, in Daniel's TMS only (Daniel 2026-11-27: see if a teammate's side
// broke without them having to tell him). Reads the team_status table (supabase/team-status.sql)
// that each teammate's TMS fills every 2 minutes (src/lib/teamStatus.js).
import React, { useEffect, useState } from 'react';
import { describeTeamStatus, ago } from '../lib/teamStatus.js';

const dot = { ok: 'bg-emerald-400', warn: 'bg-amber-400', down: 'bg-red-500' };

function Light({ part }) {
  if (!part) return null;
  return (
    <span className="flex items-center gap-1.5">
      <span className={`inline-block w-2.5 h-2.5 rounded-full ${dot[part.level] || dot.warn}`} aria-hidden="true" />
      {part.text}
    </span>
  );
}

// Bots asking to connect through the cloud (api/_lib/teamBotRequest.js; Daniel 2026-12-04: Jorge's Chrome never
// lets his TMS reach his bot). Daniel approves one for a teammate: the bot's key hash joins that
// teammate's bot keys (team_data 'teamBotKeys', newest 3), and the request goes away.
const parseValue = value => { try { return value ? JSON.parse(value) || {} : {}; } catch { return {}; } };
async function readTeamValue(supabase, key) {
  const { data } = await supabase.from('team_data').select('value').eq('key', key).maybeSingle();
  return parseValue(data?.value);
}
async function writeTeamValue(supabase, key, value) {
  const { error } = await supabase.from('team_data').upsert({ key, value: JSON.stringify(value), updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (error) throw error;
}

export default function TeamStatusPanel({ supabase }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [requests, setRequests] = useState({});
  const [busy, setBusy] = useState('');

  useEffect(() => {
    if (!supabase) return undefined;
    let cancelled = false;
    const load = async () => {
      const { data, error: loadError } = await supabase.from('team_status').select('*').order('name');
      if (cancelled) return;
      if (loadError) setError(/does not exist|schema cache/i.test(loadError.message) ? 'The team status table is not set up yet (supabase/team-status.sql).' : loadError.message);
      else { setError(''); setRows(data || []); }
      const waiting = await readTeamValue(supabase, 'teamBotRequests').catch(() => ({}));
      if (!cancelled) setRequests(waiting);
    };
    load();
    const timer = setInterval(load, 30 * 1000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [supabase]);

  const connect = async (hash, row) => {
    setBusy(hash);
    try {
      const [keys, waiting] = await Promise.all([readTeamValue(supabase, 'teamBotKeys'), readTeamValue(supabase, 'teamBotRequests')]);
      if (!waiting[hash]) throw new Error('That bot is no longer asking.');
      const entry = keys[row.user_id] || { email: '', revoked: false, keys: [] };
      keys[row.user_id] = { ...entry, revoked: false, keys: [...(entry.keys || []).filter(item => item.hash !== hash), { hash, at: new Date().toISOString() }].slice(-3) };
      delete waiting[hash];
      await writeTeamValue(supabase, 'teamBotKeys', keys);
      await writeTeamValue(supabase, 'teamBotRequests', waiting);
      setRequests(waiting);
    } catch (connectError) {
      setError(`Could not connect the bot: ${connectError.message}`);
    } finally {
      setBusy('');
    }
  };
  const dismiss = async hash => {
    setBusy(hash);
    try {
      const waiting = await readTeamValue(supabase, 'teamBotRequests');
      delete waiting[hash];
      await writeTeamValue(supabase, 'teamBotRequests', waiting);
      setRequests(waiting);
    } finally {
      setBusy('');
    }
  };

  const now = Date.now();
  const waitingList = Object.entries(requests || {}).sort((a, b) => b[1].at - a[1].at);
  return (
    <fieldset className="border border-[#1c2541] rounded p-2 text-xs text-gray-300">
      <legend className="px-1 text-gray-400">Team status</legend>
      {waitingList.length > 0 && (
        <div className="mb-2 rounded border border-amber-600 bg-amber-900/30 p-2 space-y-2" role="alert">
          <p className="font-bold text-amber-200">A teammate's bot wants to connect through the cloud</p>
          {waitingList.map(([hash, request]) => {
            const matches = (rows || []).filter(row => row.posting_code && row.posting_code.toUpperCase() === request.postingCode);
            const choices = matches.length ? matches : (rows || []);
            return (
              <div key={hash} className="space-y-1">
                <p className="text-gray-200">Posting code <b>{request.postingCode || '?'}</b>{request.computer ? ` · computer ${request.computer}` : ''} · {ago(now - Number(request.at || now))}</p>
                <div className="flex flex-wrap gap-2">
                  {choices.map(row => (
                    <button key={row.user_id} type="button" disabled={busy === hash} onClick={() => connect(hash, row)}
                      className="px-3 rounded bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white font-semibold cursor-pointer" style={{ minHeight: 38 }}>
                      Connect to {row.name || 'teammate'}{row.posting_code ? ` (${row.posting_code})` : ''}
                    </button>
                  ))}
                  <button type="button" disabled={busy === hash} onClick={() => dismiss(hash)}
                    className="px-3 rounded bg-slate-700 hover:bg-slate-600 disabled:opacity-50 text-white cursor-pointer" style={{ minHeight: 38 }}>
                    Not mine
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {error && <p className="text-amber-300">{error}</p>}
      {!error && rows === null && <p className="text-gray-500">Loading...</p>}
      {!error && rows?.length === 0 && <p className="text-gray-500">No TMS has reported its status yet.</p>}
      {!error && rows?.length > 0 && (
        <ul className="space-y-2">
          {rows.map(row => {
            const status = describeTeamStatus(row, now);
            return (
              <li key={row.user_id} className="border-t border-[#1c2541] pt-1.5 first:border-0 first:pt-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-white">{row.name || 'Teammate'}{row.posting_code ? ` (${row.posting_code})` : ''}</span>
                  <span className="text-gray-500">{row.last_export_at ? `last export ${ago(now - Date.parse(row.last_export_at))}` : 'no export yet'}</span>
                </div>
                <div className="mt-0.5 flex flex-wrap gap-x-4 gap-y-0.5">
                  <Light part={status.tms} />
                  <Light part={status.bot} />
                  <Light part={status.chat} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </fieldset>
  );
}
