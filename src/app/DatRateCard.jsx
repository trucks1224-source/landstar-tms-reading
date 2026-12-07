// DAT's rate card, the way DAT shows it (Daniel 2026-12-07, DAT production sign-off: "they need
// me to show this information on my TMS"): rate type, time frame and area ("30 Day (3dz - mkt)"),
// the best-fit badge, the rate with its low-high range, reports, companies and rate strength. Fuel
// is shown on its own line. Shown on a load whose rate came from DAT (api/dat-rate.js details).

import { datRateHeading, datRateTitle } from './datRateText.js';

export { datRateHeading, datRateTitle };

const money = value => (Number.isFinite(Number(value)) && value !== null
  ? `$${Math.round(Number(value)).toLocaleString('en-US')}` : '—');
const perMile = value => (Number.isFinite(Number(value)) && value !== null ? `$${Number(value).toFixed(2)}` : '—');

export default function DatRateCard({ details }) {
  if (!details || !details.perTrip) return null;
  const { perTrip, reports, companies, rateStrength } = details;
  const areaNames = [details.origin?.name, details.destination?.name].filter(Boolean).join(' → ');
  return (
    <div className="mt-2 rounded-lg border border-slate-500/40 bg-[#0b132b] p-3 text-slate-100" data-testid="dat-rate-card">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-bold">{datRateTitle(details)}</span>
        <span className="text-[10px] font-semibold text-slate-400">Powered by DAT</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold" title={areaNames ? `Area: ${areaNames}` : undefined}>{datRateHeading(details)}</span>
        {details.bestFit && (
          <span className="rounded bg-slate-600 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide">Best fit rate</span>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-2xl font-extrabold">{money(perTrip.rate)}</div>
          <div className="text-xs text-slate-400">({money(perTrip.low)} - {money(perTrip.high)})</div>
        </div>
        <div className="text-sm text-slate-300 leading-6">
          <div>📄 {reports} report{reports === 1 ? '' : 's'}</div>
          <div>🏢 {companies} compan{companies === 1 ? 'y' : 'ies'}</div>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-300">
        {rateStrength !== null && rateStrength !== undefined && (
          <span className="rounded-full bg-blue-900/70 px-2 py-0.5 font-bold text-blue-200">{rateStrength} RATE STRENGTH</span>
        )}
        <span>{perMile(details.perMile?.rate)}/mi</span>
        {details.fuelPerTrip ? <span>· fuel {money(details.fuelPerTrip)} ({perMile(details.fuelPerMile)}/mi)</span> : null}
        {areaNames ? <span>· {areaNames}</span> : null}
      </div>
    </div>
  );
}
