// 📱 Bots on/off from the phone (Daniel 2026-11-28), on the TMS website for Daniel only. The switch
// is saved in team_data ('botControl'); his computer checks it every 30 seconds
// (bot/phone-control.js through the TMS server), turns the bots on or off, and reports back
// ('botState'). The bots sign in to Landstar by themselves with their saved sign-ins.
import React, { useEffect, useState } from 'react';
import { describeComputerState } from './phoneBots.js';

export default function PhoneBotSwitch({ supabase }) {
  const [state, setState] = useState(null);
  const [pending, setPending] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!supabase) return undefined;
    let cancelled = false;
    const load = async () => {
      const { data, error: loadError } = await supabase.from('team_data').select('key, value').in('key', ['botState', 'botControl']);
      if (cancelled) return;
      if (loadError) { setError(loadError.message); return; }
      const parse = key => { try { return JSON.parse(data.find(row => row.key === key)?.value || 'null'); } catch { return null; } };
      setError('');
      setState({ computer: parse('botState'), control: parse('botControl') });
    };
    load();
    const timer = setInterval(load, 15000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [supabase]);

  const view = describeComputerState(state?.computer, state?.control);
  const flip = async () => {
    const enabled = !view.on;
    setPending(enabled);
    const { error: saveError } = await supabase.from('team_data')
      .upsert({ key: 'botControl', value: JSON.stringify({ enabled, at: Date.now() }), updated_at: new Date().toISOString() }, { onConflict: 'key' });
    if (saveError) { setError(saveError.message); setPending(null); return; }
    setState(current => ({ ...current, control: { enabled, at: Date.now() } }));
    setTimeout(() => setPending(null), 45000);
  };

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm normal-case tracking-normal" title={view.detail}>
      <span className="font-semibold text-gray-300">Bots on my computer:</span>
      <span className={`inline-block w-2.5 h-2.5 rounded-full ${view.level === 'ok' ? 'bg-emerald-400' : view.level === 'warn' ? 'bg-amber-400' : 'bg-red-500'}`} aria-hidden="true" />
      <span className="text-gray-200">{pending !== null ? `Turning bots ${pending ? 'on' : 'off'}…` : view.text}</span>
      <button type="button" onClick={flip} disabled={!supabase || pending !== null}
        className={`px-3 rounded text-white font-semibold disabled:opacity-50 ${view.on ? 'bg-red-700 hover:bg-red-600' : 'bg-emerald-700 hover:bg-emerald-600'}`}
        style={{ minHeight: 38 }}>
        {view.on ? 'Turn bots off' : 'Turn bots on'}
      </button>
      {error && <span className="text-amber-300">{error}</span>}
    </div>
  );
}
