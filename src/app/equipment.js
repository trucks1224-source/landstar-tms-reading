// Moved out of App.jsx (Daniel 2026-11-27: splitting the TMS's main file). App.jsx imports
// everything here, so it is used exactly as before.
function getEquipmentDescription(eCode) {
  const code = eCode?.trim().toUpperCase();
  switch (code) {
    case 'VE': return 'VAN:VAN';
    case 'VZ': return 'VAN:VAN, VAN:53VN, REFR:REFR';
    case 'VAN':
    case 'V': return 'VAN:VAN, VAN:53VN';
    case 'VM':
    case 'VT': return 'VAN:VAN, VAN:53VN';
    case 'VR': return 'VAN:VAN, REFR:REFR';
    case 'V,R': return 'VAN:VAN, REFR:REFR';
    case 'R': return 'REFR:REFR';
    case 'RZ': return 'REFR:REFR';
    // RE: Para's reefer, non-hazardous chemicals (like VE for vans; Daniel 2026-12-08, load 2295531).
    case 'RE': return 'REFR:REFR';
    // DAT's codes (Daniel 2026-12-09: "VF is van or flat, FT is flatbed with tarps").
    case 'VF': return 'VAN:VAN, 48FL, 53FL, FLAT';
    case 'FT': return '48FL, 53FL, FLAT (tarps), STEP:SD';
    case 'FD': return '48FL, 53FL, FLAT, STEP:SD';
    case 'F': return '48FL, 53FL, FLAT';
    case 'F,SD': return '48FL, 53FL, FLAT, STEP:SD';
    case 'FH': return '48FL, 53FL, FLAT, STEP:SD';
    case 'FV': return '48FL, 53FL, FLAT, STEP:SD';
    case 'FLCS': return 'FLCS';
    case 'SD': return 'STEP:SD';
    case 'D-LG': return 'Straight truck - liftgate required';
    case 'D-ST': return 'Straight truck';
    case 'D-RF': return 'Straight truck - reefer';
    case 'D-LG,D-ST': return 'D-LG, D-ST';
    case 'POWR': return 'Power only';
    case 'PWRD': return 'Power only (PWRD)';
    default: return eCode || 'VAN:VAN';
  }
}

// Power only with a team (UPS lists, Daniel 2026-12-02: "POWER ONLY W/ TEAM").
function isTeamPowerOnly(value) {
  return /POWER\s*ONLY\s*(W\/?|WITH)\s*TEAM/.test(String(value || '').toUpperCase());
}

function isTeamEquipment(value) {
  return ['VM', 'VT'].includes(String(value || '').trim().toUpperCase()) || isTeamPowerOnly(value);
}

// Team comes from the Team switch when set; otherwise team equipment (VM/VT) means team.
function isTeamLoad(load) {
  const team = String(load?.team || '').trim().toLowerCase();
  if (team === 'true') return true;
  if (team === 'false') return false;
  return isTeamEquipment(load?.eCode);
}

function normalizeEquipmentCode(value) {
  const code = String(value || '').trim().toUpperCase();
  if (!code) return '';
  if (/^D-(LG|ST|RF)/.test(code)) return code.replace(/\s/g, '');
  if (/STRAIGHT\s*TRUCK|SPRINTER|BOX\s*TRUCK|HOT\s*SHOT/.test(code)) {
    if (/REEFER|REFRIGERATED/.test(code)) return 'D-RF';
    return /LIFT\s*GATE/.test(code) && !/NO\s*LIFT\s*GATE|WITHOUT\s*(?:A\s*)?LIFT\s*GATE/.test(code) ? 'D-LG' : 'D-ST';
  }
  if (/CONESTOGA/.test(code)) return 'FLCS';
  // Step Deck before flatbed so "Flatbed or Step Deck" imports as SD.
  if (/STEP\s*DECK|STEPDECK|\bSTEP\b/.test(code)) return 'SD';
  if (/FLAT\s*BED|\bFLAT\b/.test(code)) return 'F';
  if (/\bVAN\b\s+OR\s+(REEFER|REFR)\b/.test(code)) return 'V,R';
  if (/REEFER|\bREFR/.test(code)) return 'R';
  if (/\bVAN\b/.test(code)) return 'V';
  return code;
}

