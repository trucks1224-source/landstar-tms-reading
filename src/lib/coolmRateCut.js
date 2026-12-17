// Coolmore flatbed loads from DAT start below the DAT rate (Daniel 2026-12-15: "for customer COOL I need
// to get a better ... rate from DAT or I need to lower the loads. When we import from DAT any flatbed that
// is under $1500 bring it down $200, from 1500 to 2200 bring it down 300, anything over 2200 down 350,
// anything over 3000 down 400"). Only the rate a DAT import fills in; a rate typed by hand or a saved lane
// rate is never changed.

const isCoolm = name => /^COOLM\b/i.test(String(name || '').trim());
const isFlatAccount = name => /\b(FLAT|FLATBED|FB)\b/i.test(String(name || ''));
// Landstar flatbed codes start with F (F, FD, FT...); "48FL", "53FL" in DAT's words too.
const isFlatEquipment = code => /^F/i.test(String(code || '').trim()) || /\bFL(AT)?\b/i.test(String(code || ''));

// The cut for a DAT rate: under 1500 -> 200; 1500 to 2200 -> 300; over 2200 -> 350; over 3000 -> 400.
export function coolmFlatCut(rate) {
  const value = Number(rate) || 0;
  if (!(value > 0)) return 0;
  if (value < 1500) return 200;
  if (value <= 2200) return 300;
  if (value <= 3000) return 350;
  return 400;
}

// { rateInput, rateSource, ... } from the DAT rate lookup -> the same, lowered for a Coolmore flatbed load.
export function applyCoolmFlatCut(info, account, load) {
  if (!info || info.rateSource !== 'dat-api' || !isCoolm(account)) return info;
  if (!isFlatAccount(account) && !isFlatEquipment(load?.eCode)) return info;
  const rate = Number(info.rateInput) || 0;
  const cut = coolmFlatCut(rate);
  if (!cut) return info;
  return { ...info, rateInput: String(Math.round(rate - cut)), datRateBeforeCut: Math.round(rate), datRateCut: cut };
}
