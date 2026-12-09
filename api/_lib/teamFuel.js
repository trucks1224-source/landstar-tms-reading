// The weekly fuel email updates every teammate's fuel too (Daniel 2026-12-09: "make the weekly fuel
// email update teammates automatically"). Daniel's TMS finds the email (api/_lib/gmailThread.js
// findFuelEmail) and saves his own fuel; then it calls this (action 'teamFuel', local TMS server
// only) to write the same rates into each teammate's saved settings (app_data landstar_profile)
// and raise their settings version, so a teammate's open TMS reloads it instead of saving its
// old copy over it. Only the fuel changes; a teammate already on these rates is left alone.
import { getServiceClient } from './server.js';
import { normalizeFuelSurchargeRates } from '../../src/app/fuelSurcharge.js';
import { TMS_OWNER_ID } from '../../src/lib/teamAdmin.js';

const FUEL_KEYS = ['east', 'midwest', 'west', 'newEngland'];

// Rates as the fuel email gives them -> the saved form, or null when they do not look like $/mile.
export function cleanFuelRates(rates) {
  if (!rates || typeof rates !== 'object') return null;
  const clean = normalizeFuelSurchargeRates(rates);
  return FUEL_KEYS.every(key => Number(clean[key]) >= 0.3 && Number(clean[key]) <= 2.5) ? clean : null;
}

const parse = text => { try { const value = JSON.parse(text); return value && typeof value === 'object' ? value : null; } catch { return null; } };

export async function pushTeamFuel({ rates }, { client = getServiceClient(), ownerId = TMS_OWNER_ID, now = () => new Date().toISOString() } = {}) {
  const fuel = cleanFuelRates(rates);
  if (!fuel) return { status: 400, body: { error: 'Those fuel rates do not look right; teammates were not changed.' } };
  if (!client) return { status: 503, body: { error: 'The database is not set up on this computer.' } };
  const { data: rows, error } = await client.from('app_data').select('user_id, value, updated_at').eq('key', 'landstar_profile').neq('user_id', ownerId);
  if (error) throw new Error(`Could not read teammates' settings: ${error.message}`);
  const updated = [];
  const unchanged = [];
  const failed = [];
  for (const row of rows || []) {
    const profile = parse(row.value);
    if (!profile) { failed.push(row.user_id); continue; }
    if (profile.fuelSurcharge && JSON.stringify(normalizeFuelSurchargeRates(profile.fuelSurcharge)) === JSON.stringify(fuel)) {
      unchanged.push(row.user_id);
      continue;
    }
    // Only if the settings were not saved again since they were read (a teammate saving at this moment wins;
    // the next fuel check tries again).
    const { data: saved, error: saveError } = await client.from('app_data')
      .update({ value: JSON.stringify({ ...profile, fuelSurcharge: fuel }), updated_at: now() })
      .eq('key', 'landstar_profile').eq('user_id', row.user_id).eq('updated_at', row.updated_at)
      .select('user_id');
    if (saveError || !saved?.length) { failed.push(row.user_id); continue; }
    const { data: versionRow } = await client.from('app_data').select('value')
      .eq('key', 'landstar_dataVersion').eq('user_id', row.user_id).maybeSingle();
    const versions = parse(versionRow?.value);
    if (versions) {
      versions.landstar_profile = (Number(versions.landstar_profile) || 0) + 1;
      await client.from('app_data').update({ value: JSON.stringify(versions), updated_at: now() })
        .eq('key', 'landstar_dataVersion').eq('user_id', row.user_id);
    }
    updated.push(row.user_id);
  }
  return { status: 200, body: { fuel, updated, unchanged, failed } };
}
