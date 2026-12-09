// Carrier check by MC number from FMCSA's free QCMobile API (Daniel, 2026-12-08: "carrier check").
// Needs a free FMCSA WebKey in .env as FMCSA_WEBKEY (mobile.fmcsa.dot.gov -> sign in -> My WebKeys).
// Read-only. Shown next to AMERI carrier emails so Daniel can confirm the MC before asking AMERICO.
const QC = 'https://mobile.fmcsa.dot.gov/qc/services';
const CACHE_MS = 6 * 3600000;
const cache = new Map();

export const cleanMc = value => String(value || '').replace(/^\s*(?:MC|M\.C\.)\s*[-#:]?\s*/i, '').replace(/\D/g, '').replace(/^0+/, '');

const firstCarrier = body => {
  const content = body?.content;
  const item = Array.isArray(content) ? content[0] : content;
  return item?.carrier || item || null;
};
const firstAuthority = body => {
  const content = body?.content;
  const item = Array.isArray(content) ? content[0] : content;
  return item?.carrierAuthority || item || null;
};
const yes = value => String(value ?? '').trim().toUpperCase() === 'Y';
const money = thousands => `$${(Number(thousands) * 1000).toLocaleString('en-US')}`;

// FMCSA's answer -> { level: 'ok' | 'warn' | 'bad', name, dot, mc, problems[], notes[] }.
export function judgeCarrier(mc, carrier, authority) {
  if (!carrier || !carrier.dotNumber) {
    return { level: 'bad', mc, name: '', dot: '', problems: [`MC ${mc} was not found at FMCSA`], notes: [] };
  }
  const problems = [];
  const notes = [];
  if (!yes(carrier.allowedToOperate)) problems.push('NOT allowed to operate');
  if (String(carrier.statusCode || '').toUpperCase() === 'I') problems.push('USDOT status inactive');
  if (carrier.oosDate) problems.push(`out of service since ${String(carrier.oosDate).slice(0, 10)}`);
  if (authority) {
    const active = ['commonAuthorityStatus', 'contractAuthorityStatus'].some(key => String(authority[key] || '').toUpperCase() === 'A');
    if (!active) problems.push('no active common or contract authority');
    if (authority.authorizedForProperty !== undefined && !yes(authority.authorizedForProperty)) problems.push('not authorized for property (freight)');
  }
  const rating = String(carrier.safetyRating || '').toUpperCase();
  if (rating === 'U') problems.push('safety rating UNSATISFACTORY');
  else if (rating === 'C') notes.push('safety rating Conditional');
  const onFile = Number(carrier.bipdInsuranceOnFile);
  const required = Number(carrier.bipdInsuranceRequired ?? carrier.bipdRequiredAmount);
  if (!(onFile > 0)) problems.push('no liability insurance on file');
  else if (required > 0 && onFile < required) problems.push(`liability insurance ${money(onFile)} is below the required ${money(required)}`);
  else notes.push(`liability insurance ${money(onFile)} on file`);
  if (!(Number(carrier.cargoInsuranceOnFile) > 0)) notes.push('no cargo insurance on file at FMCSA');
  if (carrier.totalPowerUnits !== undefined) notes.push(`${Number(carrier.totalPowerUnits) || 0} truck(s)`);
  const place = [carrier.phyCity, carrier.phyState].filter(Boolean).join(', ');
  if (place) notes.push(place);
  return {
    level: problems.length ? 'bad' : rating === 'C' ? 'warn' : 'ok',
    mc, dot: String(carrier.dotNumber), name: String(carrier.legalName || carrier.dbaName || '').trim(), problems, notes
  };
}

async function qcJson(fetchImpl, url) {
  const response = await fetchImpl(url, { headers: { Accept: 'application/json' } });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`FMCSA answered HTTP ${response.status}`);
  return response.json();
}

export async function checkCarrierMc(rawMc, { webKey = process.env.FMCSA_WEBKEY, fetchImpl = fetch, now = Date.now() } = {}) {
  const mc = cleanMc(rawMc);
  if (!/^\d{3,8}$/.test(mc)) return { status: 400, body: { error: 'Type an MC number (digits only).' } };
  if (!webKey) return { status: 503, body: { error: 'Carrier check needs the free FMCSA key: add FMCSA_WEBKEY to .env on the bot computer.' } };
  const cached = cache.get(mc);
  if (cached && now - cached.at < CACHE_MS) return { status: 200, body: { ...cached.result, cached: true } };
  const key = `webKey=${encodeURIComponent(webKey)}`;
  const carrier = firstCarrier(await qcJson(fetchImpl, `${QC}/carriers/docket-number/${mc}?${key}`));
  const authority = carrier?.dotNumber
    ? firstAuthority(await qcJson(fetchImpl, `${QC}/carriers/${encodeURIComponent(carrier.dotNumber)}/authority?${key}`).catch(() => null))
    : null;
  const result = { ...judgeCarrier(mc, carrier, authority), checkedAt: new Date(now).toISOString() };
  cache.set(mc, { at: now, result });
  return { status: 200, body: result };
}