// Liftgate-required freight cannot accept a straight truck without a liftgate.
function getLandstarEquipment2(ord) {
  if (ord?.equipment2 !== undefined) return ord.equipment2;
  // Power only brings no trailer: never a van alternate, team or not.
  if (['POWR', 'PWRD'].includes(getLandstarEquipmentCode(ord?.eCode))) return '';
  if (isTeamLoad(ord)) return '53VN';
  if (isFlatbedEquipment(ord?.eCode)) return 'STEP';
  const code = String(ord?.eCode || '').trim().toUpperCase();
  if (['D-ST', 'D-ST,D-LG', 'D-LG,D-ST'].includes(code.replace(/\s/g, ''))) return 'D-LG';
  if (code === 'V,R') return 'REFR';
  // Van or flatbed (DAT's VF): a van first, a flatbed as the second choice.
  if (code === 'VF') return 'FLAT';
  return '';
}

function getLandstarEquipmentCode(value) {
  const code = String(value || '').trim().toUpperCase();
  const equipmentCodes = {
    VZ: 'VAN',
    VAN: 'VAN',
    V: 'VAN',
    VT: 'VAN',
    VM: 'VAN',
    VE: 'VAN',
    VR: 'VAN',
    'V,R': 'VAN',
    VF: 'VAN',
    R: 'REFR',
    RZ: 'REFR',
    RE: 'REFR',
    F: 'FLAT',
    'F,SD': 'FLAT',
    // DAT's own codes (Daniel 2026-12-09: COOLM loads from DAT screenshots were refused as
    // "valid equipment"): FD flatbed or step deck, FT with tarps, FS with sides, FA air-ride.
    FD: 'FLAT',
    FT: 'FLAT',
    FS: 'FLAT',
    FA: 'FLAT',
    VA: 'VAN',
    FH: 'FH',
    FV: 'FLAT',
    FLCS: 'FLCS',
    SD: 'STEP',
    // Power only (Daniel 2026-12-01: UPS lists use POWR and PWRD, Landstar's own power-only codes).
    POWR: 'POWR',
    PWRD: 'PWRD',
    'POWER ONLY': 'POWR'
  };
  if (/^POWER\s*ONLY\b/.test(code)) return 'POWR';
  if (equipmentCodes[code]) return equipmentCodes[code];
  if (['D-ST', 'D-ST,D-LG', 'D-LG,D-ST'].includes(code.replace(/\s/g, ''))) return 'D-ST';
  if (code === 'D-LG' || code === 'D-RF') return code;
  if (code.includes('53 FEET') || code.includes('53FT') || code.includes('53 FT')) return '53VN';
  if (code.startsWith('VAN')) return 'VAN';
  if (code.startsWith('REFR') || code.startsWith('REEFER')) return 'REFR';
  if (code.startsWith('FLAT')) return 'FLAT';
  if (code.startsWith('STEP')) return 'STEP';
  return code.match(/\b(24VN|28VN|48VN|53VN|VAN|REFR|FLAT|48FL|53FL|STEP|53SD|SD)\b/)?.[0] || '';
}

function isFlatbedEquipment(value) {
  return ['F', 'F,SD', 'FH', 'FV', 'FD', 'FT', 'FS', 'FA'].includes(String(value || '').replace(/\s/g, '').toUpperCase());
}

export {
  getEquipmentDescription,
  isTeamEquipment,
  isTeamLoad,
  normalizeEquipmentCode,
  getLandstarEquipment2,
  getLandstarEquipmentCode,
  isFlatbedEquipment
};
