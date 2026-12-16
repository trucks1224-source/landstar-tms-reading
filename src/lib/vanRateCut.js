// RXO VAN and Para van loads start below the DAT rate (Daniel 2026-12-16: "Under 1000 take 100, 1000 and 2000
// take 200, 2000 to 3000 take 250, 3000 and up take 350 off" - "only RXO van" - "do the same thing Para van
// loads"). Built like the Coolmore flatbed cut (coolmRateCut.js): only the rate a DAT lookup fills in; a rate
// typed by hand or a saved lane rate is never changed.

const key = name => String(name || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
// RXO's VAN section and the big list's vans given to SNB and AHP (Daniel 2026-12-16: "Yes, cut them too"); not its
// Reefer, Flat, Haz, Panels or UPS lists.
const isRxoVan = name => /^RXO2429200(VANS?|SNB|AHP)$/.test(key(name));
const isPara = name => /^PARA1522166/.test(key(name));
const isHazmat = load => String(load?.hazmat || '').toLowerCase() === 'true' || /^(VZ|RZ|FV)$/i.test(String(load?.eCode || '').trim());
// Landstar van codes start with V (V, VR, V53...); VZ is a hazmat van.
const isVanEquipment = load => /^V/i.test(String(load?.eCode || '').trim()) && !isHazmat(load);

// Para: its VAN account, or a van load (not hazmat) on another Para list (the non-hazmat ATZ list).
function takesVanCut(account, load) {
  if (isRxoVan(account)) return !isHazmat(load);
  if (!isPara(account) || isHazmat(load) || /\b(HAZ|HAZMAT|ATZH|FLAT|REEFER)\b/.test(String(account).toUpperCase().replace(/\s+-\s+ATZ H\b/, ' ATZH'))) return false;
  return /\bVANS?\b/i.test(String(account)) || isVanEquipment(load);
}

// The cut for a DAT rate: under 1000 -> 100; 1000 to 2000 -> 200; 2000 to 3000 -> 250; 3000 and up -> 350.
export function vanCut(rate) {
  const value = Number(rate) || 0;
  if (!(value > 0)) return 0;
  if (value < 1000) return 100;
  if (value < 2000) return 200;
  if (value < 3000) return 250;
  return 350;
}

// { rateInput, rateSource, ... } from the DAT rate lookup -> the same, lowered for an RXO VAN or Para van load.
export function applyVanRateCut(info, account, load) {
  if (!info || info.rateSource !== 'dat-api' || info.datRateCut || !takesVanCut(account, load)) return info;
  const rate = Number(info.rateInput) || 0;
  const cut = vanCut(rate);
  if (!cut) return info;
  return { ...info, rateInput: String(Math.round(rate - cut)), datRateBeforeCut: Math.round(rate), datRateCut: cut };
}
