// Teammates' bookings in Daniel's Bookings Report (Daniel 2026-12-07: "ANP loads should go to my
// booking report"). Olga (agent ANP) books in her own accounts (R X O 2429200 - ATZ, Para ...),
// which Daniel's TMS cannot see; her TMS only keeps its booking log in her browser. Her booked
// loads are in personal_loads (copied from her load list), so the server reads them here for the
// owner only. Shared customers (VAN, AMERI, SNB) already reach Daniel's own log, so they are left out.
// Used by the local TMS server (vite.config.js /api/team-bookings) and the website (team-key action
// 'team-bookings'). Tested in teamBookings.test.js.

// Posting codes whose bookings count in Daniel's own report.
export const REPORT_TEAM_CODES = ['ANP', 'SNB'];
// Ivan (SNB) books in his own accounts too (CH 593772- Atz H, RXO...): those go to his own report
// (Ivan (SNB) tab), never to Daniel's (Daniel 2026-12-10: "check ... Ivan's rep reports": his CH
// booking of 12/08 was in neither report). Shared customers (R X O 2429200 - SNB) already reach the log.
export const IVAN_REPORT_CODE = 'SNB';
// "CH 593772- Atz H" -> "CH 593772 - SNB": counted on Ivan's line, and one booking with the
// settlement's own "CH 593772 - SNB" entry for the same load.
export const snbReportName = name => `${String(name || '').replace(/\s*-\s*[^-]*$/, '').trim() || String(name || '').trim()} - SNB`;
const DAYS_BACK = 120;

const parse = text => { try { return JSON.parse(text); } catch { return null; } };

// rows: personal_loads rows { customer, load_id, data }. -> the booked ones as report loads.
export function bookedTeamLoads(rows, code, sharedNames = [], now = Date.now()) {
  const shared = new Set(sharedNames);
  const since = now - DAYS_BACK * 24 * 60 * 60 * 1000;
  const loads = [];
  for (const row of rows || []) {
    if (shared.has(row.customer)) continue;
    const load = typeof row.data === 'string' ? parse(row.data) : row.data;
    if (!load || String(load.status || '').toUpperCase() !== 'BOOKED') continue;
    const bookedAt = Date.parse(load.bookedAt || '');
    if (!Number.isFinite(bookedAt) || bookedAt < since) continue;
    loads.push({
      // Under its own customer, mixed in with Daniel's (Daniel 2026-12-07: "me and ANP follow the same report");
      // Ivan's under the customer's SNB name, so they show in his tab.
      customer: code === IVAN_REPORT_CODE ? snbReportName(row.customer) : row.customer,
      id: String(load.id ?? row.load_id),
      rateInput: String(load.rateInput ?? ''),
      miles: String(load.miles ?? ''),
      origCity: String(load.origCity || ''), origSt: String(load.origSt || ''),
      destCity: String(load.destCity || ''), destSt: String(load.destSt || ''),
      eCode: String(load.eCode || ''),
      status: 'BOOKED',
      bookedAt: load.bookedAt,
      teamCode: code
    });
  }
  return loads;
}

// The owner's signed-in request (Authorization: Bearer <Supabase token>) -> { status, body: { loads } }.
// Anyone else is refused: these are other people's loads.
export async function processTeamBookingsRequest({ authorization }, { getClient, isOwner }) {
  const client = getClient();
  if (!client) return { status: 503, body: { error: 'The team server is not set up.' } };
  const token = String(authorization || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return { status: 401, body: { error: 'Sign in to the TMS first.' } };
  const { data, error } = await client.auth.getUser(token);
  if (error || !data?.user) return { status: 401, body: { error: 'Your sign-in has expired.' } };
  if (!isOwner(data.user.id)) return { status: 403, body: { error: 'Only the TMS owner sees teammates\' bookings.' } };
  return { status: 200, body: { loads: await readTeamBookings(client, data.user.id) } };
}

// -> [{ customer, id, rateInput, miles, ..., bookedAt, teamCode }] for every REPORT_TEAM_CODES teammate.
export async function readTeamBookings(client, ownerId) {
  const { data: profiles, error } = await client.from('app_data').select('user_id, value').eq('key', 'landstar_profile');
  if (error) throw error;
  const teammates = (profiles || [])
    .map(row => ({ userId: row.user_id, code: String(parse(row.value)?.postingCode || '').trim().toUpperCase() }))
    .filter(person => person.userId !== ownerId && REPORT_TEAM_CODES.includes(person.code));
  const { data: sharedRows } = await client.from('shared_customers').select('name');
  const sharedNames = (sharedRows || []).map(row => row.name);
  const loads = [];
  for (const person of teammates) {
    for (let from = 0; ; from += 1000) {
      const { data, error: loadError } = await client.from('personal_loads').select('customer, load_id, data')
        .eq('user_id', person.userId).eq('data->>status', 'BOOKED').range(from, from + 999);
      if (loadError) throw loadError;
      loads.push(...bookedTeamLoads(data, person.code, sharedNames));
      if (!data || data.length < 1000) break;
    }
  }
  return loads;
}
