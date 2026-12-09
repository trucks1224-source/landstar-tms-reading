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

// ---------- SAFER Company Snapshot (no key needed) ----------
// Used until the FMCSA WebKey is in .env (Daniel 2026-12-08: the FMCSA developer site kept failing
// to sign him in; "use the SAFER lookup for now"). Reads FMCSA's public snapshot page, so it shows
// authority, USDOT status, out-of-service date, safety rating and trucks, but no insurance amounts.
const SAFER = 'https://safer.fmcsa.dot.gov/query.asp';

const htmlEntities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function snapshotLines(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/gi, ' ')
    .replace(/<[^>]+>/g, '\n')
    .replace(/&(#\d+|[a-z]+);/gi, (all, name) => (name[0] === '#' ? String.fromCharCode(Number(name.slice(1))) : htmlEntities[name.toLowerCase()] ?? all))
    .split('\n').map(line => line.replace(/[\s ]+/g, ' ').trim()).filter(Boolean);
}

// The SAFER snapshot page -> the fields the check needs (null when SAFER has no such MC).
export function parseSaferSnapshot(html) {
  const lines = snapshotLines(html);
  if (lines.some(line => /^Record Not Found$/i.test(line)) || !lines.some(line => /^USDOT Number:$/i.test(line))) return null;
  // Table rows first: <TH>Label:</TH> <TD>value</TD> (a value can itself contain "AUTHORIZED FOR:").
  const cells = new Map();
  for (const [, label, value] of String(html || '').matchAll(/<TH\b[^>]*>([\s\S]*?)<\/TH>\s*<TD\b[^>]*>([\s\S]*?)<\/TD>/gi)) {
    const key = snapshotLines(label).join(' ').toLowerCase();
    if (key && !cells.has(key)) cells.set(key, snapshotLines(value).join(' '));
  }
  const after = (label, skip = 0) => {
    if (!skip && cells.has(label.toLowerCase())) return cells.get(label.toLowerCase());
    const index = lines.findIndex(line => line.toLowerCase() === label.toLowerCase());
    if (index < 0) return '';
    const value = lines[index + 1 + skip] || '';
    return /:$/.test(value) ? '' : value;
  };
  const address = after('Physical Address:', 1);
  return {
    usdotStatus: after('USDOT Status:'),
    oosDate: after('Out of Service Date:'),
    dot: after('USDOT Number:'),
    authority: after('Operating Authority Status:'),
    legalName: after('Legal Name:'),
    dbaName: after('DBA Name:'),
    powerUnits: after('Power Units:'),
    place: (address.match(/^(.+?,\s*[A-Z]{2})\b/) || [])[1] || '',
    rating: after('Rating:')
  };
}

export function judgeSaferCarrier(mc, snap) {
  if (!snap || !snap.dot) return { level: 'bad', mc, name: '', dot: '', problems: [`MC ${mc} was not found at FMCSA (SAFER)`], notes: [], source: 'SAFER' };
  const problems = [];
  const notes = [];
  if (!/^ACTIVE/i.test(snap.usdotStatus)) problems.push(`USDOT status ${snap.usdotStatus || 'unknown'}`);
  if (snap.oosDate && !/^none$/i.test(snap.oosDate)) problems.push(`out of service since ${snap.oosDate}`);
  const authority = snap.authority.toUpperCase();
  if (!authority || /NOT AUTHORIZED/.test(authority)) problems.push(`no active operating authority${snap.authority ? ` (${snap.authority.replace(/\s*For Licensing.*$/i, '')})` : ''}`);
  else if (!/PROPERTY/.test(authority)) problems.push(`not authorized for property (freight): ${snap.authority.replace(/\s*For Licensing.*$/i, '')}`);
  const rating = snap.rating.toLowerCase();
  if (rating.startsWith('unsatisfactory')) problems.push('safety rating UNSATISFACTORY');
  else if (rating.startsWith('conditional')) notes.push('safety rating Conditional');
  else if (rating.startsWith('satisfactory')) notes.push('safety rating Satisfactory');
  if (snap.powerUnits) notes.push(`${snap.powerUnits} truck(s)`);
  if (snap.place) notes.push(snap.place);
  notes.push('insurance not checked (SAFER)');
  return {
    level: problems.length ? 'bad' : rating.startsWith('conditional') ? 'warn' : 'ok',
    mc, dot: snap.dot, name: snap.legalName || snap.dbaName || '', problems, notes, source: 'SAFER'
  };
}

async function checkCarrierSafer(mc, fetchImpl) {
  const url = `${SAFER}?searchtype=ANY&query_type=queryCarrierSnapshot&query_param=MC_MX&query_string=${encodeURIComponent(mc)}`;
  const response = await fetchImpl(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) LandstarTMS', Accept: 'text/html' } });
  if (!response.ok) throw new Error(`FMCSA SAFER answered HTTP ${response.status}`);
  return judgeSaferCarrier(mc, parseSaferSnapshot(await response.text()));
}

export async function checkCarrierMc(rawMc, { webKey = process.env.FMCSA_WEBKEY, fetchImpl = fetch, now = Date.now() } = {}) {
  const mc = cleanMc(rawMc);
  if (!/^\d{3,8}$/.test(mc)) return { status: 400, body: { error: 'Type an MC number (digits only).' } };
  const cached = cache.get(mc);
  if (cached && now - cached.at < CACHE_MS) return { status: 200, body: { ...cached.result, cached: true } };
  if (!webKey) {
    // No FMCSA key yet: the public SAFER snapshot instead.
    const result = { ...(await checkCarrierSafer(mc, fetchImpl)), checkedAt: new Date(now).toISOString() };
    cache.set(mc, { at: now, result });
    return { status: 200, body: result };
  }
  const key = `webKey=${encodeURIComponent(webKey)}`;
  const carrier = firstCarrier(await qcJson(fetchImpl, `${QC}/carriers/docket-number/${mc}?${key}`));
  const authority = carrier?.dotNumber
    ? firstAuthority(await qcJson(fetchImpl, `${QC}/carriers/${encodeURIComponent(carrier.dotNumber)}/authority?${key}`).catch(() => null))
    : null;
  const result = { ...judgeCarrier(mc, carrier, authority), checkedAt: new Date(now).toISOString() };
  cache.set(mc, { at: now, result });
  return { status: 200, body: result };
}
